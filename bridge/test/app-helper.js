import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Store } from '../src/store.js'
import { createServer } from '../src/server.js'
import { startCloud, startMedia } from './fakes.js'
import { createFakeFfmpeg } from './fake-ffmpeg.js'

export const ADMIN = 'admin-test-token'

export async function makeApp({
  mediaFiles = {},
  devices = [{ id: 'dev-a', name: '客厅音箱', hardware: 'LX99', byteRate: 8000 }],
  sessionOptions = {},
  xiaomiOptions = {},
  streamOptions = {},
  store: existingStore = null,
  deviceCache = null,
} = {}) {
  const media = mediaFiles && mediaFiles.__started ? mediaFiles : await startMedia(mediaFiles)
  const cloud = await startCloud({ devices })
  const dir = existingStore?.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'zmusic-bridge-'))
  const store = existingStore || new Store(dir)
  if (!existingStore) {
    store.setAdminToken(ADMIN)
    store.setXiaomiToken({
      passToken: 'pass-token',
      userId: 'user-1',
      cUserId: 'c-user-1',
      deviceId: 'zmusic_test_device',
      serviceToken: 'svc-1',
      expiresAt: Date.now() + 10 * 3600 * 1000,
    })
    cloud.stats.currentServiceToken = 'svc-1'
    store.state.deviceCache = deviceCache || devices.map((d) => ({
      id: d.id,
      name: d.name || d.id,
      hardware: d.hardware || 'LX99',
      model: '',
      presence: d.presence || 'online',
    }))
    store.state.selectedDeviceIds = store.state.deviceCache.length ? [store.state.deviceCache[0].id] : []
    store.persistState()
  }

  const xiaomiOpts = {
    accountBaseUrl: cloud.base,
    minaBaseUrl: cloud.base,
    commandGapMs: 0,
    commandJitterMs: 0,
    refreshCooldownMs: 200,
    ...xiaomiOptions,
  }
  const sessionOpts = {
    pollPlayingMs: 200,
    pollPausedMs: 250,
    pollPausedWindowMs: 60_000,
    fastPollMs: 100,
    verifyCastMs: 80,
    graceMs: 1200,
    backoffMs: [120, 200, 300, 400],
    resumeVerifyMs: 100,
    persistDelayMs: 60,
    ...sessionOptions,
  }
  const extraStream = streamOptions || {}
  const ffmpeg = extraStream.ffmpeg || createFakeFfmpeg({ bytesPerSecond: 8000, ...(extraStream.ffmpegOptions || {}) })
  const streamOpts = {
    ffmpegPath: 'fake-ffmpeg',
    spawn: ffmpeg.spawn,
    ...extraStream,
  }
  let api = null
  let base = ''
  async function startServer() {
    api = createServer({
      store,
      options: { xiaomi: xiaomiOpts, session: sessionOpts, stream: streamOpts },
    })
    await new Promise((r) => api.server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${api.server.address().port}`
  }
  // 测试收尾时假音箱可能仍在拉流，主动断开连接避免 server.close 无限等待
  function closeServer() {
    return new Promise((resolve) => {
      api.server.close(() => resolve())
      api.server.closeAllConnections?.()
    })
  }
  await startServer()

  async function call(method, urlPath, body, extraHeaders = {}) {
    const headers = { Authorization: `Bearer ${ADMIN}`, ...extraHeaders }
    let payload
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      if (method === 'POST') headers['X-Requested-With'] = 'zmusic-bridge'
      payload = JSON.stringify(body)
    }
    const res = await fetch(`${base}${urlPath}`, { method, headers, body: payload })
    const text = await res.text()
    let data = null
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
    return { status: res.status, data }
  }

  const app = {
    media,
    cloud,
    ffmpeg,
    store,
    dir,
    get api() { return api },
    get base() { return base },
    call,
    async playSession(body) {
      return call('POST', '/api/session/play', body)
    },
    async command(body) {
      return call('POST', '/api/session/command', body)
    },
    async getSession(deviceId = 'dev-a') {
      const res = await call('GET', `/api/session?deviceId=${encodeURIComponent(deviceId)}`)
      return res.data?.snapshot || null
    },
    async restartServer(nextOptions = {}) {
      await closeServer()
      Object.assign(sessionOpts, nextOptions.sessionOptions || {})
      Object.assign(xiaomiOpts, nextOptions.xiaomiOptions || {})
      await startServer()
    },
    async close({ keepMedia = false } = {}) {
      await closeServer()
      await cloud.close()
      if (!keepMedia) await media.close()
    },
    cleanup(releaseMedia = true) {
      if (releaseMedia) media.close().catch(() => {})
      try {
        fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        // ignore
      }
    },
  }
  return app
}

export function musicTrack(media, file, opts = {}) {
  const duration = Number(opts.duration) || 2
  return {
    key: opts.key || file,
    title: opts.title || file,
    artist: opts.artist || '',
    url: `${media.base}${file}`,
    headers: {},
    duration,
    startAt: 0,
    endAt: 0,
    totalDuration: duration,
    audioId: '',
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function waitFor(fn, { timeout = 6000, interval = 50, label = '条件' } = {}) {
  const deadline = Date.now() + timeout
  let last
  while (Date.now() < deadline) {
    try {
      last = await fn()
      if (last) return last
    } catch (err) {
      last = err
    }
    await sleep(interval)
  }
  throw new Error(`等待超时：${label}（最后结果：${last instanceof Error ? last.message : JSON.stringify(last)}）`)
}
