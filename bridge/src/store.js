import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

function atomicWriteJson(file, data) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`)
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, encoding: 'utf8' })
  fs.chmodSync(tmp, 0o600)
  fs.renameSync(tmp, file)
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return {}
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

export class Store {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir)
    this.stateFile = path.join(this.dataDir, 'state.json')
    this.tokenFile = path.join(this.dataDir, 'xiaomi.json')
    this.state = readJson(this.stateFile)
    if (!this.state.secret) {
      this.state.secret = crypto.randomBytes(32).toString('hex')
      this.persistState()
    }
    if (!this.state.adminHash) {
      const token = process.env.ADMIN_TOKEN || crypto.randomBytes(9).toString('base64url')
      this.state.adminHash = sha256(token)
      this.persistState()
      this.initialAdminToken = token
    } else if (process.env.ADMIN_TOKEN) {
      this.state.adminHash = sha256(process.env.ADMIN_TOKEN)
      this.persistState()
    }
    this.xiaomi = readJson(this.tokenFile)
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
    return Boolean(token) && safeEqual(sha256(token), this.state.adminHash)
  }

  sessionToken() {
    return crypto.createHmac('sha256', this.state.secret).update('session').digest('hex')
  }

  verifySession(token) {
    return Boolean(token) && safeEqual(token, this.sessionToken())
  }

  setXiaomiToken(info) {
    this.xiaomi = {
      passToken: info.passToken || this.xiaomi.passToken || '',
      userId: info.userId || this.xiaomi.userId || '',
      cUserId: info.cUserId || this.xiaomi.cUserId || '',
      deviceId: info.deviceId || '',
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
