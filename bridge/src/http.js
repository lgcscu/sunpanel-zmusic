import http from 'node:http'
import https from 'node:https'
import { createHash } from 'node:crypto'
import { DEFAULT_HTTP_TIMEOUT } from './constants.js'
import { pinnedLookup } from './guard.js'

const XIAOMI_HOST_SUFFIXES = ['.xiaomi.com', '.mi.com']

export function isXiaomiAuthHost(url, allowedHosts = []) {
  const u = url instanceof URL ? url : (() => { try { return new URL(String(url)) } catch { return null } })()
  if (!u) return false
  const host = u.hostname.toLowerCase()
  if (Array.isArray(allowedHosts) && allowedHosts.length) return allowedHosts.includes(host)
  return host === 'xiaomi.com' || host === 'mi.com' || XIAOMI_HOST_SUFFIXES.some((s) => host.endsWith(s))
}

export function encodeForm(fields = {}) {
  return Object.entries(fields)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&')
}

export function appendQuery(url, fields = {}) {
  const qs = encodeForm(fields)
  if (!qs) return url
  return `${url}${url.includes('?') ? '&' : '?'}${qs}`
}

export function sha1Base64(text) {
  return createHash('sha1').update(String(text)).digest('base64')
}

export function parseJson(text = '') {
  let s = String(text || '').trim()
  const marker = '&&&START&&&'
  const idx = s.indexOf(marker)
  if (idx >= 0) s = s.slice(idx + marker.length).trim()
  try {
    return JSON.parse(s)
  } catch {
    const m = s.match(/^[^(]*\(\s*([\s\S]*?)\s*\)\s*;?\s*$/)
    if (m) {
      try {
        return JSON.parse(m[1])
      } catch {
        return null
      }
    }
    return null
  }
}

export class CookieJar {
  constructor(initial = {}) {
    this.values = { ...initial }
  }

  set(name, value) {
    if (name && value !== undefined && value !== '') this.values[name] = String(value)
  }

  get(name) {
    return this.values[name] || ''
  }

  absorb(setCookie = []) {
    for (const raw of setCookie) {
      const first = String(raw || '').split(';')[0]
      const pos = first.indexOf('=')
      if (pos <= 0) continue
      const name = first.slice(0, pos).trim()
      const value = first.slice(pos + 1).trim()
      if (value === '') {
        delete this.values[name]
      } else {
        this.values[name] = value
      }
    }
  }

  header() {
    return Object.entries(this.values).map(([k, v]) => `${k}=${v}`).join('; ')
  }
}

export function findSetCookieValue(setCookie = [], name) {
  for (const raw of setCookie) {
    const first = String(raw || '').split(';')[0]
    const pos = first.indexOf('=')
    if (pos <= 0) continue
    if (first.slice(0, pos).trim() === name) return first.slice(pos + 1).trim()
  }
  return ''
}

export function request(url, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeoutMs = DEFAULT_HTTP_TIMEOUT,
    binary = false,
    lookup = null,
  } = options
  return new Promise((resolve, reject) => {
    let parsed
    try {
      parsed = new URL(url)
    } catch (err) {
      reject(err)
      return
    }
    const transport = parsed.protocol === 'https:' ? https : http
    const req = transport.request(
      parsed,
      {
        method,
        headers: {
          'User-Agent': headers['User-Agent'] || 'Mozilla/5.0',
          ...headers,
        },
        timeout: timeoutMs,
        ...(lookup ? { lookup } : {}),
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const buffer = Buffer.concat(chunks)
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            setCookie: Array.isArray(res.headers['set-cookie']) ? res.headers['set-cookie'] : [],
            location: res.headers.location || '',
            buffer,
            text: binary ? '' : buffer.toString('utf8'),
          })
        })
      }
    )
    req.on('timeout', () => req.destroy(new Error('请求超时')))
    req.on('error', reject)
    if (body !== undefined && body !== null) req.write(body)
    req.end()
  })
}

export async function requestWithRedirects(url, options = {}, maxRedirects = 10) {
  let cur = url
  let headers = { ...(options.headers || {}) }
  let lastHost = ''
  const allCookies = []
  for (let i = 0; i <= maxRedirects; i++) {
    const parsed = new URL(cur)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('不允许的重定向协议')
    if (!isXiaomiAuthHost(parsed, options.allowedHosts)) throw new Error('重定向目标主机不在小米域名白名单内')
    if (lastHost && parsed.hostname.toLowerCase() !== lastHost) {
      headers = { ...headers }
      delete headers.Cookie
      delete headers.Authorization
    }
    lastHost = parsed.hostname.toLowerCase()
    const res = await request(cur, { ...options, headers })
    allCookies.push(...res.setCookie)
    const loc = res.location
    if (!loc || res.status < 300 || res.status >= 400) {
      return { ...res, setCookie: allCookies }
    }
    cur = new URL(loc, cur).toString()
  }
  throw new Error('重定向次数过多')
}

const TLS_ERROR_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_SSL_WRONG_VERSION_NUMBER',
  'EPROTO',
])

export function isTlsCertificateError(err) {
  return Boolean(err && TLS_ERROR_CODES.has(String(err.code || '')))
}

/**
 * 轻量探测音频源是否可达且可播：拿到响应头即断开，不缓冲正文。
 * validateHost: (url: URL) => boolean，用于限制重定向目标；insecureTLS 可为布尔或 (url) => boolean
 */
export function probeUrl(url, {
  headers = {},
  maxRedirects = 5,
  timeoutMs = 8000,
  insecureTLS = false,
  validateHost = null,
  allowedHosts = [],
} = {}) {
  return new Promise((resolve) => {
    const attempt = (target, hdrs, hops) => {
      let parsed
      try {
        parsed = new URL(target)
      } catch {
        resolve({ ok: false, error: '音频地址不是合法 URL' })
        return
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        resolve({ ok: false, error: '仅支持 http/https 音频地址' })
        return
      }
      if (validateHost && !validateHost(parsed)) {
        resolve({ ok: false, code: 'HOST_NOT_ALLOWED', error: '音频地址不在媒体库主机白名单中' })
        return
      }
      const insecure = typeof insecureTLS === 'function' ? Boolean(insecureTLS(parsed)) : Boolean(insecureTLS)
      const transport = parsed.protocol === 'https:' ? https : http
      pinnedLookup(parsed, allowedHosts).then((lookup) => {
        const req = transport.request(
          parsed,
          {
            method: 'GET',
            headers: { 'User-Agent': 'Mozilla/5.0', Range: 'bytes=0-1', ...hdrs },
            timeout: timeoutMs,
            lookup,
            ...(insecure ? { rejectUnauthorized: false } : {}),
          },
          (res) => {
            const status = res.statusCode || 0
            const location = res.headers.location
            const contentType = String(res.headers['content-type'] || '')
            res.destroy()
            if (status >= 300 && status < 400 && location) {
              if (hops >= maxRedirects) {
                resolve({ ok: false, status, host: parsed.host, error: '音频源重定向次数过多' })
                return
              }
              let next
              try {
                next = new URL(location, target)
              } catch {
                resolve({ ok: false, status, host: parsed.host, error: '音频源重定向地址无效' })
                return
              }
              const clean = { ...hdrs }
              delete clean.Authorization
              delete clean.Cookie
              attempt(next.toString(), clean, hops + 1)
              return
            }
            resolve({ ok: status >= 200 && status < 300, status, contentType, host: parsed.host })
          }
        )
        const fail = (err) => {
          if (isTlsCertificateError(err)) {
            resolve({
              ok: false,
              host: parsed.host,
              code: err.code,
              tlsError: true,
              error: `HTTPS 证书校验失败（${err.code}），如为自签名证书请在桥接管理页将该主机加入「允许自签名证书」`,
            })
            return
          }
          resolve({ ok: false, host: parsed.host, code: err?.code || '', error: err?.code || err?.message || '网络错误' })
        }
        req.on('timeout', () => req.destroy(new Error('连接超时')))
        req.on('error', fail)
        req.end()
      }, (err) => {
        resolve({ ok: false, host: parsed.host, code: err?.code || '', error: err?.code || err?.message || '网络错误' })
      })
    }
    attempt(url, { ...headers }, 0)
  })
}

export function networkErrorMessage(err) {
  const code = String(err?.code || '')
  if (code === 'ECONNREFUSED') return '连接被拒绝'
  if (code === 'ENOTFOUND') return '域名无法解析'
  if (code === 'ETIMEDOUT' || err?.message === '连接超时' || err?.message === '回源超时') return '连接超时'
  if (code === 'ECONNRESET') return '连接被重置'
  if (code === 'EHOSTUNREACH') return '主机不可达'
  return code || err?.message || '网络错误'
}
