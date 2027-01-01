// 桥接长跑稳定性测试：真实计时循环执行「连播 / 暂停恢复 / 外部停止 / 有声书切片拖拽 / 长章节跨令牌 TTL /
// 定时 / 队列同步 / 桥接重启恢复 / 小米云故障退避 / 音量」等场景，并持续检查内存、句柄与落盘文件。
//
// 用法：
//   SOAK_MINUTES=60 node test/soak.mjs
//   SOAK_REPORT=/path/to/report.json node test/soak.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import v8 from 'node:v8'
import {
  SESSION_POLL_PLAYING_MS,
  SESSION_POLL_PAUSED_MS,
  SESSION_POLL_FAST_MS,
  SESSION_POLL_VERIFY_MS,
  SESSION_BACKOFF_MS,
  DEFAULT_COMMAND_GAP_MS,
  STREAM_TOKEN_TTL_MS,
} from '../src/constants.js'
import { makeApp, musicTrack, sleep, waitFor } from './app-helper.js'

const MINUTES = Math.max(1, Number(process.env.SOAK_MINUTES) || 60)
// SOAK_PROFILE=production 时使用生产默认参数（6h 令牌 TTL、380ms 指令间隔、5min 退避），
// 适合 24h/72h 定时回归；默认 profile 压缩参数以便在 1h 内覆盖全部场景
const PRODUCTION = String(process.env.SOAK_PROFILE || '').toLowerCase() === 'production'
const REPORT = process.env.SOAK_REPORT || path.join(os.tmpdir(), 'zmusic-soak-report.json')
const HOSTS = ['127.0.0.1']
const STEP_TIMEOUT = 20_000

const startedAt = Date.now()
const deadline = startedAt + MINUTES * 60_000
const failures = []
const counters = {
  cycles: 0,
  steps: 0,
  casts: 0,
  autoAdvances: 0,
  pauses: 0,
  resumes: 0,
  externalStops: 0,
  seeks: 0,
  timersFired: 0,
  restarts: 0,
  cloudErrorWindows: 0,
}
let currentCycle = 0
let unhandledCount = 0
const stepDurations = []
const statusCodes = {}
let cpuBaseline = process.cpuUsage()

function ts() {
  return new Date().toISOString().slice(11, 19)
}
function log(...args) {
  console.log(`[soak ${ts()}]`, ...args)
}

process.on('unhandledRejection', (err) => {
  unhandledCount += 1
  failures.push({ cycle: currentCycle, step: 'unhandledRejection', error: String(err?.stack || err) })
  log('UNHANDLED REJECTION:', err?.stack || err)
})
process.on('uncaughtException', (err) => {
  unhandledCount += 1
  failures.push({ cycle: currentCycle, step: 'uncaughtException', error: String(err?.stack || err) })
  log('UNCAUGHT EXCEPTION:', err?.stack || err)
})

function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}

function chapters(media, file, parts, total) {
  return parts.map(([start, end, title], i) => ({
    key: `ch-${i}`,
    title: title || `第 ${i + 1} 章`,
    artist: '作者',
    url: `${media.base}${file}`,
    headers: {},
    duration: end - start,
    startAt: start,
    endAt: end,
    totalDuration: total,
    audioId: '',
  }))
}

function counts(cloud, method) {
  return cloud.stats.ubusCalls.filter((c) => c.method === method).length
}

async function main() {
  const files = {
    '/m1.mp3': { size: 40000, byteRate: 8000, pattern: true }, // 5s
    '/m2.mp3': { size: 48000, byteRate: 8000, pattern: true }, // 6s
    '/m3.mp3': { size: 32000, byteRate: 8000, pattern: true }, // 4s
    '/p.mp3': { size: 64000, byteRate: 8000, pattern: true }, // 8s
    '/s.mp3': { size: 80000, byteRate: 8000, pattern: true }, // 10s
    '/t1.mp3': { size: 16000, byteRate: 8000, pattern: true }, // 2s
    '/t2.mp3': { size: 16000, byteRate: 8000, pattern: true }, // 2s
    '/r.mp3': { size: 160000, byteRate: 8000, pattern: true }, // 20s
    '/c1.mp3': { size: 200000, byteRate: 8000, pattern: true }, // 25s
    '/c2.mp3': { size: 200000, byteRate: 8000, pattern: true }, // 25s
    '/book.m4b': { size: 480000, byteRate: 8000, pattern: true }, // 60s，5 章 x 12s
    '/long.m4b': { size: 320000, byteRate: 8000, pattern: true }, // 40s 单章
  }
  const app = await makeApp({
    mediaFiles: files,
    devices: [
      { id: 'dev-a', name: '客厅音箱', hardware: 'LX99', byteRate: 8000 },
      { id: 'dev-b', name: '卧室音箱', hardware: 'LX06', byteRate: 8000 },
    ],
    streamOptions: PRODUCTION ? { ttlMs: STREAM_TOKEN_TTL_MS } : { ttlMs: 25_000, flushIntervalMs: 5000 },
    sessionOptions: PRODUCTION
      ? {
          pollPlayingMs: SESSION_POLL_PLAYING_MS,
          pollPausedMs: SESSION_POLL_PAUSED_MS,
          pollPausedWindowMs: 60_000,
          fastPollMs: SESSION_POLL_FAST_MS,
          verifyCastMs: SESSION_POLL_VERIFY_MS,
          backoffMs: SESSION_BACKOFF_MS,
          resumeVerifyMs: 700,
          persistDelayMs: 1500,
        }
      : {
          pollPlayingMs: 1200,
          pollPausedMs: 2000,
          pollPausedWindowMs: 60_000,
          fastPollMs: 300,
          verifyCastMs: 400,
          graceMs: 3000,
          backoffMs: [400, 800, 1500, 3000],
          resumeVerifyMs: 300,
          persistDelayMs: 200,
        },
    xiaomiOptions: PRODUCTION
      ? { commandGapMs: DEFAULT_COMMAND_GAP_MS, commandJitterMs: 120, refreshCooldownMs: 60_000 }
      : { commandGapMs: 40, commandJitterMs: 0, refreshCooldownMs: 500 },
  })
  const { cloud, media, store } = app
  const devA = cloud.getDevice('dev-a')
  const devB = cloud.getDevice('dev-b')
  const T = (file, key, title, duration) => musicTrack(media, file, { key, title, duration })

  const play = async (body) => {
    const res = await app.playSession(body)
    statusCodes[res.status] = (statusCodes[res.status] || 0) + 1
    assert(res.status === 200, `playSession 失败 HTTP ${res.status}: ${JSON.stringify(res.data)}`)
    return res.data.snapshot
  }
  const cmd = async (action, extra = {}, deviceId = 'dev-a') => {
    const res = await app.command({ deviceId, action, ...extra })
    statusCodes[res.status] = (statusCodes[res.status] || 0) + 1
    assert(res.status === 200, `command ${action} 失败 HTTP ${res.status}: ${JSON.stringify(res.data)}`)
    return res.data.snapshot
  }
  const snap = (deviceId = 'dev-a') => app.getSession(deviceId)

  // 每轮开始时确保干净状态
  async function reset() {
    try {
      await cmd('stop')
    } catch {
      // 忽略
    }
    cloud.clearForcedError()
    cloud.stats.ignorePlay = false
    cloud.stats.failPlay = false
  }

  async function step(name, fn) {
    const t0 = Date.now()
    counters.steps += 1
    try {
      await fn()
      stepDurations.push(Date.now() - t0)
      log(`  ok   ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`)
    } catch (err) {
      stepDurations.push(Date.now() - t0)
      failures.push({ cycle: currentCycle, step: name, error: String(err?.stack || err) })
      log(`  FAIL ${name}: ${err?.message || err}`)
      await reset()
    }
  }

  // ---------- 各场景 ----------
  async function musicLoop() {
    const queue = [
      T('/m1.mp3', 'm1', '第一首', 5),
      T('/m2.mp3', 'm2', '第二首', 6),
      T('/m3.mp3', 'm3', '第三首', 4),
    ]
    const castsBefore = counts(cloud, 'player_play_url')
    await play({ deviceId: 'dev-a', queue, index: 0, mode: 'loop', allowedHosts: HOSTS, volume: 55 })
    // 自动切到第二首
    await waitFor(async () => {
      const s = await snap()
      return s && s.index === 1 && s.state === 'playing' ? s : null
    }, { timeout: STEP_TIMEOUT, interval: 150, label: '连播到第二首' })
    counters.autoAdvances += 1
    // 再到第三首
    await waitFor(async () => {
      const s = await snap()
      return s && s.index === 2 && s.state === 'playing' ? s : null
    }, { timeout: STEP_TIMEOUT, interval: 150, label: '连播到第三首' })
    counters.autoAdvances += 1
    // 循环回第一首
    const wrapped = await waitFor(async () => {
      const s = await snap()
      return s && s.index === 0 && s.state === 'playing' ? s : null
    }, { timeout: STEP_TIMEOUT, interval: 150, label: '循环回第一首' })
    counters.autoAdvances += 1
    assert(wrapped.trackKey === 'm1', `回绕曲目异常：${wrapped.trackKey}`)
    // 回绕瞬间快照可能先于投流完成（切歌时保持 playing，_cast 尚未发出第 4 次投流），等投流计数到位再断言
    await waitFor(() => counts(cloud, 'player_play_url') - castsBefore >= 4, { timeout: 5000, interval: 60, label: '回绕投流完成' })
    assert(counts(cloud, 'player_play_url') - castsBefore >= 4, '应至少投流 4 次（含回绕）')
    counters.casts += counts(cloud, 'player_play_url') - castsBefore
    assert(devA.status === 1, '音箱应处于播放状态')
  }

  async function pauseResume() {
    await play({
      deviceId: 'dev-a',
      queue: [T('/p.mp3', 'p', '暂停测试', 8)],
      index: 0,
      mode: 'loop',
      allowedHosts: HOSTS,
    })
    await waitFor(async () => ((await snap()).position || 0) > 1.5, { timeout: 6000, interval: 120, label: '播放推进到 1.5s' })
    const fetchesBefore = cloud.stats.streamFetches.filter((f) => f.device === 'dev-a').length
    const paused = await cmd('pause')
    counters.pauses += 1
    assert(paused.state === 'paused', `暂停后状态应为 paused：${paused.state}`)
    assert(paused.position > 1.0 && paused.position < 5.5, `暂停位置异常：${paused.position}`)
    await sleep(1500)
    const still = await snap()
    assert(still.state === 'paused', `暂停期间状态变化：${still.state}`)
    assert(Math.abs(still.position - paused.position) < 0.15, `暂停后位置漂移：${still.position} vs ${paused.position}`)
    const resumed = await cmd('play')
    counters.resumes += 1
    assert(resumed.state === 'playing', `恢复后状态应为 playing：${resumed.state}`)
    assert(resumed.position < paused.position + 2.5, `续播不应从头开始：${resumed.position} vs ${paused.position}`)
    await sleep(1200)
    const after = await snap()
    assert(after.state === 'playing' && after.position > paused.position - 0.4, `恢复后位置异常：${after.position} vs ${paused.position}`)
    const fetchesAfter = cloud.stats.streamFetches.filter((f) => f.device === 'dev-a').length
    assert(fetchesAfter === fetchesBefore, '普通机型云端续播不应重新拉流')
    // 停止
    const stopped = await cmd('stop')
    assert(stopped.state === 'idle', `停止后状态应为 idle：${stopped.state}`)
  }

  async function externalStop() {
    await play({
      deviceId: 'dev-a',
      queue: [T('/p.mp3', 'p2', '外部停止测试', 8)],
      index: 0,
      mode: 'loop',
      allowedHosts: HOSTS,
    })
    await waitFor(async () => ((await snap()).position || 0) > 1.2, { timeout: 6000, interval: 120, label: '播放推进到 1.2s' })
    const r = await app.api.xiaomi.operation('dev-a', 'stop')
    assert(r.ok, '外部停止指令失败')
    const paused = await waitFor(async () => {
      const s = await snap()
      return s.state === 'paused' && s.position > 0.8 ? s : null
    }, { timeout: 8000, interval: 150, label: '检测到外部停止' })
    counters.externalStops += 1
    const fetchesBefore = cloud.stats.streamFetches.filter((f) => f.device === 'dev-a').length
    const resumed = await cmd('play')
    counters.resumes += 1
    assert(resumed.state === 'playing', `外部停止后点播放应恢复播放：${resumed.state}`)
    await waitFor(() => cloud.stats.streamFetches.filter((f) => f.device === 'dev-a').length > fetchesBefore, { timeout: 5000, interval: 100, label: '外部停止后重投流' })
    await waitFor(async () => {
      const s = await snap()
      return s.state === 'playing' && s.position >= paused.position - 0.6 ? s : null
    }, { timeout: 6000, interval: 150, label: '从外部停止位置续播' })
    await cmd('stop')
  }

  async function audiobook() {
    const book = chapters(media, '/book.m4b', [[0, 12], [12, 24], [24, 36], [36, 48], [48, 60]], 60)
    await play({ deviceId: 'dev-a', queue: book, index: 1, mode: 'loop', allowedHosts: HOSTS, startAt: 3 })
    await sleep(1200)
    let s = await snap()
    assert(s.index === 1, `应从第二章开始：${s.index}`)
    assert(Math.abs(s.position - 3) < 1.5, `起点位置异常：${s.position}`)
    // 章内绝对拖动
    s = await cmd('seek', { position: 1 })
    counters.seeks += 1
    assert(Math.abs(s.position - 1) < 0.6, `章内拖动位置异常：${s.position}`)
    // 跨章快退 5 秒 -> 第一章 8 秒附近
    await sleep(500)
    s = await cmd('seekRelative', { delta: -5 })
    counters.seeks += 1
    assert(s.index === 0, `跨章快退应进入第一章：${s.index}`)
    assert(s.position > 7 && s.position < 9.5, `跨章快退位置异常：${s.position}`)
    // 跨章快进 8 秒 -> 第二章 3 秒附近
    s = await cmd('seekRelative', { delta: 8 })
    counters.seeks += 1
    assert(s.index === 1, `跨章快进应回到第二章：${s.index}`)
    assert(s.position > 2 && s.position < 5.5, `跨章快进位置异常：${s.position}`)
    // 暂停后拖动只保存位置，点播放从新位置投流
    await cmd('pause')
    counters.pauses += 1
    const castsBefore = counts(cloud, 'player_play_url')
    s = await cmd('seek', { position: 1.5 })
    assert(s.state === 'paused', `暂停时拖动不应开始播放：${s.state}`)
    assert(counts(cloud, 'player_play_url') === castsBefore, '暂停时拖动不应投流')
    s = await cmd('play')
    counters.resumes += 1
    assert(s.state === 'playing' && Math.abs(s.position - 1.5) < 1, `暂停拖动后播放位置异常：${s.position}`)
    // 自然播到章节末尾（12s = 章节时长），自动进入第三章
    s = await waitFor(async () => {
      const cur = await snap()
      return cur.index === 2 && cur.state === 'playing' ? cur : null
    }, { timeout: 18_000, interval: 200, label: '章节播完自动进入下一章' })
    counters.autoAdvances += 1
    assert(s.trackKey === 'ch-2', `自动进入章节异常：${s.trackKey}`)
    await cmd('stop')
  }

  async function longChapter() {
    const track = {
      key: 'long',
      title: '长章节',
      artist: '作者',
      url: `${media.base}/long.m4b`,
      headers: {},
      duration: 40,
      startAt: 0,
      endAt: 0,
      totalDuration: 40,
      audioId: '',
    }
    const fetchesBefore = cloud.stats.streamFetches.length
    await play({ deviceId: 'dev-a', queue: [track], index: 0, mode: 'loop', allowedHosts: HOSTS })
    await waitFor(() => cloud.stats.streamFetches.length > fetchesBefore, { timeout: 6000, interval: 100, label: '长章节开始拉流' })
    const streamFetch = cloud.stats.streamFetches[cloud.stats.streamFetches.length - 1]
    assert(streamFetch.device === 'dev-a' && streamFetch.status === 200 && streamFetch.length === 320000, `长章节拉流异常：${JSON.stringify(streamFetch)}`)
    const token = new URL(streamFetch.url).searchParams.get('token')
    // 令牌 TTL 为 25 秒：播到 32 秒的过程中每 8 秒带 Range 访问一次，验证滑动续期
    const probes = []
    for (const target of [8, 16, 24, 32]) {
      await waitFor(async () => ((await snap()).position || 0) >= target, { timeout: 15_000, interval: 200, label: `长章节推进到 ${target}s` })
      const res = await fetch(`${app.base}/api/stream?token=${encodeURIComponent(token)}`, { headers: { Range: 'bytes=0-1' } })
      const body = await res.arrayBuffer()
      assert(res.status === 206 && body.byteLength === 2, `第 ${target}s 探测令牌失败：HTTP ${res.status}`)
      probes.push(target)
      const s = await snap()
      assert(s.state === 'playing' && s.index === 0, `长章节中途状态异常：${s.state}/${s.index}`)
    }
    assert(probes.length === 4, '探测次数不足')
    const totalFetchesForDevice = cloud.stats.streamFetches.slice(fetchesBefore).filter((f) => f.device === 'dev-a').length
    assert(totalFetchesForDevice === 1, `长章节不应重复投流：${totalFetchesForDevice}`)
    counters.seeks += probes.length
    await cmd('stop')
  }

  async function timers() {
    // 分钟定时
    await play({ deviceId: 'dev-a', queue: [T('/s.mp3', 's', '定时', 10)], index: 0, mode: 'loop', allowedHosts: HOSTS })
    await waitFor(async () => ((await snap()).position || 0) > 0.4, { timeout: 5000, interval: 100, label: '定时曲目开始播放' })
    const t0 = Date.now()
    let s = await cmd('setTimer', { type: 'minutes', minutes: 0.05, remainingSec: 3 })
    assert(s.timer && s.timer.type === 'minutes' && s.timer.remainingSec >= 2 && s.timer.remainingSec <= 3, `定时快照异常：${JSON.stringify(s.timer)}`)
    s = await waitFor(async () => {
      const cur = await snap()
      return cur.state === 'paused' && !cur.timer ? cur : null
    }, { timeout: 8000, interval: 120, label: '分钟定时到点暂停' })
    const firedAfter = Date.now() - t0
    assert(firedAfter >= 2500 && firedAfter < 7000, `分钟定时触发时间异常：${firedAfter}ms`)
    assert(s.position > 1 && s.position < 5.5, `定时暂停位置异常：${s.position}`)
    assert(devA.status !== 1, '定时到点后音箱应停止播放')
    counters.timersFired += 1
    // 定时暂停后恢复
    s = await cmd('play')
    counters.resumes += 1
    assert(s.state === 'playing', `定时暂停后播放应恢复：${s.state}`)
    await sleep(600)
    // 清除本机逻辑：停止
    await cmd('stop')

    // 按曲目数定时
    await play({
      deviceId: 'dev-a',
      queue: [T('/t1.mp3', 't1', 'T1', 2), T('/t2.mp3', 't2', 'T2', 2)],
      index: 0,
      mode: 'loop',
      allowedHosts: HOSTS,
    })
    await waitFor(async () => ((await snap()).position || 0) > 0.3, { timeout: 5000, interval: 100, label: '按曲目定时开始' })
    s = await cmd('setTimer', { type: 'tracks', tracksLeft: 1, tracksTotal: 1 })
    assert(s.timer && s.timer.type === 'tracks' && s.timer.tracksLeft === 1, `按曲目定时快照异常：${JSON.stringify(s.timer)}`)
    s = await waitFor(async () => {
      const cur = await snap()
      return cur.state === 'paused' && !cur.timer && cur.index === 0 ? cur : null
    }, { timeout: 10_000, interval: 150, label: '按曲目定时播完暂停' })
    assert(Math.abs(s.position - 2) < 0.4, `按曲目定时应停在曲目结尾：${s.position}`)
    assert(devA.status !== 1, '按曲目定时结束后音箱应停止')
    counters.timersFired += 1
    await cmd('stop')

    // 指定时刻（用 remainingSec 模拟 2 秒后到点）
    await play({ deviceId: 'dev-a', queue: [T('/s.mp3', 's2', '时刻定时', 10)], index: 0, mode: 'loop', allowedHosts: HOSTS })
    await waitFor(async () => ((await snap()).position || 0) > 0.3, { timeout: 5000, interval: 100, label: '时刻定时开始' })
    s = await cmd('setTimer', { type: 'clock', clock: '23:59', remainingSec: 2 })
    assert(s.timer && s.timer.type === 'clock', `时刻定时快照异常：${JSON.stringify(s.timer)}`)
    s = await waitFor(async () => {
      const cur = await snap()
      return cur.state === 'paused' && !cur.timer ? cur : null
    }, { timeout: 8000, interval: 120, label: '时刻定时到点暂停' })
    counters.timersFired += 1
    await cmd('stop')
  }

  async function queueSyncAndModes() {
    await play({
      deviceId: 'dev-a',
      queue: [T('/p.mp3', 'qa', 'QA', 8), T('/m2.mp3', 'qb', 'QB', 6)],
      index: 0,
      mode: 'loop',
      allowedHosts: HOSTS,
    })
    await waitFor(async () => ((await snap()).position || 0) > 0.8, { timeout: 5000, interval: 100, label: '队列同步开始播放' })
    // 当前曲目被移出队列 -> 停止音箱并停下等待
    let s = await cmd('setQueue', {
      queue: [T('/m2.mp3', 'qb', 'QB', 6), T('/m1.mp3', 'qm', 'QM', 5)],
      index: 0,
    })
    assert(s.state === 'paused' && s.trackKey === 'qb' && s.position === 0 && s.queueLength === 2, `队列替换后状态异常：${JSON.stringify(s)}`)
    assert(devA.status === 0, '当前曲目被移出队列后应停止音箱')
    s = await cmd('play')
    counters.resumes += 1
    assert(s.state === 'playing' && s.trackKey === 'qb', `新队列播放异常：${s.state}/${s.trackKey}`)
    // 新队列保留当前曲目但换了位置 -> 索引跟随
    s = await cmd('setQueue', {
      queue: [T('/m1.mp3', 'qm', 'QM', 5), T('/m2.mp3', 'qb', 'QB', 6), T('/m3.mp3', 'qm3', 'QM3', 4)],
    })
    assert(s.index === 1 && s.trackKey === 'qb' && s.state === 'playing', `队列重排后索引应跟随：${s.index}/${s.trackKey}/${s.state}`)
    // 音量
    s = await cmd('setVolume', { volume: 33 })
    assert(s.volume === 33 && devA.vol === 33, `音量设置异常：${s.volume}/${devA.vol}`)
    // 切歌（音乐是上一首/下一首）
    const beforeNext = (await snap()).index
    s = await cmd('next')
    assert(s.index === (beforeNext + 1) % 3 && s.state === 'playing', `下一首异常：${s.index}`)
    s = await cmd('prev')
    assert(s.index === beforeNext && s.state === 'playing', `上一首异常：${s.index}`)
    // 随机模式
    s = await cmd('setMode', { mode: 'shuffle' })
    assert(s.mode === 'shuffle', '设为随机模式失败')
    const shuffleFrom = (await snap()).index
    s = await cmd('next')
    assert(s.index !== shuffleFrom && s.state === 'playing', `随机切歌不应停在当前曲目：${s.index}`)
    await cmd('setMode', { mode: 'loop' })
    await cmd('stop')
  }

  async function singleLoop() {
    await play({
      deviceId: 'dev-a',
      queue: [T('/t1.mp3', 't1', 'T1', 2), T('/t2.mp3', 't2', 'T2', 2)],
      index: 0,
      mode: 'single',
      allowedHosts: HOSTS,
    })
    await waitFor(async () => ((await snap()).position || 0) > 0.3, { timeout: 5000, interval: 100, label: '单曲循环开始' })
    const endedBefore = devA.endedCount
    await waitFor(() => devA.endedCount >= endedBefore + 1, { timeout: 8000, interval: 150, label: '单曲第一遍播完' })
    await waitFor(async () => {
      const s = await snap()
      return s.index === 0 && s.state === 'playing' ? s : null
    }, { timeout: 5000, interval: 150, label: '单曲循环重投当前曲目' })
    counters.autoAdvances += 1
    await sleep(1200)
    const s = await snap()
    assert(s.index === 0 && s.trackKey === 't1' && s.state === 'playing', `单曲循环状态异常：${s.index}/${s.trackKey}/${s.state}`)
    await cmd('stop')
  }

  async function restartRecovery() {
    await play({
      deviceId: 'dev-a',
      queue: [T('/r.mp3', 'r', '重启恢复', 20), T('/m1.mp3', 'm1', '下一首', 5)],
      index: 0,
      mode: 'loop',
      allowedHosts: HOSTS,
    })
    await waitFor(async () => ((await snap()).position || 0) > 2, { timeout: 6000, interval: 150, label: '重启前播放到 2s' })
    const before = await snap()
    const castsBefore = counts(cloud, 'player_play_url')
    await app.restartServer()
    counters.restarts += 1
    const restored = await snap()
    assert(restored.state === 'interrupted' && restored.interrupted === true, `重启后应为 interrupted：${restored.state}`)
    assert(Math.abs(restored.position - before.position) < 1.0, `重启恢复位置偏差过大：${restored.position} vs ${before.position}`)
    await sleep(1200)
    assert(counts(cloud, 'player_play_url') === castsBefore, '重启后不应自动出声')
    const stillInterrupted = await snap()
    assert(stillInterrupted.state === 'interrupted', `重启后应保持 interrupted：${stillInterrupted.state}`)
    const resumed = await cmd('play')
    counters.resumes += 1
    assert(resumed.state === 'playing', `重启后点播放应恢复：${resumed.state}`)
    assert(resumed.position >= restored.position - 0.6 && resumed.position < restored.position + 2, `重启后应从保存位置续播：${resumed.position} vs ${restored.position}`)
    await sleep(1200)
    const after = await snap()
    assert(after.state === 'playing' && after.position > resumed.position, `重启续播后位置未推进：${after.position}`)
    await cmd('stop')
  }

  async function cloudErrorWindow() {
    await play({
      deviceId: 'dev-a',
      queue: [T('/c1.mp3', 'c1', '云故障', 25), T('/c2.mp3', 'c2', '下一首', 25)],
      index: 0,
      mode: 'loop',
      allowedHosts: HOSTS,
    })
    await waitFor(async () => ((await snap()).position || 0) > 1, { timeout: 6000, interval: 120, label: '云故障前播放推进' })
    cloud.setForcedError(0, 3500)
    const warned = await waitFor(async () => {
      const s = await snap()
      return s && s.warning ? s : null
    }, { timeout: 5000, interval: 120, label: '云端故障出现提示' })
    assert(/小米云暂时不可用/.test(warned.warning), `故障提示文案异常：${warned.warning}`)
    assert(warned.state === 'playing', `云端故障不应打断播放状态：${warned.state}`)
    counters.cloudErrorWindows += 1
    const recovered = await waitFor(async () => {
      const s = await snap()
      return s && !s.warning && s.state === 'playing' ? s : null
    }, { timeout: 14_000, interval: 200, label: '云端恢复后提示消失' })
    assert(recovered.index === 0 && recovered.position > 2, `云端恢复后位置异常：${recovered.position}`)
    cloud.clearForcedError()
    await cmd('stop')
  }

  async function secondDevice() {
    // 第二台设备（需停止机型 LX06）：投流、暂停走 stop、恢复重投偏移流
    await play({
      deviceId: 'dev-b',
      queue: [T('/p.mp3', 'p-b', '卧室', 8)],
      index: 0,
      mode: 'loop',
      allowedHosts: HOSTS,
    })
    await waitFor(async () => ((await snap('dev-b')).position || 0) > 1, { timeout: 6000, interval: 120, label: 'dev-b 播放推进' })
    const paused = await cmd('pause', {}, 'dev-b')
    counters.pauses += 1
    assert(paused.state === 'paused' && paused.position > 0.6, `dev-b 暂停异常：${JSON.stringify(paused)}`)
    assert(devB.status === 0, 'LX06 暂停应发送 stop')
    const fetchesBefore = cloud.stats.streamFetches.filter((f) => f.device === 'dev-b').length
    const resumed = await cmd('play', {}, 'dev-b')
    counters.resumes += 1
    assert(resumed.state === 'playing', `dev-b 恢复失败：${resumed.state}`)
    await waitFor(() => cloud.stats.streamFetches.filter((f) => f.device === 'dev-b').length > fetchesBefore, { timeout: 5000, interval: 100, label: 'dev-b 重投偏移流' })
    await waitFor(async () => {
      const s = await snap('dev-b')
      return s.state === 'playing' && s.position >= paused.position - 0.6 ? s : null
    }, { timeout: 6000, interval: 150, label: 'dev-b 从偏移续播' })
    await cmd('stop', {}, 'dev-b')
  }

  // 资源采样：内存、CPU 累计、句柄/fd、GC 堆水位与落盘文件
  const sample = () => {
    const mem = process.memoryUsage()
    const cpu = process.cpuUsage()
    const v8heap = v8.getHeapStatistics()
    let streamsItems = 0
    try {
      streamsItems = app.api.streams.items.size
    } catch {
      // 忽略
    }
    let fdCount = -1
    try {
      if (process.platform === 'linux') fdCount = fs.readdirSync('/proc/self/fd').length
    } catch {
      // 非 Linux 环境不可用
    }
    const sizeOf = (file) => {
      try {
        return fs.statSync(file).size
      } catch {
        return 0
      }
    }
    return {
      rssMB: +(mem.rss / 1048576).toFixed(1),
      heapMB: +(mem.heapUsed / 1048576).toFixed(1),
      v8UsedHeapMB: +(v8heap.used_heap_size / 1048576).toFixed(1),
      cpuUserMs: Math.round((cpu.user - cpuBaseline.user) / 1000),
      cpuSystemMs: Math.round((cpu.system - cpuBaseline.system) / 1000),
      fdCount,
      handles: typeof process._getActiveHandles === 'function' ? process._getActiveHandles().length : -1,
      streamsItems,
      sessionsBytes: sizeOf(store.sessionsFile),
      streamsBytes: sizeOf(store.streamsFile),
    }
  }

  log(`开始长跑测试：${MINUTES} 分钟，报告路径 ${REPORT}`)
  const baseline = sample()
  log('基线采样', JSON.stringify(baseline))
  let maxHeap = baseline.heapMB
  let maxHandles = baseline.handles
  let maxStreamsItems = baseline.streamsItems
  const cycleLog = []

  while (Date.now() < deadline) {
    currentCycle += 1
    counters.cycles = currentCycle
    const cycleStart = Date.now()
    log(`===== 第 ${currentCycle} 轮开始 =====`)
    await step('歌单自动连播与循环', musicLoop)
    await step('暂停与云端续播', pauseResume)
    await step('外部停止后恢复', externalStop)
    await step('有声书章节切片与拖拽', audiobook)
    await step('长章节跨令牌 TTL', longChapter)
    await step('定时停止（分钟/曲目数/时刻）', timers)
    await step('队列同步、音量与切歌模式', queueSyncAndModes)
    await step('单曲循环', singleLoop)
    await step('桥接重启后手动续播', restartRecovery)
    await step('小米云故障退避与恢复', cloudErrorWindow)
    await step('第二台音箱（需停止机型）', secondDevice)
    await reset()
    const m = sample()
    maxHeap = Math.max(maxHeap, m.heapMB)
    maxHandles = Math.max(maxHandles, m.handles)
    maxStreamsItems = Math.max(maxStreamsItems, m.streamsItems)
    const seconds = ((Date.now() - cycleStart) / 1000).toFixed(0)
    cycleLog.push({ cycle: currentCycle, seconds: Number(seconds), ...m })
    log(`===== 第 ${currentCycle} 轮结束（${seconds}s） 采样 ${JSON.stringify(m)} 失败累计 ${failures.length} =====`)
    if (failures.length >= 8) {
      log('失败次数过多，提前结束长跑')
      break
    }
    // 避免空转
    await sleep(500)
  }

  const finalSample = sample()
  try {
    await cmd('stop')
    const res = await app.playSession({ deviceId: 'dev-a', queue: [], index: 0, mode: 'loop', allowedHosts: HOSTS })
    if (res.status === 200) await cmd('stop')
  } catch {
    // 忽略清理错误
  }
  await app.close()
  app.cleanup()

  const sortedRt = [...stepDurations].sort((a, b) => a - b)
  const pct = (p) => (sortedRt.length ? sortedRt[Math.min(sortedRt.length - 1, Math.ceil(sortedRt.length * p) - 1)] : 0)
  const summary = {
    startedAt: new Date(startedAt).toISOString(),
    endedAt: new Date().toISOString(),
    profile: PRODUCTION ? 'production' : 'compressed',
    minutes: +((Date.now() - startedAt) / 60000).toFixed(2),
    rtMs: { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), max: sortedRt.at(-1) || 0 },
    statusCodes,
    cycles: counters.cycles,
    steps: counters.steps,
    counters,
    failures,
    unhandledCount,
    baseline,
    final: finalSample,
    maxHeapMB: maxHeap,
    maxHandles,
    maxStreamsItems,
    cloud: {
      ubusCalls: cloud.stats.ubusCalls.length,
      streamFetches: cloud.stats.streamFetches.length,
      deviceListCalls: cloud.stats.deviceListCalls,
      serviceLoginCalls: cloud.stats.serviceLoginCalls,
    },
    cyclesDetail: cycleLog,
  }
  fs.writeFileSync(REPORT, JSON.stringify(summary, null, 2))
  log('===== 长跑结束 =====')
  log(JSON.stringify({ ...summary, cyclesDetail: undefined }, null, 2))
  // 断言资源没有失控增长
  const problems = []
  if (failures.length) problems.push(`存在 ${failures.length} 个失败步骤`)
  if (finalSample.heapMB - baseline.heapMB > 120) problems.push(`堆内存增长过大：${baseline.heapMB}MB -> ${finalSample.heapMB}MB`)
  if (maxStreamsItems > 200) problems.push(`流令牌条目异常增长：${maxStreamsItems}`)
  if (finalSample.sessionsBytes > 512 * 1024) problems.push(`sessions.json 过大：${finalSample.sessionsBytes}`)
  if (finalSample.streamsBytes > 1024 * 1024) problems.push(`streams.json 过大：${finalSample.streamsBytes}`)
  if (problems.length) {
    log('存在问题：', problems.join('；'))
    process.exitCode = 1
  } else {
    log('长跑通过：无失败步骤，资源增长在预期范围内')
  }
}

main().catch((err) => {
  console.error('[soak] 主流程异常退出：', err)
  process.exit(2)
})
