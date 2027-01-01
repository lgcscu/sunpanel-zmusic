import {
  ACCOUNT_BASE_URL,
  MINA_API_BASE_URL,
  DEFAULT_COMMAND_GAP_MS,
  DEFAULT_COMMAND_JITTER_MS,
  TOKEN_REFRESH_COOLDOWN_MS,
  MINA_SID,
  QR_LOGIN_SID,
  QR_MAX_POLL_COUNT,
  QR_POLL_TIMEOUT,
  SERVICE_TOKEN_VALID_HOURS,
  TOKEN_REFRESH_THRESHOLD_HOURS,
  DEFAULT_MUSIC_AUDIO_ID,
  MUSIC_CP_ID,
  generateRequestId,
  formatUserAgent,
  needUseMusicApi,
} from './constants.js'
import {
  CookieJar,
  appendQuery,
  encodeForm,
  findSetCookieValue,
  parseJson,
  request,
  requestWithRedirects,
  sha1Base64,
} from './http.js'

const PLAY_STATUS_PLAYING = 1
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function pickString(obj, key, fallback = '') {
  const v = obj?.[key]
  return v === undefined || v === null ? fallback : String(v)
}

/** nonce 在小米响应里可能是超出 JS 安全整数范围的数字，必须从原始文本提取 */
function extractBigIntField(text, field) {
  const m = String(text || '').match(new RegExp(`"${field}"\\s*:\\s*(-?\\d+)`))
  return m ? m[1] : ''
}

class TimeoutError extends Error {}

export class XiaomiClient {
  constructor(store, options = {}) {
    this.store = store
    this.qrSession = null
    this.queues = new Map()
    this.accountBaseUrl = String(options.accountBaseUrl || ACCOUNT_BASE_URL).replace(/\/+$/, '')
    this.minaBaseUrl = String(options.minaBaseUrl || MINA_API_BASE_URL).replace(/\/+$/, '')
    this.commandGapMs = options.commandGapMs === undefined ? DEFAULT_COMMAND_GAP_MS : Number(options.commandGapMs) || 0
    this.commandJitterMs = options.commandJitterMs === undefined ? DEFAULT_COMMAND_JITTER_MS : Number(options.commandJitterMs) || 0
    this.refreshCooldownMs = options.refreshCooldownMs === undefined ? TOKEN_REFRESH_COOLDOWN_MS : Number(options.refreshCooldownMs) || 0
    this.refreshPromise = null
    this.refreshCooldownUntil = 0
    this.lastRequestAt = new Map()
  }

  get token() {
    return this.store.xiaomi
  }

  get userAgent() {
    return formatUserAgent(this.token?.deviceId)
  }

  ensureDeviceId() {
    if (!this.store.xiaomi.deviceId) {
      this.store.xiaomi.deviceId = `zmusic_${Math.random().toString(36).slice(2, 14)}`
      this.store.persistXiaomi()
    }
    return this.store.xiaomi.deviceId
  }

  isServiceTokenValid() {
    const t = this.token
    if (!t?.serviceToken || !t?.userId) return false
    const expireAt = Number(t.expiresAt) || 0
    return expireAt - Date.now() > TOKEN_REFRESH_THRESHOLD_HOURS * 3600 * 1000
  }

  serviceTokenRemainingMs() {
    const expireAt = Number(this.token?.expiresAt) || 0
    return expireAt - Date.now()
  }

  // ===== 扫码登录 =====

  async getQRCode() {
    this.qrSession = null
    const jar = new CookieJar()
    const deviceId = this.ensureDeviceId()
    const stepUrl = `${this.accountBaseUrl}/pass/serviceLogin?sid=${QR_LOGIN_SID}&_json=true`
    const stepRes = await request(stepUrl, {
      headers: {
        'User-Agent': this.userAgent,
        Cookie: `sdkVersion=3.8.6; deviceId=${deviceId}`,
      },
    })
    jar.absorb(stepRes.setCookie)
    const step = parseJson(stepRes.text)
    const sign = pickString(step, '_sign')
    const qs = pickString(step, 'qs')
    const callback = pickString(step, 'callback')
    if (!sign || !qs || !callback) return null

    const qrUrl = `${this.accountBaseUrl}/longPolling/loginUrl?${encodeForm({
      _qrsize: '240',
      qs,
      sid: QR_LOGIN_SID,
      _sign: sign,
      callback,
      _json: 'true',
      _dc: String(Date.now()),
    })}`
    const res = await request(qrUrl, {
      headers: { 'User-Agent': this.userAgent, Cookie: jar.header() },
    })
    jar.absorb(res.setCookie)
    const data = parseJson(res.text)
    if (Number(data?.code || 0) !== 0) return null
    const lp = pickString(data, 'lp')
    if (!lp) return null

    this.qrSession = { pollUrl: lp, jar, count: 0, streak: 0 }
    const qrSrc = pickString(data, 'qr')
    const qrcodeImage = qrSrc ? await this.fetchQrImage(qrSrc, jar) : ''
    return {
      qrcodeUrl: qrSrc || pickString(data, 'loginUrl'),
      qrcodeImage,
      loginUrl: pickString(data, 'loginUrl'),
    }
  }

  /** 小米二维码图片需带登录会话 Cookie 拉取，转 data URI 交给管理页，避免浏览器跨域/防盗链 */
  async fetchQrImage(qrSrc, jar) {
    if (/^data:image\//i.test(qrSrc)) return qrSrc
    if (!/^https?:\/\//i.test(qrSrc)) return ''
    try {
      const sameOrigin = new URL(qrSrc).hostname.toLowerCase() === new URL(this.accountBaseUrl).hostname.toLowerCase()
      const headers = { 'User-Agent': this.userAgent }
      if (sameOrigin) {
        headers.Cookie = jar.header()
        headers.Referer = 'https://account.xiaomi.com/'
      }
      const res = await request(qrSrc, { headers, binary: true, timeoutMs: 10000 })
      const type = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
      if (res.status !== 200 || !/^image\//.test(type) || !res.buffer?.length) return ''
      return `data:${type};base64,${res.buffer.toString('base64')}`
    } catch {
      return ''
    }
  }

  async pollQRCode() {
    const session = this.qrSession
    if (!session) return { state: 'failed', message: '请先获取二维码' }
    session.count += 1
    if (session.count > QR_MAX_POLL_COUNT) {
      this.qrSession = null
      return { state: 'expired', message: '二维码已过期，请重新获取' }
    }
    let res
    try {
      res = await request(session.pollUrl, {
        headers: { 'User-Agent': this.userAgent, Cookie: session.jar.header() },
        timeoutMs: QR_POLL_TIMEOUT,
      })
    } catch (err) {
      if (err?.message === '请求超时') return { state: 'waiting', message: '等待扫码' }
      return { state: 'failed', message: '轮询失败，请重新获取二维码' }
    }
    session.jar.absorb(res.setCookie)
    if (res.status === 403) {
      this.qrSession = null
      return { state: 'expired', message: '二维码已失效，请重新获取' }
    }
    if (res.status >= 400) {
      return { state: 'waiting', message: '等待扫码' }
    }
    const data = parseJson(res.text)
    if (!data) return { state: 'waiting', message: '等待扫码' }
    if (Number(data.code || 0) !== 0) {
      session.streak += 1
      if (session.streak >= 2) {
        this.qrSession = null
        return { state: 'expired', message: '二维码已过期，请重新获取' }
      }
      return { state: 'waiting', message: '等待扫码' }
    }
    session.streak = 0
    const passToken = pickString(data, 'passToken')
    const userId = pickString(data, 'userId')
    if (!passToken || !userId) return { state: 'scanned', message: '已扫码，请在手机上确认登录' }

    const ok = await this.exchangeServiceToken(passToken, userId, MINA_SID, pickString(data, 'cUserId'))
    this.qrSession = null
    if (!ok.ok) return { state: 'failed', message: ok.error }
    return { state: 'confirmed', message: '登录成功' }
  }

  async exchangeServiceToken(passToken, userId, sid = MINA_SID, cUserId = '') {
    const deviceId = this.ensureDeviceId()
    const cookie = [
      `passToken=${passToken}`,
      `userId=${userId}`,
      `deviceId=${deviceId}`,
      'sdkVersion=3.8.6',
    ]
    if (cUserId) cookie.push(`cUserId=${cUserId}`)
    const url = `${this.accountBaseUrl}/pass/serviceLogin?sid=${sid}&_json=true`
    const res = await request(url, {
      headers: { 'User-Agent': this.userAgent, Cookie: cookie.join('; ') },
    })
    const data = parseJson(res.text)
    if (Number(data?.code || 0) !== 0) {
      return { ok: false, error: `获取登录签名失败（code=${data?.code ?? 'unknown'}）` }
    }
    const location = pickString(data, 'location')
    const ssecurity = pickString(data, 'ssecurity')
    if (!location || !ssecurity) return { ok: false, error: '登录响应缺少必要字段' }
    const nonce = extractBigIntField(res.text, 'nonce') || pickString(data, 'nonce')
    const clientSign = sha1Base64(`nonce=${nonce}&${ssecurity}`)
    const target = appendQuery(location, { _userIdNeedEncrypt: 'true', clientSign })
    let followed
    try {
      const authHosts = [new URL(this.accountBaseUrl).hostname, new URL(this.minaBaseUrl).hostname]
      followed = await requestWithRedirects(target, {
        headers: { 'User-Agent': this.userAgent, Cookie: cookie.join('; ') },
        allowedHosts: authHosts,
      })
    } catch {
      return { ok: false, error: '换取 serviceToken 时网络失败' }
    }
    const serviceToken = findSetCookieValue(followed.setCookie, 'serviceToken')
    if (!serviceToken) return { ok: false, error: '未获取到 serviceToken，请重新扫码' }
    this.store.setXiaomiToken({
      passToken,
      userId: pickString(data, 'userId', userId),
      cUserId,
      deviceId,
      serviceToken,
      expiresAt: Date.now() + SERVICE_TOKEN_VALID_HOURS * 3600 * 1000,
    })
    return { ok: true }
  }

  /** 用 passToken 换 serviceToken：并发调用合并为一次（singleflight），失败后进入冷却避免循环重试 */
  async refreshServiceToken({ force = false } = {}) {
    const t = this.token
    if (!t?.passToken || !t?.userId) return false
    const now = Date.now()
    if (!force && this.refreshCooldownUntil > now) return false
    if (this.refreshPromise) return this.refreshPromise
    this.refreshPromise = (async () => {
      try {
        const ok = await this.exchangeServiceToken(t.passToken, t.userId, MINA_SID, t.cUserId)
        if (ok.ok) {
          this.refreshCooldownUntil = 0
          return true
        }
        this.refreshCooldownUntil = Date.now() + this.refreshCooldownMs
        return false
      } catch {
        this.refreshCooldownUntil = Date.now() + this.refreshCooldownMs
        return false
      } finally {
        this.refreshPromise = null
      }
    })()
    return this.refreshPromise
  }

  /** 请求前检查：serviceToken 剩余不足 3 小时则主动续期；冷却期内不重复尝试 */
  async ensureFreshToken() {
    const t = this.token
    if (!t?.serviceToken || !t?.userId) throw new Error('尚未登录小米账号')
    if (this.isServiceTokenValid()) return
    const remaining = this.serviceTokenRemainingMs()
    if (remaining > 0) {
      await this.refreshServiceToken()
      return
    }
    // 已过期：尝试续期一次，失败则要求重新扫码；冷却期内不再重复尝试
    if (this.refreshCooldownUntil > Date.now()) throw new Error('登录态已过期，请重新扫码')
    const ok = await this.refreshServiceToken({ force: true })
    if (!ok) throw new Error('登录态已过期，请重新扫码')
  }

  logout() {
    this.qrSession = null
    this.store.clearXiaomiToken()
  }

  // ===== MiNA 指令 =====

  async minaRequest(method, url, body, retried = false) {
    if (!retried) await this.ensureFreshToken()
    const t = this.token
    if (!t?.serviceToken || !t?.userId) throw new Error('尚未登录小米账号')
    const headers = {
      'User-Agent': this.userAgent,
      Cookie: `userId=${t.userId}; serviceToken=${t.serviceToken}; channel=MI_APP_STORE`,
    }
    if (body !== undefined) headers['Content-Type'] = 'application/x-www-form-urlencoded'
    let res
    try {
      res = await request(url, { method, headers, body, timeoutMs: 15000 })
    } catch (err) {
      throw new TimeoutError('连接小米服务失败')
    }
    if (res.status === 401 && !retried) {
      if (this.refreshCooldownUntil <= Date.now() && await this.refreshServiceToken({ force: true })) {
        return this.minaRequest(method, url, body, true)
      }
      throw new Error('登录态已过期，请重新扫码')
    }
    if (res.status >= 400) throw new Error(`小米服务返回 HTTP ${res.status}`)
    return parseJson(res.text)
  }

  async getDeviceList() {
    const merged = new Map()
    for (const master of ['0', '1']) {
      const data = await this.minaRequest('GET', `${this.minaBaseUrl}/admin/v2/device_list?master=${master}`)
      for (const item of Array.isArray(data?.data) ? data.data : []) {
        const deviceID = String(item?.deviceID || item?.deviceId || '')
        if (!deviceID || merged.has(deviceID)) continue
        merged.set(deviceID, {
          id: deviceID,
          name: String(item?.name || item?.alias || item?.hardware || '未命名设备'),
          hardware: String(item?.hardware || ''),
          model: String(item?.model || ''),
          presence: String(item?.presence ?? ''),
        })
      }
    }
    return Array.from(merged.values())
  }

  _pruneQueues() {
    const now = Date.now()
    for (const [id, at] of this.lastRequestAt) {
      if (now - at > 5 * 60 * 1000) this.lastRequestAt.delete(id)
    }
    if (this.queues.size > 16) {
      for (const [id, rec] of this.queues) {
        if (now - rec.idleAt > 5 * 60 * 1000) this.queues.delete(id)
      }
    }
  }

  enqueue(deviceId, run) {
    this._pruneQueues()
    const key = String(deviceId || '')
    const prev = this.queues.get(key)?.tail || Promise.resolve()
    const next = prev.then(run, run)
    this.queues.set(key, { tail: next.catch(() => undefined), idleAt: Date.now() })
    return next
  }

  ubus(deviceId, method, message = {}) {
    return this.enqueue(deviceId, async () => {
      // 同一设备的云端指令串行执行，并保持最小间隔 + 随机抖动，降低触发风控的概率
      const last = this.lastRequestAt.get(deviceId) || 0
      const gap = this.commandGapMs + (this.commandJitterMs > 0 ? Math.random() * this.commandJitterMs : 0)
      const wait = last + gap - Date.now()
      if (wait > 0) await delay(wait)
      this.lastRequestAt.set(deviceId, Date.now())
      const body = encodeForm({
        deviceId,
        method,
        path: 'mediaplayer',
        message: JSON.stringify(message),
        requestId: generateRequestId(),
      })
      const res = await this.minaRequest('POST', `${this.minaBaseUrl}/remote/ubus`, body)
      if (!res || Number(res.code) !== 0) return { ok: false, error: '云端未受理' }
      const inner = res.data
      if (inner && typeof inner === 'object' && 'code' in inner && Number(inner.code) !== 0) {
        return { ok: false, error: `设备拒绝（code=${inner.code}）` }
      }
      return { ok: true, data: res }
    })
  }

  async playUrl(deviceId, url, hardware = '', options = {}) {
    const disabledModels = Array.isArray(options.disabledModels) ? options.disabledModels : []
    if (needUseMusicApi(hardware, disabledModels) && !options.forceUrlMode) {
      const musicApiResult = await this.playMusic(deviceId, url, options.audioId)
      if (musicApiResult.ok) return { ok: true, via: 'player_play_music' }
    }
    const res = await this.ubus(deviceId, 'player_play_url', {
      url,
      type: options.keepLight ? 1 : 2,
      media: 'app_ios',
    })
    return { ok: res.ok, via: 'player_play_url', error: res.error }
  }

  async playMusic(deviceId, url, audioId = '') {
    const finalAudioId = audioId && audioId !== DEFAULT_MUSIC_AUDIO_ID ? String(audioId) : DEFAULT_MUSIC_AUDIO_ID
    const music = {
      payload: {
        audio_type: 'MUSIC',
        audio_items: [
          {
            item_id: {
              audio_id: finalAudioId,
              cp: { album_id: '-1', episode_index: 0, id: MUSIC_CP_ID, name: 'xiaowei' },
            },
            stream: { url },
          },
        ],
        list_params: { listId: '-1', loadmore_offset: 0, origin: 'xiaowei', type: 'MUSIC' },
      },
      play_behavior: 'REPLACE_ALL',
    }
    return this.ubus(deviceId, 'player_play_music', {
      startaudioid: finalAudioId,
      music: JSON.stringify(music),
    })
  }

  async operation(deviceId, action) {
    return this.ubus(deviceId, 'player_play_operation', { action, media: 'app_ios' })
  }

  async setVolume(deviceId, volume) {
    const value = Math.max(0, Math.min(100, Math.round(Number(volume) || 0)))
    return this.ubus(deviceId, 'player_set_volume', { volume: value, media: 'app_ios' })
  }

  async getPlayerStatus(deviceId) {
    return this.ubus(deviceId, 'player_get_play_status', { media: 'app_ios' })
  }

  parseStatusInfo(raw) {
    let cur = raw?.data ?? raw
    for (let depth = 0; depth < 6; depth++) {
      if (typeof cur === 'string') {
        try {
          cur = JSON.parse(cur)
        } catch {
          return { status: -1, volume: -1, position: 0, duration: 0, title: '' }
        }
        continue
      }
      if (cur && typeof cur === 'object') {
        if ('status' in cur || 'play_song_detail' in cur) break
        const next = cur.info ?? cur.data
        if (next !== undefined && next !== null) {
          cur = next
          continue
        }
        break
      }
      break
    }
    const obj = cur && typeof cur === 'object' ? cur : {}
    const sd = obj.play_song_detail && typeof obj.play_song_detail === 'object' ? obj.play_song_detail : {}
    const status = Number(obj.status)
    return {
      status: Number.isFinite(status) ? status : -1,
      volume: typeof obj.volume === 'number' ? obj.volume : (typeof sd.volume === 'number' ? sd.volume : -1),
      position: Number(obj.position) || Number(sd.position) || 0,
      duration: Number(obj.duration) || Number(sd.duration) || 0,
      title: String(obj.title || sd.title || obj.audioName || ''),
    }
  }

  async pauseVerified(deviceId, hardware = '', options = {}) {
    const disabledModels = Array.isArray(options.disabledModels) ? options.disabledModels : []
    if (needUseMusicApi(hardware, disabledModels)) {
      const stopped = await this.operation(deviceId, 'stop')
      if (!stopped.ok) return { state: 'failed', error: stopped.error }
      for (let i = 0; i < 2; i++) {
        await delay(500)
        const info = this.parseStatusInfo(await this.getPlayerStatus(deviceId))
        if (info.status === -1) continue
        if (info.status !== PLAY_STATUS_PLAYING && info.position > 0) return { state: 'paused' }
        break
      }
      return { state: 'stopped' }
    }
    const paused = await this.operation(deviceId, 'pause')
    if (!paused.ok) return { state: 'failed', error: paused.error }
    for (let i = 0; i < 2; i++) {
      await delay(700)
      const info = this.parseStatusInfo(await this.getPlayerStatus(deviceId))
      if (info.status !== PLAY_STATUS_PLAYING) {
        return { state: 'paused', position: info.position, duration: info.duration }
      }
    }
    const stopped = await this.operation(deviceId, 'stop')
    return stopped.ok ? { state: 'stopped' } : { state: 'paused' }
  }
}
