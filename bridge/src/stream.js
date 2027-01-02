import crypto from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import { spawn } from 'node:child_process'
import {
  STREAM_TOKEN_TTL_MS,
  MAX_STREAM_ITEMS,
  MAX_CONCURRENT_STREAMS,
  UPSTREAM_IDLE_TIMEOUT_MS,
  UPSTREAM_TOTAL_TIMEOUT_MS,
} from './constants.js'
import { atomicWriteJson, atomicWriteJsonAsync, readJsonFile } from './store.js'
import { hostAllowed, normalizeAllowedHosts, parseHttpUrl, pinnedLookup } from './guard.js'
import { networkErrorMessage, isTlsCertificateError } from './http.js'

const ALLOWED_UPSTREAM_HEADERS = ['Authorization', 'Referer', 'User-Agent']
const FLUSH_INTERVAL_MS = 30_000
// 按需切片（ffmpeg）：仅当投送位置不在开头或音频是单文件多章的一部分时才启用
const FFMPEG_PROBE_TIMEOUT_MS = 5000
const FFMPEG_FIRST_BYTE_TIMEOUT_MS = 25_000
const FFMPEG_RW_TIMEOUT_US = 20_000_000
// auto（默认）：源是 FLAC/MP3 先流拷贝，失败再无损转 FLAC、最后转 320k MP3；flac/mp3 可强制指定
const SLICE_AUDIO_MODES = ['auto', 'copy', 'flac', 'mp3']

function sliceAudioMode() {
  const value = String(process.env.ZMUSIC_SLICE_AUDIO || 'auto').trim().toLowerCase()
  return SLICE_AUDIO_MODES.includes(value) ? value : 'auto'
}

/** 按源内容类型决定切片策略顺序（策略名同时决定输出容器与 Content-Type） */
export function sliceStrategies(contentType, url, mode = sliceAudioMode()) {
  const ct = String(contentType || '').toLowerCase()
  let ext = ''
  try {
    ext = new URL(String(url)).pathname.toLowerCase()
  } catch {
    // 地址无法解析时只看内容类型
  }
  const isFlac = ct.includes('flac') || /\.flac$/.test(ext) || /\.fla$/.test(ext)
  const isMp3 = /mpeg|mp3/.test(ct) || /\.mp3$/.test(ext)
  const copyFirst = isFlac ? 'copy-flac' : isMp3 ? 'copy-mp3' : null
  if (mode === 'copy') return copyFirst ? [copyFirst] : []
  if (mode === 'flac') return ['flac']
  if (mode === 'mp3') return ['mp3']
  if (copyFirst) return [copyFirst, 'flac', 'mp3']
  return ['flac', 'mp3']
}

/** 切片策略 → 输出 Content-Type */
export function sliceContentType(strategy) {
  return String(strategy).includes('mp3') ? 'audio/mpeg' : 'audio/flac'
}

/** 构造 ffmpeg 参数：URL 输入 + 输入侧 -ss 定位（HTTP Range）+ 输出到 stdout */
export function buildSliceArgs({ headers = {}, start = 0, end = 0, strategy = 'flac', url = '', insecureTLS = false }) {
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin']
  if (insecureTLS) args.push('-tls_verify', '0')
  args.push('-protocol_whitelist', 'http,https,tcp,tls')
  args.push('-rw_timeout', String(FFMPEG_RW_TIMEOUT_US))
  args.push('-user_agent', headers.UserAgent || 'Mozilla/5.0')
  const extra = []
  if (headers.Authorization) extra.push(`Authorization: ${headers.Authorization}`)
  if (headers.Referer) extra.push(`Referer: ${headers.Referer}`)
  if (extra.length) args.push('-headers', `${extra.join('\r\n')}\r\n`)
  const from = Math.max(0, Number(start) || 0)
  const to = Math.max(from + 0.05, Number(end) || 0)
  args.push('-ss', from.toFixed(3))
  args.push('-i', String(url))
  args.push('-t', (to - from).toFixed(3))
  args.push('-vn', '-sn', '-dn')
  if (strategy === 'copy-flac') args.push('-c:a', 'copy', '-f', 'flac')
  else if (strategy === 'copy-mp3') args.push('-c:a', 'copy', '-f', 'mp3')
  else if (strategy === 'flac') args.push('-c:a', 'flac', '-compression_level', '0', '-f', 'flac')
  else args.push('-c:a', 'libmp3lame', '-b:a', '320k', '-ar', '44100', '-ac', '2', '-f', 'mp3')
  args.push('pipe:1')
  return args
}

function jsonError(res, status, message) {
  if (res.headersSent) {
    res.destroy()
    return
  }
  const body = JSON.stringify({ error: message })
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

export class StreamRegistry {
  /**
   * @param store Store
   * @param options { ttlMs?, flushIntervalMs? }
   */
  constructor(store, options = {}) {
    this.store = store
    this.secret = store.state.secret
    this.ttlMs = Math.max(1000, Number(options.ttlMs) || STREAM_TOKEN_TTL_MS)
    this.file = store.streamsFile
    this.items = new Map()
    this.dirty = false
    this._flushing = false
    this._pendingFlush = false
    this.activeStreams = 0
    this.onDone = null
    this.closed = false
    this.ffmpegPath = String(options.ffmpegPath || process.env.FFMPEG_PATH || 'ffmpeg')
    this._spawn = typeof options.spawn === 'function' ? options.spawn : spawn
    this.sliceFirstByteTimeoutMs = Math.max(50, Number(options.sliceFirstByteTimeoutMs) || FFMPEG_FIRST_BYTE_TIMEOUT_MS)
    this._sliceProbe = null
    this._sliceAvailable = false
    this._agentHttp = new http.Agent({ keepAlive: true, maxSockets: MAX_CONCURRENT_STREAMS })
    this._agentHttps = new https.Agent({ keepAlive: true, maxSockets: MAX_CONCURRENT_STREAMS })
    this._load()
    const interval = Number(options.flushIntervalMs) || FLUSH_INTERVAL_MS
    this.timer = setInterval(() => {
      this.cleanup()
      if (this.dirty) this.flush()
    }, interval)
    this.timer.unref?.()
  }

  _load() {
    const saved = readJsonFile(this.file, {})
    const now = Date.now()
    for (const raw of Array.isArray(saved.items) ? saved.items : []) {
      const item = this._sanitizeStored(raw)
      if (item && item.expiresAt > now) this.items.set(item.id, item)
    }
  }

  _sanitizeStored(raw) {
    if (!raw || typeof raw !== 'object' || !raw.id || !raw.url) return null
    const id = String(raw.id)
    if (!/^[A-Za-z0-9_-]{8,32}$/.test(id)) return null
    if (!parseHttpUrl(raw.url)) return null
    const headers = {}
    for (const [k, v] of Object.entries(raw.headers && typeof raw.headers === 'object' ? raw.headers : {})) {
      if (ALLOWED_UPSTREAM_HEADERS.includes(k) && typeof v === 'string' && v.length < 1024) headers[k] = v
    }
    let slice = null
    if (raw.slice && typeof raw.slice === 'object' && Number(raw.slice.duration) > 0) {
      slice = {
        start: Math.max(0, Number(raw.slice.start) || 0),
        end: raw.slice.end === null || raw.slice.end === undefined ? null : Math.max(0, Number(raw.slice.end) || 0),
        duration: Number(raw.slice.duration),
      }
    }
    return {
      id,
      url: String(raw.url),
      headers,
      allowedHosts: normalizeAllowedHosts(raw.allowedHosts),
      slice,
      insecureTLS: Boolean(raw.insecureTLS),
      size: Number(raw.size) > 0 ? Number(raw.size) : 0,
      expiresAt: Number(raw.expiresAt) || 0,
      createdAt: Number(raw.createdAt) || Date.now(),
      lastUsedAt: Number(raw.lastUsedAt) || Date.now(),
    }
  }

  setOnDone(fn) {
    this.onDone = typeof fn === 'function' ? fn : null
  }

  cleanup() {
    const now = Date.now()
    let removed = false
    for (const [id, item] of this.items) {
      if (item.expiresAt <= now) {
        this.items.delete(id)
        removed = true
      }
    }
    if (removed) this.dirty = true
  }

  flush() {
    if (!this.dirty) return
    this.dirty = false
    if (this._flushing) {
      this._pendingFlush = true
      return
    }
    this._flushing = true
    atomicWriteJsonAsync(this.file, { items: Array.from(this.items.values()) })
      .catch(() => { this.dirty = true })
      .finally(() => {
        this._flushing = false
        if (this._pendingFlush || this.dirty) {
          this._pendingFlush = false
          this.flush()
        }
      })
  }

  close() {
    this.closed = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.dirty || this._flushing) {
      try {
        atomicWriteJson(this.file, { items: Array.from(this.items.values()) })
        this.dirty = false
      } catch {
        // 关闭时写入失败不阻塞退出
      }
    }
    this._agentHttp.destroy()
    this._agentHttps.destroy()
  }

  sign(id) {
    return crypto.createHmac('sha256', this.secret).update(String(id)).digest('base64url')
  }

  /**
   * 生成新的流地址令牌（签名只含 id，有效期保存在本地并滑动续期）
   * @returns {{ token: string, id: string, item: object }}
   */
  _trimItems() {
    if (this.items.size <= MAX_STREAM_ITEMS) return
    const oldest = Array.from(this.items.entries())
      .sort((a, b) => (a[1].lastUsedAt || 0) - (b[1].lastUsedAt || 0))
    const remove = this.items.size - MAX_STREAM_ITEMS
    for (let i = 0; i < remove; i += 1) this.items.delete(oldest[i][0])
    this.dirty = true
  }

  createEntry(url, headers = {}, options = {}) {
    if (!parseHttpUrl(url) || String(url).length > 4096) throw new Error('音频地址无效')
    this._trimItems()
    const id = crypto.randomBytes(12).toString('base64url')
    const now = Date.now()
    const cleanHeaders = {}
    for (const [k, v] of Object.entries(headers || {})) {
      if (ALLOWED_UPSTREAM_HEADERS.includes(k) && typeof v === 'string' && v.length < 1024) {
        cleanHeaders[k] = v
      }
    }
    let slice = null
    if (options.slice && Number(options.slice.duration) > 0) {
      slice = {
        start: Math.max(0, Number(options.slice.start) || 0),
        end: options.slice.end === null || options.slice.end === undefined ? null : Math.max(0, Number(options.slice.end) || 0),
        duration: Number(options.slice.duration),
      }
    }
    const ttl = options.ttlMs === undefined ? this.ttlMs : Math.min(this.ttlMs, Math.max(1000, Number(options.ttlMs) || this.ttlMs))
    const item = {
      id,
      url: String(url),
      headers: cleanHeaders,
      allowedHosts: normalizeAllowedHosts(options.allowedHosts),
      slice,
      insecureTLS: Boolean(options.insecureTLS),
      size: 0,
      expiresAt: now + ttl,
      createdAt: now,
      lastUsedAt: now,
    }
    this.items.set(id, item)
    this.dirty = true
    this.flush()
    return { token: `${id}.${this.sign(id)}`, id, item }
  }

  /** 云端投播失败时主动回收未使用的流令牌，避免长故障累积 */
  remove(id) {
    if (this.items.delete(String(id || ''))) this.dirty = true
  }

  /** 兼容旧调用：返回 token 字符串 */
  create(url, headers = {}, options = {}) {
    const opts = typeof options === 'number' ? { ttlMs: options } : options
    return this.createEntry(url, headers, opts).token
  }

  verify(token) {
    const parts = String(token || '').split('.')
    if (parts.length !== 2) return null
    const [id, sig] = parts
    const expected = this.sign(id)
    const a = Buffer.from(sig)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
    const item = this.items.get(id)
    if (!item) return null
    const now = Date.now()
    if (item.expiresAt <= now) {
      this.items.delete(id)
      this.dirty = true
      return null
    }
    // 滑动续期：只要仍在拉流就把有效期推到 TTL 之后；变化超过 10 分钟才落盘，避免频繁写盘
    const renewed = now + this.ttlMs
    const persistThreshold = Math.min(10 * 60 * 1000, Math.max(100, this.ttlMs / 4))
    if (renewed - item.expiresAt > persistThreshold) this.dirty = true
    item.expiresAt = renewed
    item.lastUsedAt = now
    return item
  }

  _insecureFor(entry, url) {
    if (entry.insecureTLS) return true
    try {
      const host = (url instanceof URL ? url : new URL(url)).hostname.toLowerCase()
      return this.store.insecureHosts().includes(host)
    } catch {
      return false
    }
  }

  _validateTarget(entry, url) {
    if (!parseHttpUrl(url)) {
      const err = new Error('音频地址无效')
      err.code = 'BAD_URL'
      throw err
    }
    if (!hostAllowed(url, entry.allowedHosts)) {
      const err = new Error('音频地址不在媒体库主机白名单中')
      err.code = 'HOST_NOT_ALLOWED'
      throw err
    }
  }

  /** 打开上游连接并手动跟随重定向（每一跳校验白名单、固定解析 IP、跨主机去掉鉴权头） */
  async _openUpstream(entry, target, { method = 'GET', headers = {}, hops = 0 } = {}) {
    let parsed
    try {
      parsed = new URL(target)
      this._validateTarget(entry, parsed)
    } catch (err) {
      throw err
    }
    const lookup = await pinnedLookup(parsed, entry.allowedHosts)
    return new Promise((resolve, reject) => {
      const isHttps = parsed.protocol === 'https:'
      const transport = isHttps ? https : http
      const req = transport.request(
        parsed,
        {
          method,
          headers: { 'User-Agent': 'Mozilla/5.0', ...headers },
          timeout: UPSTREAM_IDLE_TIMEOUT_MS,
          lookup,
          agent: isHttps ? this._agentHttps : this._agentHttp,
          ...(this._insecureFor(entry, parsed) ? { rejectUnauthorized: false } : {}),
        },
        (res) => {
          const totalTimer = setTimeout(() => {
            req.destroy(Object.assign(new Error('回源总时长超限'), { code: 'ETIMEDOUT' }))
          }, UPSTREAM_TOTAL_TIMEOUT_MS)
          totalTimer.unref?.()
          res.on('close', () => clearTimeout(totalTimer))
          req.on('close', () => clearTimeout(totalTimer))
          const status = res.statusCode || 0
          const location = res.headers.location
          if ([301, 302, 303, 307, 308].includes(status) && location) {
            res.resume()
            if (hops >= 4) {
              const err = new Error('音频源重定向次数过多')
              err.upstreamStatus = status
              reject(err)
              return
            }
            let next
            try {
              next = new URL(location, parsed).toString()
            } catch {
              reject(new Error('音频源重定向地址无效'))
              return
            }
            const clean = { ...headers }
            delete clean.Authorization
            delete clean.Cookie
            this._openUpstream(entry, next, { method, headers: clean, hops: hops + 1 }).then(resolve, reject)
            return
          }
          resolve({ req, res, url: parsed })
        }
      )
      req.on('timeout', () => req.destroy(Object.assign(new Error('回源超时'), { code: 'ETIMEDOUT' })))
      req.on('error', reject)
      req.end()
    })
  }

  _notifyDone(entry) {
    if (this.onDone) {
      try {
        this.onDone(entry.id)
      } catch {
        // 回调异常不影响流传输
      }
    }
  }

  /**
   * 是否具备按需切片能力（本机有可用的 ffmpeg）。
   * 结果缓存：没有 ffmpeg 时中途投放会退化为从头播放，而不是产出坏流。
   */
  canSlice() {
    if (!this._sliceProbe) {
      this._sliceProbe = new Promise((resolve) => {
        let done = false
        const finish = (ok) => {
          if (done) return
          done = true
          this._sliceAvailable = ok
          resolve(ok)
        }
        let proc
        try {
          proc = this._spawn(this.ffmpegPath, ['-version'], { stdio: 'ignore', windowsHide: true })
        } catch {
          finish(false)
          return
        }
        if (!proc) {
          finish(false)
          return
        }
        const timer = setTimeout(() => {
          try {
            proc.kill('SIGKILL')
          } catch {
            // 已退出
          }
          finish(false)
        }, FFMPEG_PROBE_TIMEOUT_MS)
        timer.unref?.()
        proc.on('error', () => {
          clearTimeout(timer)
          finish(false)
        })
        proc.on('exit', (code) => {
          clearTimeout(timer)
          finish(code === 0)
        })
      })
    }
    return this._sliceProbe
  }

  _log(req, entry, status, extra = '') {
    let host = ''
    try {
      host = new URL(entry.url).host
    } catch {
      // 忽略
    }
    const remote = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '')
    console.log(`[stream] from=${remote} up=${host} method=${req.method} status=${status} range=${req.headers.range || '-'}${extra ? ` ${extra}` : ''}`)
  }

  async proxy(req, res, token) {
    const entry = this.verify(token)
    if (!entry) {
      jsonError(res, 403, '音频地址无效或已过期')
      return
    }
    if (this.activeStreams >= MAX_CONCURRENT_STREAMS) {
      jsonError(res, 503, '桥接并发流已达上限，请稍后重试')
      return
    }
    this.activeStreams += 1
    res.on('close', () => { this.activeStreams = Math.max(0, this.activeStreams - 1) })
    const method = req.method === 'HEAD' ? 'HEAD' : 'GET'
    try {
      if (entry.slice) {
        // 需要切片：有 ffmpeg 时按需实时截取；没有 ffmpeg 或全部策略失败则退回原码从头播放
        const sliced = (await this.canSlice()) ? await this._proxyFfmpeg(req, res, entry, method) : false
        if (sliced) return
        console.log(`[stream] up=${(() => { try { return new URL(entry.url).host } catch { return '-' } })()} slice=fallback-full`)
        await this._proxyFull(req, res, entry, method, { 'x-zmusic-slice': 'none' })
      } else {
        await this._proxyFull(req, res, entry, method)
      }
    } catch (err) {
      const code = err?.code || ''
      const message = code === 'HOST_NOT_ALLOWED'
        ? '音频地址不在媒体库主机白名单中'
        : code === 'UPSTREAM_HTTP'
          ? err.message
        : isTlsCertificateError(err)
          ? `音频源 HTTPS 证书校验失败（${code}）`
          : `音频回源失败：${networkErrorMessage(err)}`
      console.log(`[stream] up=${(() => { try { return new URL(entry.url).host } catch { return '-' } })()} method=${req.method} error=${code || err?.message || '未知错误'}`)
      jsonError(res, code === 'HOST_NOT_ALLOWED' ? 403 : 502, message)
    }
  }

  async _proxyFull(req, res, entry, method, extraHeaders = {}) {
    const headers = { ...entry.headers }
    if (req.headers.range) headers.Range = String(req.headers.range)
    const { req: upReq, res: upRes } = await this._openUpstream(entry, entry.url, { method, headers })
    const status = upRes.statusCode || 502
    this._log(req, entry, status)
    if (status >= 400) {
      upRes.resume()
      const detail = status === 401 || status === 403
        ? `音频源鉴权失败（HTTP ${status}），请检查媒体库账号或令牌`
        : status === 404
          ? '音频源返回 404，音频不存在'
          : `音频源返回 HTTP ${status}`
      jsonError(res, 502, detail)
      upReq.destroy()
      return
    }
    const out = {}
    for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
      if (upRes.headers[key] !== undefined) out[key] = upRes.headers[key]
    }
    out['cache-control'] = 'no-store'
    for (const [key, value] of Object.entries(extraHeaders)) out[key.toLowerCase()] = value
    res.writeHead(status, out)
    if (method === 'HEAD') {
      upRes.resume()
      upReq.destroy()
      res.end()
      return
    }
    // 判断本次响应是否覆盖整个文件（用于「流已读完」兜底信号）
    let coversFull = false
    let expected = Number(upRes.headers['content-length']) || 0
    const cr = String(upRes.headers['content-range'] || '')
    const crMatch = cr.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i)
    if (crMatch) {
      const start = Number(crMatch[1])
      const end = Number(crMatch[2])
      const total = Number(crMatch[3])
      if (start === 0 && Number.isFinite(total) && total > 0 && end === total - 1) coversFull = true
    } else if (status === 200 && expected > 0) {
      coversFull = true
    }
    let sent = 0
    let completed = false
    upRes.on('data', (chunk) => {
      if (completed) return
      sent += chunk.length
      if (!res.write(chunk)) upRes.pause()
    })
    res.on('drain', () => {
      if (!completed) upRes.resume()
    })
    upRes.on('end', () => {
      if (completed) return
      completed = true
      res.end()
      if (coversFull && (expected === 0 || sent >= expected)) this._notifyDone(entry)
    })
    upRes.on('error', () => {
      if (!completed) {
        completed = true
        res.destroy()
      }
    })
    upReq.on('error', () => {
      if (!completed) {
        completed = true
        res.destroy()
      }
    })
    res.on('close', () => {
      if (!completed) {
        completed = true
        upRes.destroy()
        upReq.destroy()
      }
    })
  }

  /** 轻量探测上游：取内容类型用于挑选切片策略，不读取响应体 */
  async _probeUpstream(entry) {
    try {
      const { req: upReq, res: upRes } = await this._openUpstream(entry, entry.url, {
        method: 'GET',
        headers: { ...entry.headers, Range: 'bytes=0-0' },
      })
      upReq.on('error', () => {})
      upRes.on('error', () => {})
      const status = upRes.statusCode || 0
      const contentType = String(upRes.headers['content-type'] || '').toLowerCase()
      upRes.destroy()
      upReq.destroy()
      return { status, contentType }
    } catch {
      return { status: 0, contentType: '' }
    }
  }

  /**
   * 启动一个 ffmpeg 切片进程，等待首字节（或首字节前失败）
   * @returns {{ proc: import('node:child_process').ChildProcess, first: Promise<{ok:boolean, error?:string}>, firstChunk: Buffer|null, stderr: () => string }}
   */
  _startSlice(args, label) {
    let proc
    try {
      proc = this._spawn(this.ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (err) {
      return { proc: null, first: Promise.resolve({ ok: false, error: err?.message || 'ffmpeg 启动失败' }), firstChunk: null, stderr: () => '' }
    }
    if (!proc || !proc.stdout) {
      return { proc: null, first: Promise.resolve({ ok: false, error: 'ffmpeg 启动失败' }), firstChunk: null, stderr: () => '' }
    }
    const state = { proc, firstChunk: null, stderr: () => stderr }
    let stderr = ''
    let exitInfo = null
    proc.stderr?.on('data', (chunk) => {
      if (stderr.length < 2000) stderr += String(chunk)
    })
    proc.stderr?.on('error', () => {})
    proc.stdout.on('error', () => {})
    proc.on('error', (err) => {
      if (!exitInfo) exitInfo = { code: null, error: err?.message || 'ffmpeg 启动失败' }
    })
    proc.on('exit', (code, signal) => {
      if (!exitInfo) exitInfo = { code, signal }
    })
    proc.on('close', (code, signal) => {
      if (!exitInfo) exitInfo = { code, signal }
    })
    state.exitInfo = () => exitInfo
    state.first = new Promise((resolve) => {
      let done = false
      const timer = setTimeout(() => finish(false, 'ffmpeg 首字节超时'), this.sliceFirstByteTimeoutMs)
      timer.unref?.()
      function finish(ok, error) {
        if (done) return
        done = true
        clearTimeout(timer)
        proc.stdout.off('data', onData)
        if (ok) {
          proc.stdout.pause()
          resolve({ ok: true })
          return
        }
        const detail = stderr.trim().slice(0, 240)
        const code = exitInfo?.code
        const reason = error
          || (detail ? `ffmpeg ${label} 失败：${detail}` : '')
          || (code !== undefined && code !== null ? `ffmpeg ${label} 退出(${code})` : `ffmpeg ${label} 失败`)
        try {
          proc.kill('SIGKILL')
        } catch {
          // 已退出
        }
        resolve({ ok: false, error: reason })
      }
      function onData(chunk) {
        if (done) return
        state.firstChunk = chunk
        finish(true)
      }
      proc.stdout.on('data', onData)
      proc.stdout.once('end', () => finish(false, 'ffmpeg 无输出'))
      proc.once('error', (err) => finish(false, err?.message || 'ffmpeg 启动失败'))
      proc.once('exit', (code) => finish(false, code === 0 ? 'ffmpeg 无输出' : `ffmpeg ${label} 退出(${code})`))
    })
    return state
  }

  /**
   * ffmpeg 按需切片：依次尝试策略（流拷贝 → 无损 FLAC 重编 → 320k MP3），
   * 首个能在超时内产出字节的策略生效。全部失败返回 false，由调用方退回原码从头播放。
   */
  async _proxyFfmpeg(req, res, entry, method) {
    const slice = entry.slice
    const duration = Number(slice.duration) || 0
    const start = Math.max(0, Math.min(Number(slice.start) || 0, duration))
    let end = slice.end === null || slice.end === undefined ? duration : Number(slice.end)
    end = Math.max(start + 0.05, Math.min(end, duration))

    const probe = await this._probeUpstream(entry)
    // 上游本身不可用（鉴权 / 不存在 / 故障）直接交给原码代理返回明确错误
    if (probe.status !== 200 && probe.status !== 206) return false
    const strategies = sliceStrategies(probe.contentType, entry.url)
    if (!strategies.length) return false

    if (method === 'HEAD') {
      res.writeHead(200, {
        'Content-Type': sliceContentType(strategies[0]),
        'Cache-Control': 'no-store',
        'X-Zmusic-Slice': strategies[0],
      })
      res.end()
      return true
    }

    const insecureTLS = this._insecureFor(entry, entry.url)
    let lastError = ''
    for (const strategy of strategies) {
      const args = buildSliceArgs({
        headers: entry.headers,
        start,
        end,
        strategy,
        url: entry.url,
        insecureTLS,
      })
      const child = this._startSlice(args, strategy)
      if (!child.proc) {
        lastError = 'ffmpeg 启动失败'
        break
      }
      const first = await child.first
      if (!first.ok) {
        lastError = first.error || 'ffmpeg 失败'
        console.log(`[stream] slice=${strategy} failed: ${lastError}`)
        continue
      }
      // 判定成功：写出响应头并流式转发
      res.writeHead(200, {
        'Content-Type': sliceContentType(strategy),
        'Cache-Control': 'no-store',
        'X-Zmusic-Slice': strategy,
      })
      this._log(req, entry, 200, `slice=${strategy} ${start.toFixed(2)}-${end.toFixed(2)}/${duration.toFixed(2)}`)
      this._pipeSlice(req, res, entry, child)
      return true
    }
    if (lastError) console.log(`[stream] slice none: ${lastError}`)
    return false
  }

  _pipeSlice(req, res, entry, child) {
    const proc = child.proc
    const stdout = proc.stdout
    let completed = false
    let stdoutEnded = false
    let exitCode
    const kill = () => {
      try {
        proc.kill('SIGKILL')
      } catch {
        // 已退出
      }
    }
    const finish = () => {
      if (completed || !stdoutEnded || exitCode === undefined) return
      completed = true
      if (exitCode === 0) {
        if (!res.writableEnded) res.end(() => this._notifyDone(entry))
        else this._notifyDone(entry)
      } else {
        const detail = child.stderr().trim().slice(0, 240)
        console.log(`[stream] slice pipe aborted exit=${exitCode}${detail ? ` ${detail}` : ''}`)
        res.destroy()
      }
    }
    const write = (chunk) => {
      if (completed || !chunk || !chunk.length) return true
      if (res.write(chunk)) return true
      stdout.pause()
      return false
    }
    const pipeHead = () => {
      stdout.on('data', write)
      res.on('drain', () => {
        if (!completed) stdout.resume()
      })
      if (child.firstChunk) {
        // 首块能写进响应才继续拉取；写不进时等 drain 再恢复
        if (write(child.firstChunk)) stdout.resume()
      } else {
        stdout.resume()
      }
    }
    pipeHead()
    stdout.on('end', () => {
      stdoutEnded = true
      const info = child.exitInfo()
      if (info && info.code !== undefined) exitCode = info.code
      finish()
    })
    stdout.on('error', () => {
      if (!completed) {
        completed = true
        kill()
        res.destroy()
      }
    })
    proc.on('close', (code) => {
      if (exitCode === undefined) exitCode = code
      finish()
    })
    proc.on('error', () => {
      if (!completed) {
        completed = true
        res.destroy()
      }
    })
    res.on('close', () => {
      if (!completed) {
        completed = true
        kill()
      }
    })
  }
}
