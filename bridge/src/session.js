import {
  SESSION_POLL_PLAYING_MS,
  SESSION_POLL_PAUSED_MS,
  SESSION_POLL_PAUSED_WINDOW_MS,
  SESSION_POLL_FAST_MS,
  SESSION_POLL_VERIFY_MS,
  SESSION_BACKOFF_MS,
  SESSION_MAX_QUEUE,
  SESSION_CAST_GRACE_MS,
  MAX_SESSION_BYTES,
  MAX_SESSION_IDLE_MS,
  MAX_ADVANCE_RETRIES,
} from './constants.js'
import { atomicWriteJson, atomicWriteJsonAsync, readJsonFile } from './store.js'
import { hostAllowed, normalizeAllowedHosts, parseHttpUrl } from './guard.js'
import { probeUrl } from './http.js'

const ALLOWED_UPSTREAM_HEADERS = ['Authorization', 'Referer', 'User-Agent']
const PLAY_STATUS_PLAYING = 1
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const round3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000

function userError(message, code = '') {
  const err = new Error(message)
  err.status = 400
  if (code) err.code = code
  return err
}

function normalizePos(value) {
  const n = Number(value) || 0
  return n > 10000 ? n / 1000 : n
}

/** 计算切片参数：哪一段需要从共享音频文件里截取（秒） */
export function computeSlice(item, itemPos) {
  const dur = Number(item.duration) || 0
  const startAt = Math.max(0, Number(item.startAt) || 0)
  const endAt = Number(item.endAt) || 0
  const total = Number(item.totalDuration) > 0
    ? Number(item.totalDuration)
    : (endAt > startAt ? endAt : startAt + dur)
  if (!(total > 0) || !(dur > 0)) return null
  const fileStart = startAt + Math.max(0, itemPos)
  const hasEnd = endAt > startAt
  const fileEnd = hasEnd ? Math.min(endAt, total) : null
  const eps = 0.15
  const needs = fileStart > eps || (fileEnd !== null && fileEnd < total - eps)
  if (!needs) return null
  const sliceEnd = fileEnd !== null ? fileEnd : total
  if (sliceEnd <= fileStart + 0.05) {
    return { start: clamp(fileStart, 0, Math.max(0, total - 0.1)), end: total, duration: total }
  }
  return { start: fileStart, end: sliceEnd, duration: total }
}

function normalizeIncomingTimer(raw) {
  if (!raw || typeof raw !== 'object' || !raw.active) return null
  const type = ['minutes', 'clock', 'tracks'].includes(raw.type) ? raw.type : ''
  if (!type) return null
  if (type === 'tracks') {
    const left = Math.round(Number(raw.tracksLeft ?? raw.tracks ?? raw.count ?? raw.tracksTotal) || 0)
    if (left <= 0) return null
    const n = clamp(left, 1, 99)
    return { active: true, type: 'tracks', tracksLeft: n, tracksTotal: Math.max(n, Math.round(Number(raw.tracksTotal) || n)) }
  }
  const now = Date.now()
  let remainingSec = Number(raw.remainingSec)
  if (!Number.isFinite(remainingSec)) {
    const endsAt = Number(raw.endsAt)
    remainingSec = Number.isFinite(endsAt) ? (endsAt - now) / 1000 : NaN
  }
  if (!Number.isFinite(remainingSec) || remainingSec <= 0) return null
  if (type === 'minutes') {
    const minutes = clamp(Number(raw.minutes) || remainingSec / 60, 0.05, 600)
    return { active: true, type: 'minutes', minutes, endsAt: now + remainingSec * 1000 }
  }
  const clock = /^\d{1,2}:\d{2}$/.test(String(raw.clock || '')) ? String(raw.clock) : ''
  return { active: true, type: 'clock', clock, endsAt: now + remainingSec * 1000 }
}

function formatUpstreamHost(url) {
  try {
    const u = new URL(url)
    return `${u.protocol}//${u.host}${u.pathname.length > 60 ? `${u.pathname.slice(0, 60)}…` : u.pathname}`
  } catch {
    return '音频源'
  }
}

export class SessionManager {
  /**
   * @param {object} deps { store, xiaomi, streams }
   * @param {object} options 轮询/退避等节奏可覆盖（测试用）
   */
  constructor({ store, xiaomi, streams }, options = {}) {
    this.store = store
    this.xiaomi = xiaomi
    this.streams = streams
    this.options = {
      pollPlayingMs: SESSION_POLL_PLAYING_MS,
      pollPausedMs: SESSION_POLL_PAUSED_MS,
      pollPausedWindowMs: SESSION_POLL_PAUSED_WINDOW_MS,
      fastPollMs: SESSION_POLL_FAST_MS,
      verifyCastMs: SESSION_POLL_VERIFY_MS,
      graceMs: SESSION_CAST_GRACE_MS,
      backoffMs: SESSION_BACKOFF_MS,
      resumeVerifyMs: 700,
      persistDelayMs: 1500,
      probeCacheMs: 30000,
      streamTokenTtlMs: undefined,
      ...options,
    }
    this.sessions = new Map()
    this._deviceChains = new Map()
    this.closed = false
    this._persistTimer = null
    this._persistDirty = false
    this._persistFlushing = false
    this._defaultBaseUrl = options.defaultBaseUrl || ''
    if (streams?.setOnDone) streams.setOnDone((id) => this.handleStreamDone(id))
    this._load()
  }

  /* ------------------------------ 持久化 ------------------------------ */

  _export(session) {
    return {
      deviceId: session.deviceId,
      queue: session.queue,
      index: session.index,
      mode: session.mode,
      allowedHosts: session.allowedHosts,
      state: session.state,
      streamStart: session.streamStart,
      sliceMode: session.sliceMode || 'full',
      posBase: session.posBase,
      baseAt: session.baseAt,
      tokenId: session.tokenId,
      castId: session.castId,
      volume: session.volume,
      recastOnResume: session.recastOnResume,
      interrupted: session.interrupted,
      error: session.error,
      timer: session.timer ? { ...session.timer } : null,
      revision: session.revision,
      updatedAt: session.updatedAt,
      publicBaseUrl: session.publicBaseUrl || '',
      pausedAt: session.pausedAt || 0,
    }
  }

  _load() {
    const saved = readJsonFile(this.store.sessionsFile, {})
    const list = Array.isArray(saved.sessions) ? saved.sessions : []
    for (const raw of list) {
      if (!raw || !raw.deviceId) continue
      try {
        const allowedHosts = normalizeAllowedHosts(raw.allowedHosts)
        const queue = this._cleanQueue(raw.queue, allowedHosts)
        const index = clamp(Number.isInteger(raw.index) ? raw.index : 0, 0, queue.length - 1)
        const now = Date.now()
        if (['idle', 'interrupted', 'error'].includes(raw.state)
          && now - (Number(raw.updatedAt) || 0) > MAX_SESSION_IDLE_MS) {
          // 超过 24h 未活动的空闲/中断会话不再恢复
          continue
        }
        let state = ['idle', 'playing', 'connecting', 'paused', 'interrupted', 'error'].includes(raw.state)
          ? raw.state
          : 'idle'
        let interrupted = Boolean(raw.interrupted)
        let posBase = clamp(Number(raw.posBase) || 0, 0, queue[index].duration || 0)
        let recastOnResume = Boolean(raw.recastOnResume)
        if (state === 'playing' || state === 'connecting' || state === 'paused') {
          // 桥接重启：不自动出声，恢复位置，等用户点播放后重新投放
          state = 'interrupted'
          interrupted = true
          recastOnResume = true
        }
        const timer = normalizeIncomingTimer(raw.timer)
        const session = {
          deviceId: String(raw.deviceId),
          queue,
          index,
          mode: ['loop', 'shuffle', 'single'].includes(raw.mode) ? raw.mode : 'loop',
          allowedHosts,
          state,
          streamStart: posBase,
          posBase,
          baseAt: now,
          tokenId: '',
          castId: Number(raw.castId) || 0,
          volume: Number.isFinite(Number(raw.volume)) ? clamp(Math.round(Number(raw.volume)), -1, 100) : -1,
          recastOnResume,
          interrupted,
          error: state === 'interrupted' ? '' : String(raw.error || ''),
          timer,
          revision: (Number(raw.revision) || 0) + 1,
          updatedAt: now,
          streamDone: false,
          sliceMode: ['ffmpeg', 'none'].includes(raw.sliceMode) ? raw.sliceMode : 'full',
          pausedAt: Number(raw.pausedAt) || 0,
          publicBaseUrl: String(raw.publicBaseUrl || ''),
        }
        this._initRuntime(session)
        this.sessions.set(session.deviceId, session)
        this._armTimer(session)
      } catch {
        // 单条会话损坏时跳过，不影响其余会话
      }
    }
    this._persistDirty = true
    this._schedulePersist()
  }

  _initRuntime(session) {
    session._pollHandle = null
    session._advanceHandle = null
    session._timerHandle = null
    session._cmdChain = Promise.resolve()
    session._cmdBusy = false
    session._opEpoch = session._opEpoch || 0
    session._probed = new Map()
    session._advancing = false
    session._advanceRetryIdx = 0
    session._backoffIdx = 0
    session._retryDelay = 0
    session.cloudWarning = session.cloudWarning || ''
    session.startPending = false
    session.startRetries = 0
    session.stopStreak = 0
    session.startAt = 0
  }

  _schedulePersist() {
    this._persistDirty = true
    if (this._persistTimer || this.closed) return
    this._persistTimer = setTimeout(() => {
      this._persistTimer = null
      if (this._persistDirty) this._saveAll()
    }, this.options.persistDelayMs)
    this._persistTimer.unref?.()
  }

  _persistNow() {
    if (this._persistTimer) {
      clearTimeout(this._persistTimer)
      this._persistTimer = null
    }
    this._saveAll()
  }

  _saveAll(sync = false) {
    this._persistDirty = false
    if (!sync && this._persistFlushing) {
      this._persistDirty = true
      return
    }
    const now = Date.now()
    for (const [id, session] of this.sessions) {
      if (['idle', 'interrupted', 'error'].includes(session.state)
        && now - (session.updatedAt || 0) > MAX_SESSION_IDLE_MS) {
        this._disposeSession(session)
        this.sessions.delete(id)
      }
    }
    const sessions = []
    for (const session of this.sessions.values()) {
      const exported = this._export(session)
      if (Buffer.byteLength(JSON.stringify(exported), 'utf8') <= MAX_SESSION_BYTES) {
        sessions.push(exported)
        continue
      }
      // 单会话过大时只保留当前曲目附近，避免整块状态文件膨胀
      const keep = Math.min(exported.queue.length, 8)
      const start = clamp(exported.index - 2, 0, Math.max(0, exported.queue.length - keep))
      exported.queue = exported.queue.slice(start, start + keep)
      exported.index = clamp(exported.index - start, 0, exported.queue.length - 1)
      if (Buffer.byteLength(JSON.stringify(exported), 'utf8') <= MAX_SESSION_BYTES) sessions.push(exported)
    }
    if (sync) {
      try {
        atomicWriteJson(this.store.sessionsFile, { sessions })
      } catch {
        // 关闭时写入失败不阻塞退出
      }
      return
    }
    this._persistFlushing = true
    atomicWriteJsonAsync(this.store.sessionsFile, { sessions })
      .catch(() => { this._persistDirty = true })
      .finally(() => { this._persistFlushing = false })
  }

  /* ------------------------------ 对外接口 ------------------------------ */

  getSession(deviceId) {
    return this.sessions.get(String(deviceId || '')) || null
  }

  snapshotFor(deviceId) {
    const session = this.getSession(deviceId)
    return session ? this._snapshot(session) : null
  }

  _exclusiveDevice(deviceId, fn) {
    const key = String(deviceId || '')
    const prev = this._deviceChains.get(key) || Promise.resolve()
    const next = prev.then(fn, fn)
    this._deviceChains.set(key, next.catch(() => undefined))
    return next
  }

  startSession(body = {}, context = {}) {
    if (this.closed) return Promise.reject(new Error('服务正在关闭'))
    return this._resolveDevice(body.deviceId).then((device) => (
      this._exclusiveDevice(device.id, () => this._startSessionInner(device, body, context))
    ))
  }

  async _startSessionInner(device, body = {}, context = {}) {
    const allowedHosts = normalizeAllowedHosts(body.allowedHosts)
    if (!allowedHosts.length) throw userError('缺少媒体库主机白名单')
    const queue = this._cleanQueue(body.queue, allowedHosts)
    let index = Number.isInteger(body.index) ? body.index : 0
    index = clamp(index, 0, queue.length - 1)
    const mode = ['loop', 'shuffle', 'single'].includes(body.mode) ? body.mode : 'loop'
    let startAt = Math.max(0, Number(body.startAt) || 0)
    const firstDur = Number(queue[index].duration) || 0
    if (firstDur > 0 && startAt >= firstDur - 0.25) startAt = 0
    const base = String(context.baseUrl || this.store.state.publicBaseUrl || this._defaultBaseUrl || '').replace(/\/+$/, '')
    if (!base) throw userError('缺少音箱可访问的桥接服务地址，请在桥接管理页设置「音箱拉流地址」')
    let volume = -1
    if (body.volume !== undefined && Number.isFinite(Number(body.volume))) {
      volume = clamp(Math.round(Number(body.volume)), 0, 100)
    }

    const previous = this.sessions.get(device.id)
    if (previous) {
      this._disposeSession(previous)
      this.sessions.delete(device.id)
      this._persistDirty = true
      if (['playing', 'connecting', 'paused'].includes(previous.state)) {
        try {
          await this.xiaomi.operation(previous.deviceId, 'stop')
        } catch {
          // 旧会话停止失败不阻塞新会话；新投播指令会替换音箱当前播放
        }
      }
    }

    const now = Date.now()
    const session = {
      deviceId: device.id,
      queue,
      index,
      mode,
      allowedHosts,
      state: 'connecting',
      streamStart: startAt,
      posBase: startAt,
      baseAt: now,
      tokenId: '',
      castId: 0,
      volume,
      recastOnResume: false,
      interrupted: false,
      error: '',
      timer: normalizeIncomingTimer(body.timer),
      // 修订号跨会话保持单调递增（时间戳基准），避免新会话 revision 回到 1 被客户端当成过期快照丢弃
      revision: Math.max(Date.now(), (Number(previous?.revision) || 0) + 1),
      updatedAt: now,
      streamDone: false,
      pausedAt: 0,
      publicBaseUrl: base,
    }
    this._initRuntime(session)
    this.sessions.set(device.id, session)
    this._armTimer(session)
    try {
      await this._cast(session, startAt)
    } catch (err) {
      this._disposeSession(session)
      if (this.sessions.get(device.id) === session) this.sessions.delete(device.id)
      this._persistDirty = true
      this._schedulePersist()
      throw err
    }
    this._persistNow()
    return this._snapshot(session)
  }

  command(deviceId, body = {}) {
    const session = this.sessions.get(String(deviceId || ''))
    if (!session) throw userError('没有正在进行的音箱会话，请先在卡片上点 MI 图标投放')
    const action = String(body.action || '')
    if (!action) throw userError('缺少操作类型')
    return this._exclusive(session, () => this._dispatch(session, action, body))
  }

  /* ------------------------------ 命令执行 ------------------------------ */

  _exclusive(session, fn) {
    const prev = session._cmdChain || Promise.resolve()
    const run = async () => {
      if (this.sessions.get(session.deviceId) !== session) {
        throw userError('音箱会话已结束，请重新投放')
      }
      session._cmdBusy = true
      // 用户命令到达即撤销挂起的自动切歌重试，避免旧定时器在暂停/切歌/拖动后再投流出声
      this._clearAdvanceRetry(session)
      const epoch = ++session._opEpoch
      try {
        return await fn(epoch)
      } finally {
        session._cmdBusy = false
      }
    }
    const next = prev.then(run, run)
    session._cmdChain = next.catch(() => undefined)
    return next
  }

  async _dispatch(session, action, body) {
    switch (action) {
      case 'play':
        await this._cmdPlay(session)
        break
      case 'pause':
        await this._cmdPause(session)
        break
      case 'next':
        await this._cmdSkip(session, 1)
        break
      case 'prev':
        await this._cmdSkip(session, -1)
        break
      case 'playIndex':
        await this._cmdPlayIndex(session, body)
        break
      case 'restart':
        await this._cmdRestart(session)
        break
      case 'seek':
        await this._cmdSeek(session, body)
        break
      case 'seekRelative':
        await this._cmdSeekRelative(session, body)
        break
      case 'setVolume':
        await this._cmdSetVolume(session, body)
        break
      case 'setMode':
        await this._cmdSetMode(session, body)
        break
      case 'setQueue':
        await this._cmdSetQueue(session, body)
        break
      case 'setTimer':
        this._cmdSetTimer(session, body)
        break
      case 'clearTimer':
        this._cmdClearTimer(session)
        break
      case 'stop':
        await this._cmdStop(session)
        break
      default:
        throw userError(`不支持的操作：${action}`)
    }
    return this._snapshot(session)
  }

  async _cmdPlay(session) {
    if (session.state === 'playing') return
    const item = session.queue[session.index]
    if (!item) throw userError('播放队列为空')
    const dur = Number(item.duration) || 0
    let target = clamp(this._positionAt(session, Date.now()), 0, dur || 0)
    if (dur > 0 && target >= dur - 0.5) target = 0
    if (session.state === 'connecting') {
      // 自动切歌重试中：用户手动点播放时立即重新投流
      if (session._advanceHandle) {
        clearTimeout(session._advanceHandle)
        session._advanceHandle = null
      }
      session.error = ''
      await this._cast(session, target)
      return
    }

    const canCloudResume = session.state === 'paused' && !session.recastOnResume && !session.interrupted && Boolean(session.tokenId)
    if (canCloudResume) {
      try {
        const op = await this.xiaomi.operation(session.deviceId, 'play')
        if (op.ok) {
          await delay(this.options.resumeVerifyMs)
          const raw = await this.xiaomi.getPlayerStatus(session.deviceId)
          const info = this.xiaomi.parseStatusInfo(raw)
          if (Number(info.status) === PLAY_STATUS_PLAYING) {
            const cloudPos = normalizePos(info.position)
            const expectedCloudPos = Math.max(0, target - session.streamStart)
            if (cloudPos >= 0 && Math.abs(cloudPos - expectedCloudPos) <= 15) {
              const now = Date.now()
              session.state = 'playing'
              session.interrupted = false
              session.startPending = false
              session.startRetries = 0
              session.posBase = clamp(session.streamStart + (cloudPos > 0 ? cloudPos : expectedCloudPos), 0, dur || 0)
              session.baseAt = now
              session.error = ''
              session.recastOnResume = false
              session.streamDone = false
              session.pausedAt = 0
              session.updatedAt = now
              session.revision++
              this._schedulePersist()
              this._schedulePoll(session, this.options.pollPlayingMs)
              return
            }
          }
        }
      } catch {
        // 云端续播失败则改为从保存位置重新投流
      }
    }
    session.error = ''
    await this._cast(session, target)
  }

  async _cmdPause(session) {
    if (session.state !== 'playing' && session.state !== 'connecting') return
    const device = await this._resolveDevice(session.deviceId)
    const posBefore = this._positionAt(session, Date.now())
    const res = await this.xiaomi.pauseVerified(device.id, device.hardware || '', {
      disabledModels: this.store.state.disabledModels || [],
    })
    if (!res || res.state === 'failed') throw new Error(res?.error || '暂停音箱失败')
    let pos = posBefore
    if (res.state === 'paused' && res.position !== undefined && Number.isFinite(Number(res.position))) {
      // 暂停成功后云端回报的位置更准确（相对当前流），换算成曲目内位置
      const cloudPos = normalizePos(res.position)
      if (cloudPos > 0 || posBefore < 1) pos = session.streamStart + cloudPos
    }
    await this._setPaused(session, pos, { recastOnResume: res.state !== 'paused' })
  }

  async _setPaused(session, pos, { recastOnResume = false } = {}) {
    const item = session.queue[session.index]
    const dur = Number(item?.duration) || 0
    const now = Date.now()
    session.state = 'paused'
    session.interrupted = false
    session.posBase = clamp(pos, 0, dur || 0)
    session.baseAt = now
    session.recastOnResume = Boolean(recastOnResume)
    session.streamDone = false
    session.startPending = false
    session.error = ''
    session.pausedAt = now
    session.updatedAt = now
    session.revision++
    this._schedulePersist()
    this._schedulePoll(session, this.options.pollPausedMs)
  }

  async _cmdSkip(session, direction) {
    const len = session.queue.length
    if (!len) return
    let next
    if (session.mode === 'shuffle' && direction > 0 && len > 1) {
      next = session.index
      for (let guard = 0; guard < 20 && next === session.index; guard += 1) {
        next = Math.floor(Math.random() * len)
      }
    } else {
      next = session.index + direction
      if (next < 0) next = len - 1
      if (next >= len) next = 0
    }
    const oldIndex = session.index
    session.index = next
    try {
      await this._cast(session, 0)
    } catch (err) {
      session.index = oldIndex
      throw err
    }
  }

  async _cmdPlayIndex(session, body) {
    const len = session.queue.length
    const index = Number(body.index)
    if (!Number.isInteger(index) || index < 0 || index >= len) throw userError('曲目序号无效')
    const item = session.queue[index]
    const dur = Number(item.duration) || 0
    let startAt = Math.max(0, Number(body.startAt) || 0)
    if (dur > 0 && startAt >= dur - 0.25) startAt = 0
    const oldIndex = session.index
    session.index = index
    try {
      await this._cast(session, startAt)
    } catch (err) {
      session.index = oldIndex
      throw err
    }
  }

  async _cmdRestart(session) {
    await this._cast(session, 0)
  }

  async _cmdSeek(session, body) {
    const item = session.queue[session.index]
    if (!item) throw userError('播放队列为空')
    const dur = Number(item.duration) || 0
    const target = clamp(Number(body.position) || 0, 0, dur || 0)
    await this._applySeek(session, session.index, target)
  }

  async _applySeek(session, index, target) {
    const item = session.queue[index]
    if (!item) return
    const dur = Number(item.duration) || 0
    const pos = clamp(target, 0, dur || 0)
    if (session.state === 'playing' || session.state === 'connecting') {
      const oldIndex = session.index
      session.index = index
      try {
        await this._cast(session, pos)
      } catch (err) {
        session.index = oldIndex
        throw err
      }
      return
    }
    const now = Date.now()
    session.index = index
    session.posBase = pos
    session.baseAt = now
    session.streamStart = pos
    session.recastOnResume = true
    session.streamDone = false
    if (session.state === 'error') session.error = ''
    session.updatedAt = now
    session.revision++
    this._schedulePersist()
  }

  async _cmdSeekRelative(session, body) {
    const delta = Number(body.delta)
    if (!Number.isFinite(delta)) throw userError('跳转秒数无效')
    const items = session.queue
    if (!items.length) return
    const durations = items.map((it) => Math.max(0, Number(it.duration) || 0))
    const total = durations.reduce((a, b) => a + b, 0)
    const currentPos = this._positionAt(session, Date.now())
    if (total <= 0 || durations.some((d) => d <= 0)) {
      const cur = items[session.index]
      const target = clamp(currentPos + delta, 0, Number(cur?.duration) || 0)
      await this._applySeek(session, session.index, target)
      return
    }
    let before = 0
    for (let i = 0; i < session.index; i += 1) before += durations[i]
    let target = clamp(before + currentPos + delta, 0, Math.max(0, total - 0.05))
    let acc = 0
    let targetIndex = items.length - 1
    let offset = 0
    for (let i = 0; i < items.length; i += 1) {
      if (target < acc + durations[i] || i === items.length - 1) {
        targetIndex = i
        offset = clamp(target - acc, 0, durations[i])
        break
      }
      acc += durations[i]
    }
    await this._applySeek(session, targetIndex, offset)
  }

  async _cmdSetVolume(session, body) {
    const volume = clamp(Math.round(Number(body.volume) || 0), 0, 100)
    const res = await this.xiaomi.setVolume(session.deviceId, volume)
    if (!res || !res.ok) throw new Error(res?.error || '调节音箱音量失败')
    const old = session.volume
    session.volume = volume
    if (old !== volume) {
      session.updatedAt = Date.now()
      session.revision++
      this._schedulePersist()
    }
  }

  async _cmdSetMode(session, body) {
    const mode = String(body.mode || '')
    if (!['loop', 'shuffle', 'single'].includes(mode)) throw userError('播放模式无效')
    if (session.mode === mode) return
    session.mode = mode
    session.updatedAt = Date.now()
    session.revision++
    this._schedulePersist()
  }

  async _cmdSetQueue(session, body) {
    const allowedHosts = normalizeAllowedHosts(
      Array.isArray(body.allowedHosts) && body.allowedHosts.length ? body.allowedHosts : session.allowedHosts,
    )
    if (!allowedHosts.length) throw userError('缺少媒体库主机白名单')
    const queue = this._cleanQueue(body.queue, allowedHosts)
    const currentItem = session.queue[session.index]
    const currentKey = currentItem?.key || ''
    let nextIndex = currentKey ? queue.findIndex((it) => it.key === currentKey) : -1
    const wasActive = session.state === 'playing' || session.state === 'connecting'
    if (nextIndex < 0) {
      nextIndex = clamp(Number.isInteger(body.index) ? body.index : session.index, 0, queue.length - 1)
      session.posBase = 0
      session.streamStart = 0
      session.baseAt = Date.now()
      session.recastOnResume = true
      if (wasActive) {
        // 当前曲目被移出队列：先停掉音箱，等用户点播放再投新曲目
        this._clearPoll(session)
        try {
          await this.xiaomi.operation(session.deviceId, 'stop')
        } catch {
          // 忽略停止失败
        }
        session.state = 'paused'
        session.pausedAt = Date.now()
        session.streamDone = false
      }
    }
    session.queue = queue
    session.index = nextIndex
    session.allowedHosts = allowedHosts
    session.updatedAt = Date.now()
    session.revision++
    this._schedulePersist()
  }

  _cmdSetTimer(session, body) {
    const type = String(body.type || '')
    const now = Date.now()
    let timer = null
    if (type === 'minutes') {
      let remainingSec = Number(body.remainingSec)
      if (!Number.isFinite(remainingSec) || remainingSec <= 0) {
        remainingSec = (Number(body.minutes) || 0) * 60
      }
      if (!Number.isFinite(remainingSec) || remainingSec <= 0) throw userError('定时分钟数无效')
      remainingSec = clamp(remainingSec, 1, 600 * 60)
      timer = {
        active: true,
        type: 'minutes',
        minutes: clamp(Number(body.minutes) || remainingSec / 60, 0.05, 600),
        endsAt: now + remainingSec * 1000,
      }
    } else if (type === 'clock') {
      const clock = String(body.clock || '').trim()
      const match = /^(\d{1,2}):(\d{2})$/.exec(clock)
      let remainingSec = Number(body.remainingSec)
      let endsAt = NaN
      if (Number.isFinite(remainingSec) && remainingSec > 0) {
        endsAt = now + remainingSec * 1000
      } else if (match) {
        const hours = Number(match[1])
        const mins = Number(match[2])
        if (hours > 23 || mins > 59) throw userError('定时时刻无效')
        const target = new Date(now)
        target.setHours(hours, mins, 0, 0)
        if (target.getTime() <= now) target.setDate(target.getDate() + 1)
        endsAt = target.getTime()
        remainingSec = (endsAt - now) / 1000
      } else {
        throw userError('定时时刻无效')
      }
      if (!(endsAt > now)) throw userError('定时时刻已过')
      timer = {
        active: true,
        type: 'clock',
        clock: match ? `${String(Number(match[1])).padStart(2, '0')}:${match[2]}` : clock,
        endsAt,
      }
    } else if (type === 'tracks') {
      const n = Math.round(Number(body.tracksLeft ?? body.tracks ?? body.count ?? body.tracksTotal) || 0)
      if (!Number.isFinite(n) || n <= 0) throw userError('定时曲目数无效')
      timer = {
        active: true,
        type: 'tracks',
        tracksLeft: clamp(n, 1, 99),
        tracksTotal: Math.max(clamp(n, 1, 99), Math.round(Number(body.tracksTotal) || n)),
      }
    } else {
      throw userError('定时类型无效')
    }
    session.timer = timer
    this._armTimer(session)
    session.updatedAt = now
    session.revision++
    this._persistNow()
  }

  _cmdClearTimer(session) {
    if (!session.timer) return
    session.timer = null
    this._clearTimerHandle(session)
    session.updatedAt = Date.now()
    session.revision++
    this._persistNow()
  }

  async _cmdStop(session) {
    const wasActive = ['playing', 'connecting', 'paused'].includes(session.state)
    session._opEpoch++
    session.timer = null
    this._clearTimerHandle(session)
    this._clearPoll(session)
    session._advanceHandle && clearTimeout(session._advanceHandle)
    session._advanceHandle = null
    if (wasActive) {
      try {
        await this.xiaomi.operation(session.deviceId, 'stop')
      } catch {
        // 停止指令失败不阻塞切回本机
      }
    }
    const now = Date.now()
    session.state = 'idle'
    session.interrupted = false
    session.posBase = 0
    session.streamStart = 0
    session.baseAt = now
    session.recastOnResume = true
    session.streamDone = false
    session.error = ''
    session.startPending = false
    session.pausedAt = 0
    session.volume = -1
    session.updatedAt = now
    session.revision++
    this._persistNow()
  }

  /* ------------------------------ 投流与探测 ------------------------------ */

  async _resolveDevice(deviceId) {
    let devices = Array.isArray(this.store.state.deviceCache) && this.store.state.deviceCache.length
      ? this.store.state.deviceCache
      : null
    if (!devices) {
      try {
        devices = await this.xiaomi.getDeviceList()
        this.store.state.deviceCache = devices
        this.store.persistState()
      } catch (err) {
        throw new Error(`读取音箱设备失败：${err?.message || '请检查桥接服务与米家登录状态'}`)
      }
    }
    const list = Array.isArray(devices) ? devices : []
    const selected = Array.isArray(this.store.state.selectedDeviceIds) ? this.store.state.selectedDeviceIds : []
    let id = String(deviceId || '').trim()
    if (!id) id = String(selected[0] || '')
    if (!id) throw userError('未选择音箱设备，请先在微应用设置页选择音箱')
    const device = list.find((d) => d.id === id)
    if (!device) throw userError('所选音箱不在桥接服务的设备清单中，请先在桥接服务页面刷新设备列表')
    return device
  }

  async _probeItem(session, item) {
    const now = Date.now()
    const cachedAt = session._probed.get(item.url)
    if (cachedAt && now - cachedAt < this.options.probeCacheMs) return
    const host = (parseHttpUrl(item.url)?.hostname || '').toLowerCase()
    const insecureHosts = this.store.insecureHosts()
    const result = await probeUrl(item.url, {
      headers: item.headers,
      insecureTLS: insecureHosts.includes(host),
      validateHost: (u) => hostAllowed(u, session.allowedHosts),
      allowedHosts: session.allowedHosts,
      timeoutMs: 8000,
    })
    if (!result.ok) {
      const err = new Error(result.status
        ? `音频源返回 HTTP ${result.status}（${formatUpstreamHost(item.url)}），请检查媒体库地址、账号或该曲目是否存在`
        : `桥接服务无法访问音频源 ${formatUpstreamHost(item.url)}：${result.error || '网络错误'}`)
      err.status = result.code === 'HOST_NOT_ALLOWED' ? 400 : 502
      throw err
    }
    const contentType = String(result.contentType || '').toLowerCase()
    const isAudio = !contentType
      || /^(audio|video)\//.test(contentType)
      || contentType.includes('octet-stream')
      || contentType.includes('mpegurl')
    if (!isAudio) {
      const err = new Error(`音频源返回的不是音频内容（${contentType}，${formatUpstreamHost(item.url)}）`)
      err.status = 502
      throw err
    }
    session._probed.set(item.url, now)
    if (session._probed.size > 60) {
      const first = session._probed.keys().next().value
      session._probed.delete(first)
    }
  }

  async _cast(session, itemPos) {
    const item = session.queue[session.index]
    if (!item) throw userError('播放队列为空')
    const dur = Number(item.duration) || 0
    let pos = Math.max(0, Number(itemPos) || 0)
    if (dur > 0) pos = Math.min(pos, Math.max(0, dur - 0.05))
    const epoch = ++session._opEpoch
    await this._probeItem(session, item)
    const device = await this._resolveDevice(session.deviceId)
    const slice = computeSlice(item, pos)
    const canSlice = slice ? await this.streams.canSlice() : false
    const sliced = Boolean(slice && canSlice)
    // 无 ffmpeg 时中途投放退化：本次流从文件开头播放，播放进度也从头算
    const playPos = slice && !sliced ? 0 : pos
    const host = (parseHttpUrl(item.url)?.hostname || '').toLowerCase()
    const entry = this.streams.createEntry(item.url, item.headers, {
      slice: sliced ? slice : null,
      allowedHosts: session.allowedHosts,
      insecureTLS: this.store.insecureHosts().includes(host),
      ttlMs: this.options.streamTokenTtlMs,
    })
    const base = session.publicBaseUrl || String(this.store.state.publicBaseUrl || this._defaultBaseUrl || '').replace(/\/+$/, '')
    if (!base) throw new Error('缺少音箱可访问的桥接服务地址，请在桥接管理页设置「音箱拉流地址」')
    const streamUrl = `${base}/api/stream?token=${encodeURIComponent(entry.token)}`
    session._pendingTokenDone = ''
    // 提前登记新流令牌：音箱可能在 playUrl 返回前就把小流整段拉完（切片流写入很快），
    // 这样 handleStreamDone 能认出这次结束属于本次投流而不是上一次。
    const prevTokenId = session.tokenId
    session.tokenId = entry.id
    let res
    try {
      res = await this.xiaomi.playUrl(session.deviceId, streamUrl, device.hardware || '', {
        audioId: item.audioId || '',
        disabledModels: this.store.state.disabledModels || [],
      })
    } catch (err) {
      session.tokenId = prevTokenId
      this.streams.remove(entry.id)
      throw err
    }
    if (!res || !res.ok) {
      session.tokenId = prevTokenId
      this.streams.remove(entry.id)
      throw new Error(res?.error || '音箱未受理播放指令')
    }
    if (this.sessions.get(session.deviceId) !== session) return
    const earlyDone = session._pendingTokenDone === entry.id
    session._pendingTokenDone = ''
    const now = Date.now()
    session.streamStart = playPos
    session.sliceMode = sliced ? 'ffmpeg' : slice ? 'none' : 'full'
    session.posBase = playPos
    session.baseAt = now
    session.tokenId = entry.id
    session.castId = (Number(session.castId) || 0) + 1
    session.streamDone = earlyDone
    session.error = ''
    session.state = 'playing'
    session.recastOnResume = false
    session.interrupted = false
    session.pausedAt = 0
    session.startPending = true
    session.startRetries = 0
    session.stopStreak = 0
    session.startAt = now
    session._opEpoch = epoch
    session._advanceRetryIdx = 0
    session.updatedAt = now
    session.revision++
    this._schedulePersist()
    this._schedulePoll(session, this.options.verifyCastMs)
  }

  handleStreamDone(tokenId) {
    for (const session of this.sessions.values()) {
      if (session.tokenId !== tokenId) continue
      // 记下是哪个令牌结束的：投流指令返回前就读完时由 _cast 结算，避免被当作旧流忽略
      session._pendingTokenDone = tokenId
      if (session.state === 'playing') session.streamDone = true
    }
  }

  /* ------------------------------ 轮询与状态机 ------------------------------ */

  _clearPoll(session) {
    if (session._pollHandle) {
      clearTimeout(session._pollHandle)
      session._pollHandle = null
    }
  }

  _clearTimerHandle(session) {
    if (session._timerHandle) {
      clearTimeout(session._timerHandle)
      session._timerHandle = null
    }
  }

  _clearAdvanceRetry(session) {
    if (session._advanceHandle) {
      clearTimeout(session._advanceHandle)
      session._advanceHandle = null
    }
    session._advanceRetryIdx = 0
  }

  _schedulePoll(session, delayMs) {
    this._clearPoll(session)
    if (this.closed || this.sessions.get(session.deviceId) !== session) return
    const wait = Math.max(0, Number(delayMs) || 0)
    session._pollHandle = setTimeout(() => {
      session._pollHandle = null
      this._poll(session).catch(() => {
        // _poll 内部已处理错误
      })
    }, wait)
    session._pollHandle.unref?.()
  }

  _positionAt(session, now) {
    const item = session.queue[session.index]
    const dur = Number(item?.duration) || 0
    let pos = Number(session.posBase) || 0
    if (session.state === 'playing' && session.baseAt) {
      pos += Math.max(0, (now - session.baseAt) / 1000)
    }
    pos = Math.max(0, pos)
    return dur > 0 ? Math.min(pos, dur) : pos
  }

  _expectedEndAt(session) {
    const item = session.queue[session.index]
    const dur = Number(item?.duration) || 0
    return (Number(session.baseAt) || Date.now()) + Math.max(0, dur - (Number(session.posBase) || 0)) * 1000
  }

  _timerSnapshot(session, now) {
    const timer = session.timer
    if (!timer || !timer.active) return null
    if (timer.type === 'tracks') {
      return { active: true, type: 'tracks', tracksLeft: timer.tracksLeft, tracksTotal: timer.tracksTotal }
    }
    const remainingSec = Math.max(0, round3((timer.endsAt - now) / 1000))
    return {
      active: true,
      type: timer.type,
      endsAt: timer.endsAt,
      minutes: timer.type === 'minutes' ? round3(remainingSec / 60) : (timer.minutes || 0),
      clock: timer.clock || '',
      remainingSec,
    }
  }

  _snapshot(session) {
    const now = Date.now()
    const item = session.queue[session.index] || null
    const pos = this._positionAt(session, now)
    return {
      deviceId: session.deviceId,
      state: session.state,
      interrupted: session.state === 'interrupted',
      index: session.index,
      queueLength: session.queue.length,
      mode: session.mode,
      trackKey: item?.key || '',
      title: item?.title || '',
      artist: item?.artist || '',
      duration: round3(item?.duration || 0),
      position: round3(pos),
      sliceMode: session.sliceMode || 'full',
      streamStart: round3(session.streamStart || 0),
      volume: session.volume,
      timer: this._timerSnapshot(session, now),
      revision: session.revision,
      error: session.error || '',
      warning: session.cloudWarning || '',
      updatedAt: session.updatedAt,
      serverNow: now,
    }
  }

  _armTimer(session) {
    this._clearTimerHandle(session)
    const timer = session.timer
    if (!timer?.active || timer.type === 'tracks') return
    const wait = Math.max(0, timer.endsAt - Date.now())
    session._timerHandle = setTimeout(() => {
      session._timerHandle = null
      this._exclusive(session, () => this._fireTimerInner(session)).catch(() => {})
    }, Math.min(wait, 2147483647))
    session._timerHandle.unref?.()
  }

  async _fireTimerInner(session) {
    const timer = session.timer
    if (!timer?.active || timer.type === 'tracks') return
    if (timer.endsAt > Date.now() + 100) {
      this._armTimer(session)
      return
    }
    const now = Date.now()
    session.timer = null
    if (session.state === 'playing' || session.state === 'connecting') {
      const posBefore = this._positionAt(session, now)
      let pos = posBefore
      const item = session.queue[session.index]
      const dur = Number(item?.duration) || 0
      let recast = true
      let device = null
      try {
        device = await this._resolveDevice(session.deviceId)
      } catch {
        device = null
      }
      if (device) {
        try {
          const res = await this.xiaomi.pauseVerified(device.id, device.hardware || '', {
            disabledModels: this.store.state.disabledModels || [],
          })
          recast = res.state !== 'paused'
          if (res.state === 'paused' && res.position !== undefined && Number.isFinite(Number(res.position))) {
            const cloudPos = normalizePos(res.position)
            if (cloudPos > 0 || posBefore < 1) pos = session.streamStart + cloudPos
          }
        } catch {
          recast = true
          try {
            await this.xiaomi.operation(session.deviceId, 'stop')
          } catch {
            // 忽略
          }
        }
      }
      if (this.sessions.get(session.deviceId) !== session) return
      const posAfter = clamp(pos, 0, dur || 0)
      session.state = 'paused'
      session.interrupted = false
      session.posBase = posAfter
      session.baseAt = Date.now()
      session.recastOnResume = recast
      session.streamDone = false
      session.startPending = false
      session.error = ''
      session.pausedAt = Date.now()
      session.updatedAt = Date.now()
      session.revision++
      this._persistNow()
      this._schedulePoll(session, this.options.pollPausedMs)
    } else {
      session.updatedAt = now
      session.revision++
      this._persistNow()
    }
  }

  _handlePollError(session, err) {
    const backoff = Array.isArray(this.options.backoffMs) ? this.options.backoffMs : SESSION_BACKOFF_MS
    const idx = Math.min(session._backoffIdx || 0, backoff.length - 1)
    session._backoffIdx = (session._backoffIdx || 0) + 1
    const message = `小米云暂时不可用（${err?.message || '网络错误'}），正在自动重试`
    if (session.cloudWarning !== message) {
      session.cloudWarning = message
      session.updatedAt = Date.now()
      session.revision++
      this._schedulePersist()
    }
    this._schedulePoll(session, backoff[idx])
  }

  _clearPollError(session) {
    session._backoffIdx = 0
    if (session.cloudWarning) {
      session.cloudWarning = ''
      session.updatedAt = Date.now()
      session.revision++
      this._schedulePersist()
    }
  }

  async _poll(session) {
    if (this.closed || this.sessions.get(session.deviceId) !== session) return
    if (session._cmdBusy || session._advancing) {
      this._schedulePoll(session, 400)
      return
    }
    const state = session.state
    if (state === 'playing' || state === 'connecting') {
      const epoch = session._opEpoch
      let raw
      try {
        raw = await this.xiaomi.getPlayerStatus(session.deviceId)
      } catch (err) {
        if (this.sessions.get(session.deviceId) !== session) return
        this._handlePollError(session, err)
        return
      }
      if (this.sessions.get(session.deviceId) !== session || session._opEpoch !== epoch || session._cmdBusy) {
        this._schedulePoll(session, this.options.pollPlayingMs)
        return
      }
      this._clearPollError(session)
      await this._handleStatus(session, this.xiaomi.parseStatusInfo(raw), epoch)
      return
    }
    if (state === 'paused') {
      const now = Date.now()
      if (now - (session.pausedAt || 0) > this.options.pollPausedWindowMs) {
        // 暂停超过轮询窗口后不再访问小米云；恢复播放由用户操作触发
        return
      }
      const epoch = session._opEpoch
      let raw
      try {
        raw = await this.xiaomi.getPlayerStatus(session.deviceId)
      } catch (err) {
        if (this.sessions.get(session.deviceId) !== session) return
        this._handlePollError(session, err)
        return
      }
      if (this.sessions.get(session.deviceId) !== session || session._opEpoch !== epoch || session._cmdBusy) {
        this._schedulePoll(session, this.options.pollPausedMs)
        return
      }
      this._clearPollError(session)
      await this._handlePausedStatus(session, this.xiaomi.parseStatusInfo(raw), epoch)
    }
  }

  async _handlePausedStatus(session, info) {
    const now = Date.now()
    const status = Number(info.status)
    const item = session.queue[session.index]
    const dur = Number(item?.duration) || 0
    if (Number.isFinite(info.volume) && info.volume >= 0) {
      const v = clamp(Math.round(info.volume), 0, 100)
      if (session.volume !== v) {
        session.volume = v
        session.revision++
        this._schedulePersist()
      }
    }
    if (status === PLAY_STATUS_PLAYING) {
      const cloudPos = normalizePos(info.position)
      session.state = 'playing'
      session.interrupted = false
      session.startPending = false
      session.startRetries = 0
      session.posBase = clamp(session.streamStart + cloudPos, 0, dur || 0)
      session.baseAt = now
      session.recastOnResume = false
      session.streamDone = false
      session.pausedAt = 0
      session.error = ''
      session.updatedAt = now
      session.revision++
      this._schedulePersist()
      this._schedulePoll(session, this.options.pollPlayingMs)
      return
    }
    // 暂停期间云端位置更准确时同步一下（不影响重投标记）
    const cloudPos = normalizePos(info.position)
    if (cloudPos > 0 && dur > 0) {
      const candidate = clamp(session.streamStart + cloudPos, 0, dur)
      if (candidate > 0 && Math.abs(candidate - session.posBase) <= 30) {
        session.posBase = candidate
        session.baseAt = now
      }
    }
    this._schedulePoll(session, this.options.pollPausedMs)
  }

  async _handleStatus(session, info) {
    const now = Date.now()
    const status = Number(info.status)
    const item = session.queue[session.index]
    const dur = Number(item?.duration) || 0
    const predicted = this._positionAt(session, now)
    const cloudPos = normalizePos(info.position)

    if (Number.isFinite(info.volume) && info.volume >= 0) {
      const v = clamp(Math.round(info.volume), 0, 100)
      if (session.volume !== v) {
        session.volume = v
        session.revision++
        this._schedulePersist()
      }
    }

    if (status === PLAY_STATUS_PLAYING) {
      session.startPending = false
      session.startRetries = 0
      session.stopStreak = 0
      let pos = predicted
      if (cloudPos > 0.4 || predicted < 3) pos = session.streamStart + cloudPos
      pos = clamp(pos, 0, dur || pos)
      const stateChanged = session.state !== 'playing'
      session.state = 'playing'
      session.interrupted = false
      session.posBase = pos
      session.baseAt = now
      session.updatedAt = now
      if (stateChanged) {
        session.revision++
        this._schedulePersist()
      }
      this._schedulePoll(session, this.options.pollPlayingMs)
      return
    }

    // 刚投流时的起播宽限：部分设备前几秒返回停止/暂停状态；
    // 短曲若流已读完且播放位置已到结尾，不再进入宽限重复投流
    const shortTrackFinished = session.streamDone
      && ((dur > 0 && predicted >= dur - 2) || now >= this._expectedEndAt(session) - 500)
    if (session.startPending && !shortTrackFinished && (status === 0 || status === 2 || status < 0)) {
      session.stopStreak = (session.stopStreak || 0) + 1
      const elapsed = now - (session.startAt || 0)
      if ((session.stopStreak >= 3 && elapsed >= 3500) || elapsed >= this.options.graceMs) {
        session.startPending = false
        await this._retryCastOrError(session, predicted)
      } else {
        this._schedulePoll(session, this.options.fastPollMs)
      }
      return
    }

    if (status === 2) {
      const pos = cloudPos > 0 ? clamp(session.streamStart + cloudPos, 0, dur || 0) : predicted
      await this._setPaused(session, pos, { recastOnResume: false })
      return
    }

    // status 0 / 未知：先判断是否播完
    if (this._isEnded(session, cloudPos, predicted, dur, now)) {
      await this._handleEnded(session)
      return
    }

    if (session.state === 'playing' || session.state === 'connecting') {
      const expectedEnd = this._expectedEndAt(session)
      const nearEnd = (dur > 0 && predicted >= dur - 5) || now + 4000 >= expectedEnd
      if (nearEnd && (session.stopStreak || 0) < 3) {
        session.stopStreak = (session.stopStreak || 0) + 1
        this._schedulePoll(session, this.options.fastPollMs)
        return
      }
      // 外部停止（例如语音“停止播放”）：保留当前位置并标记需要重新投流
      await this._setPaused(session, predicted, { recastOnResume: true })
      return
    }
    this._schedulePoll(session, this.options.pollPlayingMs)
  }

  _isEnded(session, cloudPos, predicted, dur, now) {
    // 注意：streamDone 只表示桥接已把整段响应写出去（数据可能还停在系统 socket 缓冲里，
    // 小文件会被瞬间读完），并不代表音箱真的播完；必须和播放进度一起判断，
    // 否则音箱中途被外部停止时会被误判为“播完”而自动切下一首。
    const nearEnd = dur > 0 && predicted >= dur - 2
    if (session.streamDone && (dur <= 0 || nearEnd)) return true
    if (dur > 0 && session.streamStart + cloudPos >= dur - 2) return true
    if (dur > 0 && predicted >= dur - 0.5) return true
    if (now >= this._expectedEndAt(session) + 2000) return true
    return false
  }

  async _retryCastOrError(session, pos) {
    const item = session.queue[session.index]
    const dur = Number(item?.duration) || 0
    if ((session.startRetries || 0) < 1) {
      const attempts = (session.startRetries || 0) + 1
      session.startRetries = attempts
      try {
        await this._cast(session, clamp(pos, 0, Math.max(0, dur - 0.05)))
        // _cast 会把 startRetries 归零（重新开始一次起播宽限），这里恢复重试计数，
        // 否则「重试后又没起播」会无限重投
        session.startRetries = attempts
        return
      } catch {
        // 继续进入错误状态
      }
    }
    const now = Date.now()
    session.state = 'error'
    session.error = '音箱未开始播放，请检查设备是否在线后点播放重试'
    session.startPending = false
    session.streamDone = false
    session.updatedAt = now
    session.revision++
    this._persistNow()
    this._clearPoll(session)
  }

  async _handleEnded(session) {
    if (session._advancing) return
    const castId = session.castId
    const index = session.index
    await this._exclusive(session, () => {
      // 排队期间若已被 stop/pause/next/seek 等命令改变状态或换了投流，旧的「播完」事件不再推进
      if (session.castId !== castId || session.index !== index) return
      if (session.state !== 'playing' && session.state !== 'connecting') return
      return this._advanceInner(session)
    })
  }

  async _advanceInner(session) {
    if (session._advancing) return
    if (session.state !== 'playing' && session.state !== 'connecting') return
    session._advancing = true
    try {
      const item = session.queue[session.index]
      const dur = Number(item?.duration) || 0
      const now = Date.now()
      // 按曲目数定时：每自然播完一首减一，归零即停在当前结尾
      if (session.timer?.active && session.timer.type === 'tracks') {
        const left = (Number(session.timer.tracksLeft) || 0) - 1
        if (left <= 0) {
          session.timer = null
          session.state = 'paused'
          session.interrupted = false
          session.posBase = dur
          session.streamStart = dur
          session.baseAt = now
          session.recastOnResume = true
          session.streamDone = false
          session.startPending = false
          session.error = ''
          session.pausedAt = now
          session.updatedAt = now
          session.revision++
          this._persistNow()
          this._schedulePoll(session, this.options.pollPausedMs)
          return
        }
        session.timer = { ...session.timer, tracksLeft: left }
      }

      const len = session.queue.length
      if (!len) {
        session.state = 'idle'
        session.updatedAt = now
        session.revision++
        this._persistNow()
        this._clearPoll(session)
        return
      }
      let nextIndex
      if (session.mode === 'single') {
        nextIndex = session.index
      } else if (session.mode === 'shuffle' && len > 1) {
        nextIndex = session.index
        for (let guard = 0; guard < 20 && nextIndex === session.index; guard += 1) {
          nextIndex = Math.floor(Math.random() * len)
        }
      } else {
        nextIndex = session.index + 1
        if (nextIndex >= len) nextIndex = 0
      }
      session.index = nextIndex
      session.streamStart = 0
      session.posBase = 0
      session.baseAt = now
      session.streamDone = false
      session.startPending = false
      session.pausedAt = 0
      session.error = ''
      session.updatedAt = now
      session.revision++
      this._schedulePersist()
      try {
        await this._cast(session, 0)
      } catch (err) {
        if (this.sessions.get(session.deviceId) !== session) return
        session.state = 'connecting'
        session.error = `自动播放下一首失败，正在重试：${err?.message || '投播失败'}`
        session.updatedAt = Date.now()
        session.revision++
        this._schedulePersist()
        this._scheduleAutoAdvanceRetry(session)
      }
    } finally {
      session._advancing = false
    }
  }

  _scheduleAutoAdvanceRetry(session) {
    if (session._advanceHandle) clearTimeout(session._advanceHandle)
    session._advanceHandle = null
    const retryIdx = Number(session._advanceRetryIdx) || 0
    if (retryIdx >= MAX_ADVANCE_RETRIES) {
      session.state = 'error'
      session.error = '自动播放下一首失败次数过多，请点播放重试'
      session.updatedAt = Date.now()
      session.revision++
      this._persistNow()
      this._clearPoll(session)
      return
    }
    const backoff = Array.isArray(this.options.backoffMs) ? this.options.backoffMs : SESSION_BACKOFF_MS
    const wait = backoff[Math.min(retryIdx, backoff.length - 1)]
    const castId = session.castId
    const index = session.index
    session._advanceHandle = setTimeout(() => {
      session._advanceHandle = null
      if (this.closed || this.sessions.get(session.deviceId) !== session) return
      if (session.state !== 'connecting' || session.castId !== castId || session.index !== index) return
      this._exclusive(session, async () => {
        if (session.state !== 'connecting' || session.castId !== castId || session.index !== index) return
        const pos = clamp(Number(session.posBase) || 0, 0, Number(session.queue[session.index]?.duration) || 0)
        try {
          await this._cast(session, pos)
        } catch (err) {
          if (this.sessions.get(session.deviceId) !== session) return
          session.state = 'connecting'
          session.error = `自动播放下一首失败，正在重试：${err?.message || '投播失败'}`
          session.updatedAt = Date.now()
          session.revision++
          this._schedulePersist()
          session._advanceRetryIdx = retryIdx + 1
          this._scheduleAutoAdvanceRetry(session)
        }
      }).catch(() => {})
    }, wait)
    session._advanceHandle.unref?.()
  }

  /* ------------------------------ 会话生命周期 ------------------------------ */

  _disposeSession(session) {
    session._opEpoch = (session._opEpoch || 0) + 1
    this._clearPoll(session)
    this._clearTimerHandle(session)
    this._clearAdvanceRetry(session)
  }

  close() {
    if (this.closed) return
    this.closed = true
    const now = Date.now()
    for (const session of this.sessions.values()) {
      if (session.state === 'playing' || session.state === 'connecting') {
        session.posBase = this._positionAt(session, now)
        session.baseAt = now
      }
      this._disposeSession(session)
    }
    if (this._persistTimer) {
      clearTimeout(this._persistTimer)
      this._persistTimer = null
    }
    this._saveAll(true)
  }

  _cleanQueue(rawQueue, allowedHosts) {
    if (!Array.isArray(rawQueue) || rawQueue.length === 0) throw userError('播放队列为空')
    if (rawQueue.length > SESSION_MAX_QUEUE) throw userError(`播放队列过长（最多 ${SESSION_MAX_QUEUE} 首）`)
    const items = []
    const seenKeys = new Set()
    for (const raw of rawQueue) {
      if (!raw || typeof raw !== 'object') throw userError('播放队列包含无效项')
      const url = String(raw.url || '').trim()
      const parsed = parseHttpUrl(url)
      if (!parsed || url.length > 4096) throw userError('曲目缺少有效的音频地址')
      if (!hostAllowed(parsed, allowedHosts)) throw userError('音频地址不在媒体库主机白名单中', 'HOST_NOT_ALLOWED')
      const duration = Number(raw.duration)
      if (!Number.isFinite(duration) || duration <= 0) throw userError('曲目缺少有效时长')
      const headers = {}
      for (const [k, v] of Object.entries(raw.headers && typeof raw.headers === 'object' ? raw.headers : {})) {
        if (ALLOWED_UPSTREAM_HEADERS.includes(k) && typeof v === 'string' && v.length < 1024) headers[k] = v
      }
      const startAt = Math.max(0, Number(raw.startAt) || 0)
      const endAt = Math.max(0, Number(raw.endAt) || 0)
      let totalDuration = Number(raw.totalDuration) > 0 ? Number(raw.totalDuration) : 0
      if (!(totalDuration > 0)) {
        totalDuration = endAt > startAt ? endAt : startAt + duration
      }
      if (endAt > startAt && endAt > totalDuration) totalDuration = endAt
      let key = String(raw.key || `${url}|${items.length}`).slice(0, 260)
      if (seenKeys.has(key)) {
        let suffix = 2
        while (seenKeys.has(`${key}#${suffix}`)) suffix += 1
        key = `${key.slice(0, 250)}#${suffix}`
      }
      seenKeys.add(key)
      items.push({
        key,
        title: String(raw.title || '').slice(0, 300),
        artist: String(raw.artist || '').slice(0, 300),
        url,
        headers,
        duration,
        startAt,
        endAt,
        totalDuration,
        audioId: String(raw.audioId || '').slice(0, 64),
      })
    }
    return items
  }
}
