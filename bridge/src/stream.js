import crypto from 'node:crypto'
import { streamRequest } from './http.js'
import { STREAM_TOKEN_TTL_MS } from './constants.js'

const ALLOWED_UPSTREAM_HEADERS = ['Authorization', 'Referer', 'User-Agent']

export class StreamRegistry {
  constructor(secret) {
    this.secret = secret
    this.items = new Map()
    this.timer = setInterval(() => this.cleanup(), 60_000)
    this.timer.unref?.()
  }

  cleanup() {
    const now = Date.now()
    for (const [id, item] of this.items) {
      if (item.expiresAt <= now) this.items.delete(id)
    }
  }

  sign(id, expiresAt) {
    return crypto.createHmac('sha256', this.secret).update(`${id}.${expiresAt}`).digest('base64url')
  }

  create(url, headers = {}, ttlMs = STREAM_TOKEN_TTL_MS) {
    const id = crypto.randomBytes(12).toString('base64url')
    const expiresAt = Date.now() + ttlMs
    const cleanHeaders = {}
    for (const [k, v] of Object.entries(headers || {})) {
      if (ALLOWED_UPSTREAM_HEADERS.includes(k) && typeof v === 'string' && v.length < 1024) {
        cleanHeaders[k] = v
      }
    }
    this.items.set(id, { url: String(url), headers: cleanHeaders, expiresAt })
    return `${id}.${expiresAt}.${this.sign(id, expiresAt)}`
  }

  verify(token) {
    const parts = String(token || '').split('.')
    if (parts.length !== 3) return null
    const [id, expStr, sig] = parts
    const expiresAt = Number(expStr)
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null
    const expected = this.sign(id, expiresAt)
    const a = Buffer.from(sig)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
    const item = this.items.get(id)
    if (!item || item.expiresAt <= Date.now()) return null
    return { id, ...item }
  }

  async proxy(req, res, token) {
    const entry = this.verify(token)
    if (!entry) {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: '音频地址无效或已过期' }))
      return
    }
    const headers = { ...entry.headers }
    if (req.headers.range) headers.Range = String(req.headers.range)
    let host = ''
    try {
      host = new URL(entry.url).host
    } catch {
      // 忽略
    }
    const remote = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '')
    try {
      const status = await streamRequest(entry.url, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers,
        sink: res,
        // 媒体源多为自建/内网 HTTPS（自签名证书），桥接回源时不做证书链校验
        insecureTLS: true,
      })
      console.log(`[stream] from=${remote} up=${host} method=${req.method} status=${status} range=${req.headers.range || '-'}`)
    } catch (err) {
      console.log(`[stream] from=${remote} up=${host} method=${req.method} error=${err?.code || err?.message || '未知错误'}`)
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: '音频回源失败' }))
      } else {
        res.destroy()
      }
    }
  }
}
