import http from 'node:http'
import https from 'node:https'
import { createHash } from 'node:crypto'
import { DEFAULT_HTTP_TIMEOUT } from './constants.js'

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

export function absorbSetCookie(jar, setCookie = []) {
  for (const raw of setCookie) {
    const first = String(raw || '').split(';')[0]
    const pos = first.indexOf('=')
    if (pos <= 0) continue
    const name = first.slice(0, pos).trim()
    const value = first.slice(pos + 1).trim()
    if (value === '') delete jar.values[name]
    else jar.values[name] = value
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
  const allCookies = []
  for (let i = 0; i <= maxRedirects; i++) {
    const res = await request(cur, options)
    allCookies.push(...res.setCookie)
    const loc = res.location
    if (!loc || res.status < 300 || res.status >= 400) {
      return { ...res, setCookie: allCookies }
    }
    cur = new URL(loc, cur).toString()
  }
  throw new Error('重定向次数过多')
}

/** 轻量探测音频源是否可达且可播：拿到响应头即断开，不缓冲正文，避免拉整首文件 */
export function probeUrl(url, { headers = {}, maxRedirects = 5, timeoutMs = 8000, insecureTLS = false } = {}) {
  return new Promise((resolve) => {
    const attempt = (target, hdrs, hops) => {
      let parsed
      try {
        parsed = new URL(target)
      } catch {
        resolve({ ok: false, error: '音频地址不是合法 URL' })
        return
      }
      const transport = parsed.protocol === 'https:' ? https : http
      const req = transport.request(
        parsed,
        {
          method: 'GET',
          headers: { 'User-Agent': 'Mozilla/5.0', Range: 'bytes=0-1', ...hdrs },
          timeout: timeoutMs,
          ...(insecureTLS ? { rejectUnauthorized: false } : {}),
        },
        (res) => {
          const status = res.statusCode || 0
          const location = res.headers.location
          const contentType = String(res.headers['content-type'] || '')
          res.destroy()
          if (status >= 300 && status < 400 && location && hops < maxRedirects) {
            const clean = { ...hdrs }
            delete clean.Authorization
            attempt(new URL(location, target).toString(), clean, hops + 1)
            return
          }
          resolve({ ok: status >= 200 && status < 300, status, contentType, host: parsed.host })
        }
      )
      const fail = (err) => resolve({ ok: false, host: parsed.host, error: err?.code || err?.message || '网络错误' })
      req.on('timeout', () => req.destroy(new Error('连接超时')))
      req.on('error', fail)
      req.end()
    }
    attempt(url, { ...headers }, 0)
  })
}

/** 不缓冲整首音频，直接把上游响应流式转发给下游 */
export function streamRequest(url, { method = 'GET', headers = {}, sink, maxRedirects = 5, insecureTLS = false } = {}) {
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
        headers: { 'User-Agent': 'Mozilla/5.0', ...headers },
        timeout: 300_000,
        ...(insecureTLS ? { rejectUnauthorized: false } : {}),
      },
      (upstream) => {
        if (upstream.statusCode >= 300 && upstream.statusCode < 400 && upstream.headers.location && maxRedirects > 0) {
          upstream.resume()
          const next = new URL(upstream.headers.location, url).toString()
          const clean = { ...headers }
          delete clean.Authorization
          streamRequest(next, { method, headers: clean, sink, maxRedirects: maxRedirects - 1, insecureTLS }).then(resolve, reject)
          return
        }
        const out = {}
        for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
          if (upstream.headers[key] !== undefined) out[key] = upstream.headers[key]
        }
        out['cache-control'] = 'no-store'
        sink.writeHead(upstream.statusCode || 502, out)
        if (method === 'HEAD') {
          upstream.resume()
          upstream.on('end', () => {
            sink.end()
            resolve(upstream.statusCode || 502)
          })
          return
        }
        upstream.on('error', reject)
        upstream.pipe(sink)
        upstream.on('end', () => resolve(upstream.statusCode || 200))
      }
    )
    req.on('timeout', () => req.destroy(new Error('回源超时')))
    req.on('error', reject)
    req.end()
  })
}
