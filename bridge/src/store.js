import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { promisify } from 'node:util'
import { LEGACY_HASH_UPGRADE_DEADLINE } from './constants.js'

const scryptAsync = promisify(crypto.scrypt)

function tmpName(file) {
  const dir = path.dirname(file)
  return path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`)
}

export function atomicWriteJson(file, data) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = tmpName(file)
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, encoding: 'utf8' })
  fs.chmodSync(tmp, 0o600)
  fs.renameSync(tmp, file)
}

export async function atomicWriteJsonAsync(file, data) {
  const dir = path.dirname(file)
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 })
  const tmp = tmpName(file)
  await fsp.writeFile(tmp, JSON.stringify(data), { mode: 0o600, encoding: 'utf8' })
  await fsp.chmod(tmp, 0o600)
  await fsp.rename(tmp, file)
}

export function readJsonFile(file, fallback = {}) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex')
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''))
  const y = Buffer.from(String(b || ''))
  if (x.length !== y.length) return false
  return crypto.timingSafeEqual(x, y)
}

/** 管理口令哈希：scrypt + 随机盐；旧版无盐 sha256 在截止期前仍可校验，成功后自动升级 */
export function hashAdminToken(token) {
  const salt = crypto.randomBytes(16)
  const hash = crypto.scryptSync(String(token), salt, 32)
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

function parseScrypt(stored) {
  const parts = String(stored || '').split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return null
  try {
    const salt = Buffer.from(parts[1], 'hex')
    const expected = Buffer.from(parts[2], 'hex')
    if (!salt.length || !expected.length) return null
    return { salt, expected }
  } catch {
    return null
  }
}

function verifyScryptToken(token, stored) {
  const parsed = parseScrypt(stored)
  if (!parsed) return false
  try {
    const actual = crypto.scryptSync(String(token), parsed.salt, parsed.expected.length)
    return actual.length === parsed.expected.length && crypto.timingSafeEqual(actual, parsed.expected)
  } catch {
    return false
  }
}

async function verifyScryptTokenAsync(token, stored) {
  const parsed = parseScrypt(stored)
  if (!parsed) return false
  try {
    const actual = await scryptAsync(String(token), parsed.salt, parsed.expected.length)
    return actual.length === parsed.expected.length && crypto.timingSafeEqual(actual, parsed.expected)
  } catch {
    return false
  }
}

function legacyHashAllowed() {
  return Date.now() < Date.parse(`${LEGACY_HASH_UPGRADE_DEADLINE}T00:00:00Z`)
}

function tokenKey(secret) {
  return crypto.createHash('sha256').update(`zmusic-xiaomi-token:${secret}`).digest()
}

function encryptTokenData(data, secret) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', tokenKey(secret), iv)
  const text = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()])
  return { v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: text.toString('base64') }
}

function decryptTokenData(raw, secret) {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', tokenKey(secret), Buffer.from(raw.iv, 'base64'))
    decipher.setAuthTag(Buffer.from(raw.tag, 'base64'))
    const text = Buffer.concat([decipher.update(Buffer.from(raw.data, 'base64')), decipher.final()])
    const obj = JSON.parse(text.toString('utf8'))
    return obj && typeof obj === 'object' ? obj : {}
  } catch {
    return {}
  }
}

export class Store {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir)
    this.stateFile = path.join(this.dataDir, 'state.json')
    this.tokenFile = path.join(this.dataDir, 'xiaomi.json')
    this.sessionsFile = path.join(this.dataDir, 'sessions.json')
    this.streamsFile = path.join(this.dataDir, 'streams.json')
    this.state = readJsonFile(this.stateFile)
    if (!this.state.secret) {
      this.state.secret = crypto.randomBytes(32).toString('hex')
      this.persistState()
    }
    if (!this.state.adminHash) {
      const token = process.env.ADMIN_TOKEN || crypto.randomBytes(9).toString('base64url')
      this.state.adminHash = hashAdminToken(token)
      this.persistState()
      this.initialAdminToken = token
    } else if (process.env.ADMIN_TOKEN) {
      if (!this.verifyAdminToken(process.env.ADMIN_TOKEN)) {
        this.state.adminHash = hashAdminToken(process.env.ADMIN_TOKEN)
        this.persistState()
      }
    }
    const savedXiaomi = readJsonFile(this.tokenFile)
    this.xiaomi = savedXiaomi?.v === 1 ? decryptTokenData(savedXiaomi, this.state.secret) : savedXiaomi
    this.rateLimits = new Map()
    this._lastRateSweep = Date.now()
  }

  persistState() {
    atomicWriteJson(this.stateFile, this.state)
  }

  persistXiaomi() {
    if (this.xiaomi && Object.keys(this.xiaomi).length) {
      atomicWriteJson(this.tokenFile, encryptTokenData(this.xiaomi, this.state.secret))
    } else {
      try {
        fs.unlinkSync(this.tokenFile)
      } catch {
        // 文件不存在时无需处理
      }
    }
  }

  verifyAdminToken(token) {
    if (!token) return false
    const stored = String(this.state.adminHash || '')
    if (stored.startsWith('scrypt$')) return verifyScryptToken(token, stored)
    // 旧版：无盐 sha256，仅在兼容截止期前允许，校验通过后立即升级为 scrypt
    if (legacyHashAllowed() && safeEqual(sha256(token), stored)) {
      try {
        this.state.adminHash = hashAdminToken(token)
        this.persistState()
      } catch {
        // 升级失败不影响本次登录
      }
      return true
    }
    return false
  }

  /** 请求路径使用异步 scrypt，避免阻塞事件循环拖慢轮询与音频流 */
  async verifyAdminTokenAsync(token) {
    if (!token) return false
    const stored = String(this.state.adminHash || '')
    if (stored.startsWith('scrypt$')) return verifyScryptTokenAsync(token, stored)
    return this.verifyAdminToken(token)
  }

  setAdminToken(token) {
    this.state.adminHash = hashAdminToken(token)
    this.persistState()
  }

  insecureHosts() {
    return Array.isArray(this.state.insecureHosts) ? this.state.insecureHosts : []
  }

  setXiaomiToken(info) {
    this.xiaomi = {
      passToken: info.passToken || this.xiaomi.passToken || '',
      userId: info.userId || this.xiaomi.userId || '',
      cUserId: info.cUserId || this.xiaomi.cUserId || '',
      deviceId: info.deviceId || this.xiaomi.deviceId || '',
      serviceToken: info.serviceToken,
      expiresAt: info.expiresAt,
      updatedAt: Date.now(),
    }
    this.persistXiaomi()
  }

  clearXiaomiToken() {
    this.xiaomi = {}
    this.persistXiaomi()
  }

  hasXiaomiToken() {
    return Boolean(this.xiaomi?.passToken && this.xiaomi?.userId && this.xiaomi?.serviceToken)
  }

  /** 简易内存限速，返回 true 表示允许；定期回收过期 key 防止内存无界增长 */
  allow(key, limit = 30, windowMs = 60000) {
    const now = Date.now()
    if (now - this._lastRateSweep > windowMs || this.rateLimits.size > 2000) {
      this._lastRateSweep = now
      for (const [k, arr] of this.rateLimits) {
        if (!arr.length || arr[arr.length - 1] <= now - windowMs) this.rateLimits.delete(k)
      }
    }
    const arr = (this.rateLimits.get(key) || []).filter((t) => now - t < windowMs)
    if (arr.length >= limit) {
      this.rateLimits.set(key, arr)
      return false
    }
    arr.push(now)
    this.rateLimits.set(key, arr)
    return true
  }
}
