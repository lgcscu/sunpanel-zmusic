import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { Store } from '../src/store.js'
import { createServer } from '../src/server.js'
import { needUseMusicApi } from '../src/constants.js'

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zmusic-bridge-'))
  const store = new Store(dir)
  return { store, dir }
}

test('Store 持久化凭据文件为 0600 且可清除', () => {
  const { store, dir } = makeStore()
  store.setXiaomiToken({ passToken: 'p', userId: 'u', deviceId: 'd', serviceToken: 's', expiresAt: Date.now() + 1000 })
  const file = path.join(dir, 'xiaomi.json')
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.equal(store.hasXiaomiToken(), true)
  store.clearXiaomiToken()
  assert.equal(store.hasXiaomiToken(), false)
  assert.equal(fs.existsSync(file), false)
})

test('机型白名单与禁用覆盖', () => {
  assert.equal(needUseMusicApi('L05B'), true)
  assert.equal(needUseMusicApi('XXX'), false)
  assert.equal(needUseMusicApi('L05B', ['L05B']), false)
})

test('签名流代理校验 HMAC、转发鉴权头与 Range', async () => {
  const audio = http.createServer((req, res) => {
    res.writeHead(206, {
      'Content-Type': 'audio/mpeg',
      'Content-Range': 'bytes 0-3/4',
      'Accept-Ranges': 'bytes',
    })
    res.end(`AUTH=${req.headers.authorization ? '1' : '0'} RANGE=${req.headers.range || '-'}`)
  })
  await new Promise((r) => audio.listen(0, '127.0.0.1', r))
  const audioPort = audio.address().port
  try {
    const { store } = makeStore()
    const api = createServer({ store })
    const token = api.streams.create(`http://127.0.0.1:${audioPort}/song.mp3`, { Authorization: 'Bearer abc' }, { allowedHosts: ['127.0.0.1'] })
    await new Promise((r) => api.server.listen(0, '127.0.0.1', r))
    const port = api.server.address().port
    try {
      const ok = await fetch(`http://127.0.0.1:${port}/api/stream?token=${encodeURIComponent(token)}`, {
        headers: { Range: 'bytes=0-3' },
      })
      assert.equal(ok.status, 206)
      assert.equal(await ok.text(), 'AUTH=1 RANGE=bytes=0-3')

      const bad = await fetch(`http://127.0.0.1:${port}/api/stream?token=${token.slice(0, -1)}X`)
      assert.equal(bad.status, 403)
    } finally {
      await new Promise((r) => api.server.close(r))
    }
  } finally {
    await new Promise((r) => audio.close(r))
  }
})

test('管理接口校验 Bearer 口令与请求来源标识', async () => {
  const { store } = makeStore()
  const api = createServer({ store })
  await new Promise((r) => api.server.listen(0, '127.0.0.1', r))
  const port = api.server.address().port
  const base = `http://127.0.0.1:${port}`
  try {
    assert.equal((await fetch(`${base}/api/health`)).status, 401)
    assert.equal((await fetch(`${base}/api/health`, { headers: { Authorization: 'Bearer wrong' } })).status, 401)
    const ok = await fetch(`${base}/api/health`, { headers: { Authorization: `Bearer ${store.initialAdminToken}` } })
    assert.equal(ok.status, 200)
    assert.equal((await ok.json()).loggedIn, false)
    const noOrigin = await fetch(`${base}/api/login/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${store.initialAdminToken}` },
    })
    assert.equal(noOrigin.status, 403)
  } finally {
    await new Promise((r) => api.server.close(r))
  }
})

test('首次启动通过 ADMIN_TOKEN 指定的口令可直接使用', async () => {
  const prev = process.env.ADMIN_TOKEN
  process.env.ADMIN_TOKEN = 'custom-admin-token-123'
  try {
    const { store } = makeStore()
    const api = createServer({ store })
    await new Promise((r) => api.server.listen(0, '127.0.0.1', r))
    const base = `http://127.0.0.1:${api.server.address().port}`
    try {
      assert.equal(store.initialAdminToken, 'custom-admin-token-123')
      const ok = await fetch(`${base}/api/health`, {
        headers: {
          Authorization: 'Bearer custom-admin-token-123',
          'X-Requested-With': 'zmusic-bridge',
        },
      })
      assert.equal(ok.status, 200)
      assert.equal((await ok.json()).loggedIn, false)
    } finally {
      await new Promise((r) => api.server.close(r))
    }
  } finally {
    if (prev === undefined) delete process.env.ADMIN_TOKEN
    else process.env.ADMIN_TOKEN = prev
  }
})
