import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export function atomicWriteJson(file, data) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`)
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, encoding: 'utf8' })
  fs.chmodSync(tmp, 0o600)
  fs.renameSync(tmp, file)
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

/** 管理口令哈希：scrypt + 随机盐；旧版无盐 sha256 仍可校验，校验成功后自动升级 */
export function hashAdminToken(token) {
  const salt = crypto.randomBytes(16)
  const hash = crypto.scryptSync(String(token), salt, 32)
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

function verifyScryptToken(token, stored) {
  const parts = String(stored || '').split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  try {
    const salt = Buffer.from(parts[1], 'hex')
    const expected = Buffer.from(parts[2], 'hex')
    const actual = crypto.scryptSync(String(token), salt, expected.length)
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
  } catch {
    return false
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
    this.xiaomi = readJsonFile(this.tokenFile)
    this.rateLimits = new Map()
  }

  persistState() {
    atomicWriteJson(this.stateFile, this.state)
  }

  persistXiaomi() {
    if (this.xiaomi && Object.keys(this.xiaomi).length) {
      atomicWriteJson(this.tokenFile, this.xiaomi)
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
    // 旧版：无盐 sha256，校验通过后升级为 scrypt
    if (safeEqual(sha256(token), stored)) {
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

  /** 简易内存限速，返回 true 表示允许 */
  allow(key, limit = 30, windowMs = 60000) {
    const now = Date.now()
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
