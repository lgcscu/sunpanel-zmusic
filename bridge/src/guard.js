// 回源目标主机校验：会话登记的媒体库主机白名单 + 云元数据地址兜底拦截

const METADATA_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  '100.100.100.200',
  'metadata.google.internal',
  'metadata',
])

export function isMetadataHost(hostname = '') {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
  return METADATA_HOSTS.has(h)
}

/** 规整主机白名单：接受主机名或 host:port，统一存小写主机名 */
export function normalizeAllowedHosts(list) {
  const out = []
  const seen = new Set()
  for (const raw of Array.isArray(list) ? list : []) {
    if (typeof raw !== 'string') continue
    let value = raw.trim().toLowerCase()
    if (!value) continue
    if (value.includes('://')) {
      try {
        value = new URL(value).hostname.toLowerCase()
      } catch {
        continue
      }
    } else if (value.startsWith('[')) {
      const end = value.indexOf(']')
      if (end > 0) value = value.slice(1, end)
    } else if (value.split(':').length === 2) {
      value = value.split(':')[0]
    }
    if (!value || !/^[a-z0-9._\-:[\]]+$/.test(value)) continue
    if (seen.has(value)) continue
    seen.add(value)
    out.push(value)
    if (out.length >= 64) break
  }
  return out
}

export function parseHttpUrl(value) {
  try {
    const u = new URL(String(value || '').trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u
  } catch {
    return null
  }
}

/**
 * 判断 URL 是否允许回源。
 * - allowedHosts 非空：主机必须在白名单内（按主机名匹配，忽略端口）
 * - allowedHosts 为空（仅旧版 /api/play 兼容路径）：允许局域网/本地测试地址，但拦截云元数据地址
 */
export function hostAllowed(url, allowedHosts = []) {
  const u = url instanceof URL ? url : parseHttpUrl(url)
  if (!u) return false
  const hostname = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!hostname) return false
  if (isMetadataHost(hostname)) return false
  const list = Array.isArray(allowedHosts) ? allowedHosts : []
  if (!list.length) return true
  return list.includes(hostname) || list.includes(u.host.toLowerCase())
}
