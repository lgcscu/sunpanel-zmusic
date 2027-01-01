import crypto from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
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
      if (entry.slice) await this._proxySliced(req, res, entry, method)
      else await this._proxyFull(req, res, entry, method)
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

  async _proxyFull(req, res, entry, method) {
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

  async _ensureSize(entry) {
    if (entry.size > 0) return entry.size
    const headers = { ...entry.headers, Range: 'bytes=0-0' }
    const { req: upReq, res: upRes } = await this._openUpstream(entry, entry.url, { method: 'GET', headers })
    const status = upRes.statusCode || 0
    const contentRange = String(upRes.headers['content-range'] || '')
    const contentLength = Number(upRes.headers['content-length']) || 0
    upRes.destroy()
    upReq.destroy()
    if (status >= 400) {
      const err = new Error(status === 401 || status === 403
        ? `音频源鉴权失败（HTTP ${status}）`
        : status === 404
          ? '音频源返回 404，音频不存在'
          : `音频源返回 HTTP ${status}`)
      err.code = 'UPSTREAM_HTTP'
      err.upstreamStatus = status
      throw err
    }
    let total = 0
    const match = contentRange.match(/\/(\d+)\s*$/)
    if (match) total = Number(match[1])
    if (!total && status === 200 && contentLength > 0) total = contentLength
    if (!(total > 0)) {
      const err = new Error('音频源不支持分段读取（无法获取文件大小）')
      err.upstreamStatus = status
      throw err
    }
    entry.size = total
    this.dirty = true
    return total
  }

  async _proxySliced(req, res, entry, method) {
    const size = await this._ensureSize(entry)
    const duration = Number(entry.slice.duration)
    const startSec = Math.max(0, Math.min(Number(entry.slice.start) || 0, duration))
    let endSec = entry.slice.end === null || entry.slice.end === undefined ? duration : Number(entry.slice.end)
    endSec = Math.max(startSec + 0.05, Math.min(endSec, duration))
    let fileStart = Math.floor((size * startSec) / duration)
    let fileEnd = Math.min(size, Math.ceil((size * endSec) / duration))
    if (fileEnd <= fileStart) {
      fileStart = Math.min(fileStart, size - 1)
      fileEnd = Math.min(size, fileStart + 1)
    }
    const servedLen = fileEnd - fileStart
    if (!(servedLen > 0)) {
      jsonError(res, 502, '音频切片范围无效')
      return
    }

    const rangeHeader = String(req.headers.range || '').trim()
    let a = 0
    let b = servedLen - 1
    let hasRange = false
    const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader)
    if (m) {
      hasRange = true
      if (m[1] === '' && m[2] !== '') {
        const suffix = Number(m[2])
        a = Math.max(0, servedLen - suffix)
        b = servedLen - 1
      } else if (m[1] !== '') {
        a = Number(m[1])
        b = m[2] === '' ? servedLen - 1 : Math.min(Number(m[2]), servedLen - 1)
      }
      if (!Number.isFinite(a) || !Number.isFinite(b) || a > b || a >= servedLen) {
        res.writeHead(416, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Range': `bytes */${servedLen}`,
          'Cache-Control': 'no-store',
        })
        res.end(JSON.stringify({ error: '请求范围超出音频长度' }))
        return
      }
    }

    const headers = { ...entry.headers, Range: `bytes=${fileStart + a}-${fileStart + b}` }
    const { req: upReq, res: upRes } = await this._openUpstream(entry, entry.url, { method: 'GET', headers })
    const status = upRes.statusCode || 0
    const contentType = String(upRes.headers['content-type'] || 'audio/mpeg')
    this._log(req, entry, status, `slice=${startSec.toFixed(1)}-${endSec.toFixed(1)}/${duration.toFixed(1)} bytes=${a}-${b}/${servedLen}`)
    if (status !== 200 && status !== 206) {
      upRes.resume()
      upReq.destroy()
      const detail = status === 401 || status === 403
        ? `音频源鉴权失败（HTTP ${status}）`
        : status === 404
          ? '音频源返回 404，音频不存在'
          : `音频源返回 HTTP ${status}`
      jsonError(res, 502, detail)
      return
    }

    const out = {
      'Content-Type': contentType,
      'Content-Length': String(b - a + 1),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    }
    if (hasRange) {
      out['Content-Range'] = `bytes ${a}-${b}/${servedLen}`
      res.writeHead(206, out)
    } else {
      res.writeHead(200, out)
    }
    if (method === 'HEAD') {
      upRes.destroy()
      upReq.destroy()
      res.end()
      return
    }

    // 上游忽略 Range 返回 200 时，从完整文件流里丢弃前面的字节
    let skip = status === 200 ? fileStart + a : 0
    let remaining = b - a + 1
    let completed = false
    const coversToEnd = b === servedLen - 1
    const finish = (notify) => {
      if (completed) return
      completed = true
      upRes.destroy()
      upReq.destroy()
      if (!res.writableEnded) res.end()
      if (notify && coversToEnd) this._notifyDone(entry)
    }
    upRes.on('data', (chunk) => {
      if (completed) return
      let buf = chunk
      if (skip > 0) {
        if (buf.length <= skip) {
          skip -= buf.length
          return
        }
        buf = buf.subarray(skip)
        skip = 0
      }
      if (remaining <= 0) return
      if (buf.length > remaining) buf = buf.subarray(0, remaining)
      remaining -= buf.length
      if (remaining <= 0) {
        // res.end 的回调在尾包真正 flush 后才触发，避免高码率/弱网下尾字节被截断
        if (completed) return
        completed = true
        upRes.destroy()
        upReq.destroy()
        if (!res.writableEnded) {
          res.end(buf, () => { if (coversToEnd) this._notifyDone(entry) })
        } else if (coversToEnd) {
          this._notifyDone(entry)
        }
        return
      }
      if (!res.write(buf)) upRes.pause()
    })
    res.on('drain', () => {
      if (!completed) upRes.resume()
    })
    upRes.on('end', () => {
      if (completed) return
      // 上游提前结束：按实际收到的字节结束，让下游感知长度不完整
      completed = true
      upReq.destroy()
      res.destroy()
    })
    upRes.on('error', () => finish(false))
    upReq.on('error', () => finish(false))
    res.on('close', () => {
      if (!completed) {
        completed = true
        upRes.destroy()
        upReq.destroy()
      }
    })
  }
}
