import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { Store } from '../src/store.js'
import { StreamRegistry, buildSliceArgs, sliceContentType, sliceStrategies } from '../src/stream.js'
import { hostAllowed, normalizeAllowedHosts } from '../src/guard.js'
import { requestWithRedirects } from '../src/http.js'
import { ADMIN, makeApp, musicTrack, sleep, waitFor } from './app-helper.js'
import { startMedia } from './fakes.js'

const HOSTS = ['127.0.0.1']

test('回源主机校验：云元数据地址始终拦截，白名单按主机名匹配', () => {
  assert.equal(hostAllowed('http://169.254.169.254/latest/meta-data/', []), false)
  assert.equal(hostAllowed('http://metadata.google.internal/computeMetadata/v1/', ['metadata.google.internal']), false)
  assert.equal(hostAllowed('http://100.100.100.200/latest/meta-data/', []), false)
  assert.equal(hostAllowed('http://127.0.0.1:8096/a.mp3', ['127.0.0.1']), true)
  assert.equal(hostAllowed('http://127.0.0.1:8096/a.mp3', ['nas.local']), false)
  assert.equal(hostAllowed('http://nas.local:8096/a.mp3', ['nas.local']), true)
  assert.equal(hostAllowed('ftp://nas.local/a.mp3', ['nas.local']), false)
  assert.equal(hostAllowed('not a url', ['nas.local']), false)

  assert.deepEqual(normalizeAllowedHosts(['http://Nas.Local:8096/path', 'nas.local', '10.0.0.5:9000', 'bad host!', '', 42]), [
    'nas.local',
    '10.0.0.5',
  ])
})

test('流令牌：滑动续期、持久化、重启后可继续拉流、过期与篡改返回 403', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zmusic-stream-'))
  const media = await startMedia({ '/r.mp3': { size: 1000 } })
  t.after(async () => {
    await media.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const store = new Store(dir)
  const reg = new StreamRegistry(store, { ttlMs: 1200, flushIntervalMs: 60 })
  const entry = reg.createEntry(media.url('/r.mp3'), {}, { allowedHosts: HOSTS, ttlMs: 1200 })
  assert.ok(reg.verify(entry.token))
  await sleep(700)
  assert.ok(reg.verify(entry.token), '第一次续期')
  await sleep(700)
  assert.ok(reg.verify(entry.token), '滑动续期后总时长已超过 TTL 仍有效')
  await sleep(200)
  reg.close()

  const reg2 = new StreamRegistry(store, { ttlMs: 1200, flushIntervalMs: 60 })
  const loaded = reg2.verify(entry.token)
  assert.ok(loaded, '重启后旧令牌应仍可拉流')
  assert.ok(loaded.expiresAt > Date.now() + 900, '重启后到期时间应是续期后的值')
  assert.equal(reg2.verify(`${entry.id}.tampered`), null)
  assert.equal(reg2.verify('x'), null)
  await sleep(1350)
  assert.equal(reg2.verify(entry.token), null, '过期后令牌失效')
  reg2.close()

  // 通过 HTTP 访问过期/无效令牌返回 403 明确错误
  const app = await makeApp({ mediaFiles: { '/r2.mp3': { size: 1000 } } })
  t.after(async () => { await app.close(); app.cleanup() })
  const expired = app.api.streams.createEntry(app.media.url('/r2.mp3'), {}, { allowedHosts: HOSTS, ttlMs: 1000 })
  await sleep(1150)
  const res = await fetch(`${app.base}/api/stream?token=${encodeURIComponent(expired.token)}`)
  assert.equal(res.status, 403)
  const body = await res.json()
  assert.match(body.error, /无效或已过期/)
  const badRes = await fetch(`${app.base}/api/stream?token=abc.def`)
  assert.equal(badRes.status, 403)
})

test('流代理：整文件 HEAD/Range、主机白名单、重定向逐跳校验、上游错误映射', async (t) => {
  const app = await makeApp({
    mediaFiles: {
      '/ok.mp3': { size: 4000, pattern: true },
      '/priv.mp3': { size: 4000, requireAuth: 'Bearer good-token' },
      '/gone.mp3': { statusCode: 404 },
      '/deny.mp3': { statusCode: 403 },
    },
  })
  // 额外起一个会 302 到非白名单主机（localhost）的媒体服务
  const redirector = http.createServer((req, res) => {
    if (req.url === '/to-other') {
      res.writeHead(302, { Location: `http://localhost:${app.media.port}/ok.mp3` })
      res.end()
    } else if (req.url === '/to-meta') {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' })
      res.end()
    } else if (req.url === '/to-ok') {
      res.writeHead(302, { Location: '/ok.mp3' })
      res.end()
    } else {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': '4' })
      res.end(Buffer.from([1, 2, 3, 4]))
    }
  })
  await new Promise((r) => redirector.listen(0, '127.0.0.1', r))
  const rbase = `http://127.0.0.1:${redirector.address().port}`
  t.after(async () => {
    await app.close()
    app.cleanup()
    redirector.closeAllConnections?.()
    await new Promise((r) => redirector.close(() => r()))
  })

  const streamUrl = (entry) => `${app.base}/api/stream?token=${encodeURIComponent(entry.token)}`
  const mk = (url, headers = {}, opts = {}) => app.api.streams.createEntry(url, headers, { allowedHosts: HOSTS, ...opts })

  // 整文件：无 Range 200，有 Range 206，HEAD 200
  const e1 = mk(app.media.url('/ok.mp3'))
  let res = await fetch(streamUrl(e1))
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-length'), '4000')
  const full = Buffer.from(await res.arrayBuffer())
  assert.equal(full.length, 4000)
  assert.equal(full[0], 7)
  assert.equal(full[1], (1 * 31 + 7) & 0xff)

  res = await fetch(streamUrl(e1), { headers: { Range: 'bytes=100-199' } })
  assert.equal(res.status, 206)
  assert.equal(res.headers.get('content-range'), 'bytes 100-199/4000')
  assert.equal(res.headers.get('content-length'), '100')
  const part = Buffer.from(await res.arrayBuffer())
  assert.deepEqual(part, full.subarray(100, 200))

  res = await fetch(streamUrl(e1), { method: 'HEAD' })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-length'), '4000')

  // 白名单：不在名单中的主机 403
  const bad = app.api.streams.createEntry(app.media.url('/ok.mp3'), {}, { allowedHosts: ['nas.example.com'] })
  res = await fetch(streamUrl(bad))
  assert.equal(res.status, 403)
  assert.match((await res.json()).error, /主机白名单/)

  // 云元数据主机即使无白名单也 403
  const meta = app.api.streams.createEntry('http://169.254.169.254/latest/meta-data/', {}, {})
  res = await fetch(streamUrl(meta))
  assert.equal(res.status, 403)

  // 重定向：同主机未登记路径返回 200（被当作音频继续回源）；跨到非白名单主机 403；跨到元数据主机 403
  res = await fetch(streamUrl(mk(`${rbase}/to-ok`)))
  assert.equal(res.status, 200)
  res = await fetch(streamUrl(mk(`${rbase}/to-other`)))
  assert.equal(res.status, 403)
  assert.match((await res.json()).error, /主机白名单/)
  res = await fetch(streamUrl(mk(`${rbase}/to-meta`)))
  assert.equal(res.status, 403)

  // 鉴权头：带正确头成功，不带则映射为 502 + 明确错误；重定向时 Authorization 会被去掉
  res = await fetch(streamUrl(mk(app.media.url('/priv.mp3'), { Authorization: 'Bearer good-token' })))
  assert.equal(res.status, 200)
  res = await fetch(streamUrl(mk(app.media.url('/priv.mp3'))))
  assert.equal(res.status, 502)
  assert.match((await res.json()).error, /音频源鉴权失败（HTTP 401）/)
  res = await fetch(streamUrl(mk(app.media.url('/gone.mp3'))))
  assert.equal(res.status, 502)
  assert.match((await res.json()).error, /音频源返回 404/)
  res = await fetch(streamUrl(mk(app.media.url('/deny.mp3'))))
  assert.equal(res.status, 502)
  assert.match((await res.json()).error, /音频源鉴权失败（HTTP 403）/)
})

test('按需切片：ffmpeg 策略选择、失败回退、首字节超时换策略、无 ffmpeg 退化原码、上游错误映射', async (t) => {
  const app = await makeApp({
    mediaFiles: {
      '/book.flac': { size: 96000, pattern: true, byteRate: 8000, contentType: 'audio/flac' },
      '/song.mp3': { size: 48000, pattern: true, byteRate: 8000, contentType: 'audio/mpeg' },
      '/missing.mp3': { statusCode: 404 },
      '/auth.mp3': { statusCode: 401 },
    },
    streamOptions: { ffmpegOptions: { bytesPerSecond: 0 } },
  })
  t.after(async () => { await app.close(); app.cleanup() })

  const streamUrl = (entry) => `${app.base}/api/stream?token=${encodeURIComponent(entry.token)}`
  const slice = { start: 4, end: 8, duration: 12 }
  const e = app.api.streams.createEntry(app.media.url('/book.flac'), {}, { allowedHosts: HOSTS, slice })

  // FLAC 源：auto 模式先尝试流拷贝（copy-flac）
  let res = await fetch(streamUrl(e))
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-zmusic-slice'), 'copy-flac')
  assert.equal(res.headers.get('content-type'), 'audio/flac')
  assert.equal(res.headers.get('content-length'), null)
  const body = Buffer.from(await res.arrayBuffer())
  assert.deepEqual(body, app.ffmpeg.state.output)
  let call = app.ffmpeg.state.calls.at(-1)
  assert.equal(call.url, app.media.url('/book.flac'))
  assert.equal(call.strategy, 'copy-flac')
  assert.equal(call.start, 4)
  assert.equal(call.len, 4)
  assert.ok(call.args.includes('-headers') === false, '无鉴权头时不应传 -headers')

  // HEAD 不启动 ffmpeg，直接返回策略对应类型
  const callsBeforeHead = app.ffmpeg.state.calls.length
  res = await fetch(streamUrl(e), { method: 'HEAD' })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-zmusic-slice'), 'copy-flac')
  assert.equal(res.headers.get('content-type'), 'audio/flac')
  assert.equal(app.ffmpeg.state.calls.length, callsBeforeHead)

  // MP3 源：auto 模式先尝试 copy-mp3
  const e2 = app.api.streams.createEntry(app.media.url('/song.mp3'), {}, {
    allowedHosts: HOSTS,
    slice: { start: 2, end: 4, duration: 5 },
  })
  res = await fetch(streamUrl(e2))
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-zmusic-slice'), 'copy-mp3')
  assert.equal(res.headers.get('content-type'), 'audio/mpeg')
  call = app.ffmpeg.state.calls.at(-1)
  assert.equal(call.strategy, 'copy-mp3')
  assert.equal(call.start, 2)
  assert.equal(call.len, 2)

  // 上游错误：交给原码代理返回明确 502
  const e3 = app.api.streams.createEntry(app.media.url('/missing.mp3'), {}, { allowedHosts: HOSTS, slice })
  res = await fetch(streamUrl(e3))
  assert.equal(res.status, 502)
  assert.match((await res.json()).error, /音频源返回 404/)
  const e4 = app.api.streams.createEntry(app.media.url('/auth.mp3'), {}, { allowedHosts: HOSTS, slice })
  res = await fetch(streamUrl(e4))
  assert.equal(res.status, 502)
  assert.match((await res.json()).error, /音频源鉴权失败（HTTP 401）/)

  // 鉴权头透传给 ffmpeg（-headers）
  const e5 = app.api.streams.createEntry(app.media.url('/book.flac'), { Authorization: 'Bearer token-1', Referer: 'http://nas/' }, {
    allowedHosts: HOSTS,
    slice,
  })
  res = await fetch(streamUrl(e5))
  assert.equal(res.status, 200)
  await res.arrayBuffer()
  call = app.ffmpeg.state.calls.at(-1)
  const hIdx = call.args.indexOf('-headers')
  assert.ok(hIdx > 0 && /Authorization: Bearer token-1/.test(call.args[hIdx + 1]) && /Referer: http:\/\/nas\//.test(call.args[hIdx + 1]))

  // 切片成功结束：流写完后通知会话（连播用）
  const done = []
  const prevOnDone = app.api.streams.onDone
  app.api.streams.setOnDone((id) => { done.push(id); prevOnDone?.(id) })
  res = await fetch(streamUrl(app.api.streams.createEntry(app.media.url('/book.flac'), {}, { allowedHosts: HOSTS, slice })))
  await res.arrayBuffer()
  await waitFor(() => done.length === 1, { timeout: 1500, label: '切片结束通知' })
})

test('按需切片：copy 失败换无损重编、首字节超时换策略、全部失败或无 ffmpeg 退化原码从头', async (t) => {
  // copy-flac 失败（非 0 退出） -> flac
  const appA = await makeApp({
    mediaFiles: { '/book.flac': { size: 96000, pattern: true, contentType: 'audio/flac' } },
    streamOptions: { ffmpegOptions: { fail: ['copy-flac'] } },
  })
  t.after(async () => { await appA.close(); appA.cleanup() })
  const e = appA.api.streams.createEntry(appA.media.url('/book.flac'), {}, { allowedHosts: HOSTS, slice: { start: 4, end: 8, duration: 12 } })
  let res = await fetch(`${appA.base}/api/stream?token=${encodeURIComponent(e.token)}`)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-zmusic-slice'), 'flac')
  assert.equal(res.headers.get('content-type'), 'audio/flac')
  assert.deepEqual(appA.ffmpeg.state.calls.map((c) => c.strategy), ['copy-flac', 'flac'])
  await res.arrayBuffer()

  // copy-flac 无输出（首字节超时） -> flac，且旧进程被 kill
  const appB = await makeApp({
    mediaFiles: { '/book.flac': { size: 96000, pattern: true, contentType: 'audio/flac' } },
    streamOptions: { sliceFirstByteTimeoutMs: 150, ffmpegOptions: { silent: ['copy-flac'] } },
  })
  t.after(async () => { await appB.close(); appB.cleanup() })
  const eB = appB.api.streams.createEntry(appB.media.url('/book.flac'), {}, { allowedHosts: HOSTS, slice: { start: 4, end: 8, duration: 12 } })
  res = await fetch(`${appB.base}/api/stream?token=${encodeURIComponent(eB.token)}`)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-zmusic-slice'), 'flac')
  assert.deepEqual(appB.ffmpeg.state.calls.map((c) => c.strategy), ['copy-flac', 'flac'])
  assert.equal(appB.ffmpeg.state.calls[0].killed, true, '超时策略对应进程应被终止')
  await res.arrayBuffer()

  // 全部策略失败 -> 退化原码整文件（x-zmusic-slice: none）
  const appC = await makeApp({
    mediaFiles: { '/book.flac': { size: 9600, pattern: true, contentType: 'audio/flac' } },
    streamOptions: { ffmpegOptions: { fail: ['copy-flac', 'flac', 'mp3'] } },
  })
  t.after(async () => { await appC.close(); appC.cleanup() })
  const eC = appC.api.streams.createEntry(appC.media.url('/book.flac'), {}, { allowedHosts: HOSTS, slice: { start: 4, end: 8, duration: 12 } })
  res = await fetch(`${appC.base}/api/stream?token=${encodeURIComponent(eC.token)}`)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-zmusic-slice'), 'none')
  assert.equal(res.headers.get('content-length'), '9600')
  assert.equal((await res.arrayBuffer()).byteLength, 9600)
  assert.deepEqual(appC.ffmpeg.state.calls.map((c) => c.strategy), ['copy-flac', 'flac', 'mp3'])

  // 没有 ffmpeg（探测失败）：健康接口不带 slice-ffmpeg，切片请求直接退化原码且不启动切片进程
  const appD = await makeApp({
    mediaFiles: { '/book.flac': { size: 9600, pattern: true, contentType: 'audio/flac' } },
    streamOptions: { ffmpegOptions: { version: false } },
  })
  t.after(async () => { await appD.close(); appD.cleanup() })
  const health = await appD.call('GET', '/api/health')
  assert.equal(health.status, 200)
  assert.ok(!health.data.features.includes('slice-ffmpeg'), `无 ffmpeg 不应声明 slice-ffmpeg：${health.data.features}`)
  assert.ok(health.data.features.includes('session-v1'))
  const eD = appD.api.streams.createEntry(appD.media.url('/book.flac'), {}, { allowedHosts: HOSTS, slice: { start: 4, end: 8, duration: 12 } })
  res = await fetch(`${appD.base}/api/stream?token=${encodeURIComponent(eD.token)}`)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-zmusic-slice'), 'none')
  assert.equal((await res.arrayBuffer()).byteLength, 9600)
  assert.equal(appD.ffmpeg.state.calls.length, 0, '无 ffmpeg 时不应再尝试切片')
})

test('按需切片：策略与 ffmpeg 参数构造', () => {
  assert.deepEqual(sliceStrategies('audio/flac', 'http://nas/a'), ['copy-flac', 'flac', 'mp3'])
  assert.deepEqual(sliceStrategies('audio/mpeg', 'http://nas/a'), ['copy-mp3', 'flac', 'mp3'])
  assert.deepEqual(sliceStrategies('audio/mp4', 'http://nas/a.m4b'), ['flac', 'mp3'])
  assert.deepEqual(sliceStrategies('', 'http://nas/a.mp3?x=1'), ['copy-mp3', 'flac', 'mp3'])
  assert.deepEqual(sliceStrategies('audio/flac', 'http://nas/a', 'copy'), ['copy-flac'])
  assert.deepEqual(sliceStrategies('audio/mp4', 'http://nas/a.m4b', 'copy'), [])
  assert.deepEqual(sliceStrategies('audio/mp4', 'http://nas/a.m4b', 'mp3'), ['mp3'])
  assert.equal(sliceContentType('copy-flac'), 'audio/flac')
  assert.equal(sliceContentType('flac'), 'audio/flac')
  assert.equal(sliceContentType('copy-mp3'), 'audio/mpeg')
  assert.equal(sliceContentType('mp3'), 'audio/mpeg')

  const copyArgs = buildSliceArgs({ headers: {}, start: 5, end: 9, strategy: 'copy-flac', url: 'http://nas/a.flac' })
  assert.deepEqual(copyArgs.slice(copyArgs.indexOf('-ss')), ['-ss', '5.000', '-i', 'http://nas/a.flac', '-t', '4.000', '-vn', '-sn', '-dn', '-c:a', 'copy', '-f', 'flac', 'pipe:1'])
  assert.ok(copyArgs.includes('-loglevel') && copyArgs.includes('error') && copyArgs.includes('-nostdin'))
  const flacArgs = buildSliceArgs({ headers: { Authorization: 'Bearer x' }, start: 1, end: 2.5, strategy: 'flac', url: 'http://nas/a', insecureTLS: true })
  assert.ok(flacArgs.includes('-tls_verify'))
  assert.ok(flacArgs.includes('-compression_level'))
  assert.ok(flacArgs.includes('-headers'))
  assert.ok(flacArgs.indexOf('-headers') < flacArgs.indexOf('-ss'), '输入选项必须在 -i 之前')
  const mp3Args = buildSliceArgs({ headers: {}, start: 0, end: 3, strategy: 'mp3', url: 'http://nas/a' })
  assert.ok(mp3Args.includes('libmp3lame') && mp3Args.includes('320k') && mp3Args.includes('44100'))
})

test('管理口令：scrypt 哈希、旧 sha256 校验后自动升级；连续输错锁定 429；超大请求体 413', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zmusic-auth-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const store = new Store(dir)
  assert.match(store.state.adminHash, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/)
  // 模拟旧版本无盐 sha256
  store.state.adminHash = crypto.createHash('sha256').update('legacy-pass').digest('hex')
  store.persistState()
  assert.equal(store.verifyAdminToken('wrong'), false)
  assert.equal(store.verifyAdminToken('legacy-pass'), true)
  assert.match(store.state.adminHash, /^scrypt\$/, '旧哈希校验通过后应升级为 scrypt')
  const store2 = new Store(dir)
  assert.equal(store2.verifyAdminToken('legacy-pass'), true)
  assert.equal(store2.verifyAdminToken('Legacy-pass'), false)

  const app = await makeApp({
    mediaFiles: { '/a.mp3': { size: 1000 } },
    deviceCache: [{ id: 'dev-a', name: '客厅音箱', hardware: 'LX99', presence: 'online' }],
  })
  t.after(async () => { await app.close(); app.cleanup() })

  // 不带请求来源标识的 POST 被拒绝
  const noMark = await fetch(`${app.base}/api/devices/select`, {
    method: 'POST',
    headers: { Authorization: 'Bearer admin-test-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceIds: ['dev-a'] }),
  })
  assert.equal(noMark.status, 403)

  // 超大请求体返回 413 而不是断开连接
  const huge = await fetch(`${app.base}/api/devices/select`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer admin-test-token',
      'Content-Type': 'application/json',
      'X-Requested-With': 'zmusic-bridge',
    },
    body: JSON.stringify({ deviceIds: ['dev-a'], pad: 'x'.repeat(70 * 1024) }),
  })
  assert.equal(huge.status, 413)
  assert.match((await huge.json()).error, /请求体过大/)

  // 连续 10 次口令错误后锁定
  for (let i = 0; i < 10; i += 1) {
    const r = await fetch(`${app.base}/api/health`, { headers: { Authorization: 'Bearer wrong-token' } })
    assert.equal(r.status, 401, `第 ${i + 1} 次错误口令`)
  }
  const blocked = await fetch(`${app.base}/api/health`, { headers: { Authorization: 'Bearer admin-test-token' } })
  assert.equal(blocked.status, 429)
  assert.match((await blocked.json()).error, /口令错误次数过多/)
})

test('小米客户端：临近过期主动续期、并发单飞只刷新一次、401 自动重试一次、失败进入冷却不重复刷新', async (t) => {
  const app = await makeApp({
    mediaFiles: { '/a.mp3': { size: 1000 } },
    xiaomiOptions: { refreshCooldownMs: 400 },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const { cloud, store } = app
  const xiaomi = app.api.xiaomi
  const readToken = () => store.xiaomi.serviceToken
  // 假云已发放过 svc-1（makeApp 初始凭据），后续新令牌从 svc-2 开始
  cloud.stats.issuedServiceTokens = 1
  cloud.stats.currentServiceToken = 'svc-1'

  // 1) 剩余 1 小时（不足 3 小时阈值）：下次请求前主动续期
  store.xiaomi.expiresAt = Date.now() + 3600 * 1000
  cloud.stats.requireExactToken = true
  let res = await app.call('GET', '/api/devices?refresh=1')
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(cloud.stats.issuedServiceTokens, 2)
  assert.equal(readToken(), 'svc-2', '续期后应换用新 serviceToken')
  assert.ok(store.xiaomi.expiresAt - Date.now() > 10 * 3600 * 1000, '续期后有效期应刷新为 12 小时')

  // 2) 并发刷新合并为一次
  const before = cloud.stats.issuedServiceTokens
  const [r1, r2, r3] = await Promise.all([
    xiaomi.refreshServiceToken({ force: true }),
    xiaomi.refreshServiceToken({ force: true }),
    xiaomi.refreshServiceToken({ force: true }),
  ])
  assert.deepEqual([r1, r2, r3], [true, true, true])
  assert.equal(cloud.stats.issuedServiceTokens, before + 1, '并发刷新应只换一次 token')

  // 3) 云端 401（服务端要求的 token 与本地不一致）：强制刷新后自动重试一次成功
  cloud.stats.requireExactToken = true
  cloud.stats.currentServiceToken = 'svc-server-side-newer'
  const before401 = cloud.stats.issuedServiceTokens
  res = await app.call('GET', '/api/devices?refresh=1')
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(cloud.stats.issuedServiceTokens, before401 + 1)
  assert.equal(readToken(), cloud.stats.currentServiceToken)

  // 4) 刷新失败进入冷却：冷却期内不重复请求换取，直接提示重新扫码
  cloud.stats.failRedirect = true
  cloud.stats.currentServiceToken = 'svc-never'
  const loginBefore = cloud.stats.serviceLoginCalls
  const redirectBefore = cloud.stats.redirectCalls
  res = await app.call('GET', '/api/devices?refresh=1')
  assert.equal(res.status, 401, JSON.stringify(res.data))
  assert.match(res.data.error, /登录态已过期/)
  assert.equal(cloud.stats.redirectCalls, redirectBefore + 1)
  const loginAfterFirst = cloud.stats.serviceLoginCalls
  res = await app.call('GET', '/api/devices?refresh=1')
  assert.equal(res.status, 401)
  assert.equal(cloud.stats.redirectCalls, redirectBefore + 1, '冷却期内不应再次尝试换取 token')
  assert.equal(cloud.stats.serviceLoginCalls, loginAfterFirst, '冷却期内不应再次请求账号接口')
  assert.ok(cloud.stats.serviceLoginCalls > loginBefore)
  cloud.stats.failRedirect = false

  // 5) 完全过期且处于冷却期：直接报错，不发起网络请求
  store.xiaomi.expiresAt = Date.now() - 1000
  const loginBeforeExpired = cloud.stats.serviceLoginCalls
  await assert.rejects(() => xiaomi.ensureFreshToken(), /登录态已过期，请重新扫码/)
  assert.equal(cloud.stats.serviceLoginCalls, loginBeforeExpired)
})

test('小米客户端：同一设备指令串行且保持最小间隔', async (t) => {
  const app = await makeApp({
    mediaFiles: { '/a.mp3': { size: 1000 } },
    xiaomiOptions: { commandGapMs: 80, commandJitterMs: 0 },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const xiaomi = app.api.xiaomi
  const start = Date.now()
  const results = await Promise.all([
    xiaomi.ubus('dev-a', 'player_get_play_status', {}),
    xiaomi.ubus('dev-a', 'player_set_volume', { volume: 10 }),
    xiaomi.ubus('dev-a', 'player_set_volume', { volume: 20 }),
  ])
  const elapsed = Date.now() - start
  assert.ok(results.every((r) => r.ok), JSON.stringify(results))
  assert.ok(elapsed >= 150, `3 条指令应至少耗时约 160ms，实际 ${elapsed}ms`)
  const calls = app.cloud.stats.ubusCalls.filter((c) => c.deviceId === 'dev-a')
  assert.equal(calls.length, 3)
  assert.ok(calls[1].at - calls[0].at >= 70, `第 1、2 条间隔应≥70ms：${calls[1].at - calls[0].at}`)
  assert.ok(calls[2].at - calls[1].at >= 70, `第 2、3 条间隔应≥70ms：${calls[2].at - calls[1].at}`)
})

test('会话控制：音量、选曲、重播、随机、队列替换、外部停止/暂停后的处理', async (t) => {
  const app = await makeApp({
    mediaFiles: {
      '/a.mp3': { size: 32000 },
      '/b.mp3': { size: 32000 },
      '/c.mp3': { size: 32000 },
    },
    sessionOptions: { pollPlayingMs: 120, pollPausedMs: 150, verifyCastMs: 60, fastPollMs: 60 },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const q = () => [
    musicTrack(app.media, '/a.mp3', { key: 'a', duration: 4, title: 'A' }),
    musicTrack(app.media, '/b.mp3', { key: 'b', duration: 4, title: 'B' }),
    musicTrack(app.media, '/c.mp3', { key: 'c', duration: 4, title: 'C' }),
  ]
  const dev = app.cloud.getDevice('dev-a')
  let res = await app.playSession({ deviceId: 'dev-a', queue: q(), index: 0, mode: 'loop', allowedHosts: HOSTS, volume: 50 })
  assert.equal(res.status, 200, JSON.stringify(res.data))

  // 音量
  let cmd = await app.command({ deviceId: 'dev-a', action: 'setVolume', volume: 37 })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  assert.equal(cmd.data.snapshot.volume, 37)
  assert.equal(dev.vol, 37)

  // 选曲
  cmd = await app.command({ deviceId: 'dev-a', action: 'playIndex', index: 2, startAt: 1.5 })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  assert.equal(cmd.data.snapshot.index, 2)
  assert.equal(cmd.data.snapshot.trackKey, 'c')
  assert.ok(Math.abs(cmd.data.snapshot.position - 1.5) < 0.3, `选曲起点异常：${cmd.data.snapshot.position}`)

  // 重播
  await waitFor(async () => (await app.getSession()).position > 2, { timeout: 2500, label: '位置推进到 2s 之后' })
  cmd = await app.command({ deviceId: 'dev-a', action: 'restart' })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  assert.ok(cmd.data.snapshot.position < 0.4, `重播后位置应接近 0：${cmd.data.snapshot.position}`)
  assert.equal(cmd.data.snapshot.state, 'playing')

  // 随机模式：下一首不会停在同一首
  cmd = await app.command({ deviceId: 'dev-a', action: 'setMode', mode: 'shuffle' })
  assert.equal(cmd.data.snapshot.mode, 'shuffle')
  for (let i = 0; i < 3; i += 1) {
    const before = (await app.getSession()).index
    const next = await app.command({ deviceId: 'dev-a', action: 'next' })
    assert.equal(next.status, 200, JSON.stringify(next.data))
    assert.notEqual(next.data.snapshot.index, before, '随机切歌不应与当前曲目相同')
  }
  await app.command({ deviceId: 'dev-a', action: 'setMode', mode: 'loop' })
  await app.command({ deviceId: 'dev-a', action: 'playIndex', index: 0 })
  await waitFor(async () => (await app.getSession()).state === 'playing', { timeout: 2000, label: '回到第一首播放' })

  // 队列替换：当前曲目被移出 → 停止音箱、停在第一首等待播放
  await app.call('POST', '/api/session/command', {
    deviceId: 'dev-a',
    action: 'setQueue',
    queue: [
      musicTrack(app.media, '/b.mp3', { key: 'b', duration: 4 }),
      musicTrack(app.media, '/c.mp3', { key: 'c', duration: 4 }),
    ],
    index: 0,
  })
  let snap = await app.getSession()
  assert.equal(snap.state, 'paused')
  assert.equal(snap.queueLength, 2)
  assert.equal(snap.index, 0)
  assert.equal(snap.trackKey, 'b')
  assert.equal(snap.position, 0)
  assert.equal(dev.status, 0, '当前曲目被移出后应停止音箱')

  // 播放新队列，再替换队列但保留当前曲目 → 索引跟随
  cmd = await app.command({ deviceId: 'dev-a', action: 'play' })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  assert.equal(cmd.data.snapshot.state, 'playing')
  cmd = await app.command({
    deviceId: 'dev-a',
    action: 'setQueue',
    queue: [
      musicTrack(app.media, '/c.mp3', { key: 'c', duration: 4 }),
      musicTrack(app.media, '/b.mp3', { key: 'b', duration: 4 }),
      musicTrack(app.media, '/a.mp3', { key: 'a', duration: 4 }),
    ],
  })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  assert.equal(cmd.data.snapshot.index, 1)
  assert.equal(cmd.data.snapshot.trackKey, 'b')
  assert.equal(cmd.data.snapshot.state, 'playing')

  // 外部暂停（语音暂停，云端 status=2）：会话转为 paused，恢复走云端续播不重投流
  await waitFor(async () => (await app.getSession()).position > 0.5, { timeout: 2500, label: '播放推进' })
  const fetchesBeforePause = app.cloud.stats.streamFetches.length
  assert.ok((await app.api.xiaomi.operation('dev-a', 'pause')).ok)
  await waitFor(async () => (await app.getSession()).state === 'paused', { timeout: 2500, label: '检测到外部暂停' })
  const pausedPos = (await app.getSession()).position
  cmd = await app.command({ deviceId: 'dev-a', action: 'play' })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  await waitFor(async () => {
    const s = await app.getSession()
    return s.state === 'playing' && s.position >= pausedPos - 0.3 ? s : null
  }, { timeout: 2500, label: '外部暂停后恢复播放' })
  assert.equal(app.cloud.stats.streamFetches.length, fetchesBeforePause, '外部暂停后恢复不应重新投流')

  // 外部停止（语音“停止播放”，云端 status=0）：保留位置暂停，点播放重投偏移流
  await waitFor(async () => (await app.getSession()).position > 1, { timeout: 2500, label: '继续推进' })
  assert.ok((await app.api.xiaomi.operation('dev-a', 'stop')).ok)
  snap = await waitFor(async () => {
    const s = await app.getSession()
    return s.state === 'paused' && s.position > 0.5 ? s : null
  }, { timeout: 2500, label: '检测到外部停止' })
  const stoppedAt = snap.position
  cmd = await app.command({ deviceId: 'dev-a', action: 'play' })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  await waitFor(() => app.cloud.stats.streamFetches.length > fetchesBeforePause, { timeout: 2000, label: '停止后重新拉流' })
  await waitFor(async () => {
    const s = await app.getSession()
    return s.state === 'playing' && s.position >= stoppedAt - 0.5 ? s : null
  }, { timeout: 2500, label: '从外部停止位置续播' })
})

test('外部停止回归：小文件被桥接一次性缓冲读完时，中途外部停止不应被误判为播完', async (t) => {
  const app = await makeApp({
    mediaFiles: { '/p.mp3': { size: 64000, byteRate: 8000 } }, // 8 秒，整文件可被瞬间写入 socket 缓冲
    sessionOptions: { pollPlayingMs: 150, pollPausedMs: 150, verifyCastMs: 60, fastPollMs: 80 },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const res = await app.playSession({
    deviceId: 'dev-a',
    queue: [musicTrack(app.media, '/p.mp3', { key: 'p', duration: 8 })],
    index: 0,
    mode: 'loop',
    allowedHosts: HOSTS,
  })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  await waitFor(async () => ((await app.getSession()).position || 0) > 1.2, { timeout: 4000, label: '播放到 1.2s' })
  const fetchesBefore = app.cloud.stats.streamFetches.length
  assert.ok((await app.api.xiaomi.operation('dev-a', 'stop')).ok)
  const paused = await waitFor(async () => {
    const s = await app.getSession()
    return s.state === 'paused' && s.index === 0 ? s : null
  }, { timeout: 3000, label: '外部停止后进入 paused' })
  assert.ok(paused.position > 0.8 && paused.position < 5, `外部停止位置异常：${paused.position}`)
  await sleep(500)
  const after = await app.getSession()
  assert.equal(after.state, 'paused', '不应自动切歌或重新播放')
  assert.equal(after.index, 0)
  assert.equal(app.cloud.stats.streamFetches.length, fetchesBefore, '不应重新投流')
})

test('设备解析与健康接口：缓存为空时拉取设备清单、未知设备 400、在线状态', async (t) => {
  const app = await makeApp({
    mediaFiles: { '/a.mp3': { size: 16000 } },
    devices: [
      { id: 'dev-a', name: '客厅音箱', hardware: 'LX99', presence: 'online' },
      { id: 'dev-b', name: '卧室音箱', hardware: 'LX06', presence: 'offline' },
    ],
    deviceCache: [],
    sessionOptions: { pollPlayingMs: 150, verifyCastMs: 60, fastPollMs: 80 },
  })
  t.after(async () => { await app.close(); app.cleanup() })

  let res = await app.call('GET', '/api/health')
  assert.equal(res.status, 200)
  assert.equal(res.data.ok, true)
  assert.equal(res.data.loggedIn, true)
  assert.equal(res.data.version, '2.1.0')
  assert.ok(res.data.features.includes('session-v1'))
  assert.ok(res.data.features.includes('stream-v2'))
  assert.ok(res.data.features.includes('slice-ffmpeg'))

  // 设备缓存为空：会话按 deviceId 播放时应自动拉取设备清单
  res = await app.playSession({
    deviceId: 'dev-a',
    queue: [musicTrack(app.media, '/a.mp3', { key: 'a', duration: 2 })],
    index: 0,
    mode: 'loop',
    allowedHosts: HOSTS,
  })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.ok(app.cloud.stats.deviceListCalls >= 2, '应拉取过设备列表')
  assert.ok(app.store.state.deviceCache.length === 2)

  // 未知设备 400
  res = await app.playSession({
    deviceId: 'ghost',
    queue: [musicTrack(app.media, '/a.mp3', { key: 'a', duration: 2 })],
    index: 0,
    mode: 'loop',
    allowedHosts: HOSTS,
  })
  assert.equal(res.status, 400)
  assert.match(res.data.error, /不在桥接服务的设备清单中/)

  // 设备列表：默认走缓存，refresh=1 才请求云端；带在线状态
  const listBefore = app.cloud.stats.deviceListCalls
  res = await app.call('GET', '/api/devices')
  assert.equal(res.status, 200)
  assert.equal(app.cloud.stats.deviceListCalls, listBefore)
  assert.equal(res.data.loggedIn, true)
  assert.deepEqual(res.data.devices.map((d) => [d.id, d.online]), [['dev-a', true], ['dev-b', false]])
  res = await app.call('GET', '/api/devices?refresh=1')
  assert.equal(res.status, 200)
  assert.equal(app.cloud.stats.deviceListCalls, listBefore + 2)

  // 未传 deviceId 的会话查询 / 命令校验
  res = await app.call('GET', '/api/session')
  assert.equal(res.status, 400)
  res = await app.call('POST', '/api/session/command', { action: 'play' })
  assert.equal(res.status, 400)
  res = await app.call('POST', '/api/session/command', { deviceId: 'dev-a', action: 'unknown-action' })
  assert.equal(res.status, 400)
  assert.match(res.data.error, /不支持的操作/)
})

test('投流异常：音箱未起播宽限重试后进入 error，手动播放可恢复；自动切歌失败进入 connecting 并自动重试', async (t) => {
  const app = await makeApp({
    mediaFiles: { '/a.mp3': { size: 16000 }, '/b.mp3': { size: 16000 } },
    sessionOptions: {
      pollPlayingMs: 120,
      verifyCastMs: 50,
      fastPollMs: 40,
      graceMs: 300,
      backoffMs: [120, 200, 300],
    },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const dev = app.cloud.getDevice('dev-a')

  // 1) 投流指令成功但音箱没开始播放
  app.cloud.stats.ignorePlay = true
  let res = await app.playSession({
    deviceId: 'dev-a',
    queue: [
      musicTrack(app.media, '/a.mp3', { key: 'a', duration: 2 }),
      musicTrack(app.media, '/b.mp3', { key: 'b', duration: 2 }),
    ],
    index: 0,
    mode: 'loop',
    allowedHosts: HOSTS,
  })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  const errored = await waitFor(async () => {
    const s = await app.getSession()
    return s.state === 'error' ? s : null
  }, { timeout: 5000, label: '未起播进入 error' })
  assert.match(errored.error, /音箱未开始播放/)
  const playCallsAfterError = app.cloud.stats.ubusCalls.filter((c) => c.method === 'player_play_url').length
  assert.equal(playCallsAfterError, 2, '首次投流 + 宽限期后重试一次')

  // 音箱恢复后手动点播放
  app.cloud.stats.ignorePlay = false
  let cmd = await app.command({ deviceId: 'dev-a', action: 'play' })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  assert.equal(cmd.data.snapshot.state, 'playing')
  assert.equal(cmd.data.snapshot.error, '')
  await waitFor(async () => {
    const s = await app.getSession()
    return s.state === 'playing' && s.position > 0.3 ? s : null
  }, { timeout: 2500, label: '恢复后正常播放' })

  // 2) 自动切歌时投流失败：进入 connecting 并持续重试，恢复后自动接上下一首
  app.cloud.stats.failPlay = true
  const next = await waitFor(async () => {
    const s = await app.getSession()
    return s.state === 'connecting' && s.index === 1 ? s : null
  }, { timeout: 6000, label: '切歌失败进入 connecting' })
  assert.match(next.error, /自动播放下一首失败，正在重试/)
  assert.equal(next.trackKey, 'b')
  const retriesWhileDown = app.cloud.stats.ubusCalls.filter((c) => c.method === 'player_play_url').length
  await sleep(450)
  assert.ok(app.cloud.stats.ubusCalls.filter((c) => c.method === 'player_play_url').length > retriesWhileDown, '应自动重试投流')

  app.cloud.stats.failPlay = false
  const recovered = await waitFor(async () => {
    const s = await app.getSession()
    return s.state === 'playing' && s.index === 1 && s.error === '' ? s : null
  }, { timeout: 4000, label: '自动重试恢复播放' })
  assert.equal(recovered.trackKey, 'b')
  await waitFor(async () => {
    const s = await app.getSession()
    return s.position > 0.2 ? s : null
  }, { timeout: 2000, label: '恢复后位置推进' })
  assert.equal(dev.status, 1)
})

test('旧版降级接口契约：强制白名单、上游失败映射、秒单位状态与控制结果', async (t) => {
  const app = await makeApp({ mediaFiles: { '/legacy.mp3': { size: 16000 } } })
  t.after(async () => { await app.close(); app.cleanup() })
  const url = app.media.url('/legacy.mp3')

  // 未提供白名单必须 400，禁止空白名单回源任意内网
  let res = await app.call('POST', '/api/play', { url })
  assert.equal(res.status, 400, JSON.stringify(res.data))
  res = await app.call('POST', '/api/play', { url: 'http://169.254.169.254/latest/meta-data/', allowedHosts: ['169.254.169.254'] })
  assert.equal(res.status, 400, JSON.stringify(res.data))
  res = await app.call('POST', '/api/play', { url, allowedHosts: ['nas.example.com'] })
  assert.equal(res.status, 400, JSON.stringify(res.data))
  res = await app.call('POST', '/api/play', { url: app.media.url('/missing.mp3'), allowedHosts: HOSTS })
  assert.equal(res.status, 502, JSON.stringify(res.data))

  res = await app.call('POST', '/api/play', { url, allowedHosts: HOSTS, deviceIds: ['dev-a'] })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(res.data.ok, true)
  assert.ok(Array.isArray(res.data.results) && res.data.results[0].ok === true)
  assert.match(res.data.streamUrl, /\/api\/stream\?token=/)

  res = await app.call('GET', '/api/status?deviceId=dev-a')
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(res.data.ok, true)
  assert.ok([0, 1, 2].includes(res.data.status))
  assert.ok(res.data.position < 10000, 'position 应为秒单位')

  for (const path of ['/api/pause', '/api/resume', '/api/volume', '/api/stop']) {
    const ctrl = await app.call('POST', path, { deviceIds: ['dev-a'], volume: 42 })
    assert.equal(ctrl.status, 200, `${path}: ${JSON.stringify(ctrl.data)}`)
    assert.ok(Array.isArray(ctrl.data.results) && ctrl.data.results.every((r) => typeof r.ok === 'boolean'))
  }
})

test('安全加固：登录换票重定向拒绝外部主机、管理页 CSP 与非法 Host 拦截', async (t) => {
  let hit = 0
  const redirector = http.createServer((req, res) => {
    hit += 1
    res.writeHead(302, { Location: 'http://evil.example.com/steal' })
    res.end()
  })
  await new Promise((r) => redirector.listen(0, '127.0.0.1', r))
  t.after(() => new Promise((r) => redirector.close(r)))
  await assert.rejects(
    requestWithRedirects(`http://127.0.0.1:${redirector.address().port}/start`, {
      headers: { Cookie: 'passToken=secret' },
      allowedHosts: ['127.0.0.1'],
    }),
    /重定向目标主机不在小米域名白名单内/,
  )
  assert.equal(hit, 1)

  const app = await makeApp()
  t.after(async () => { await app.close(); app.cleanup() })
  const page = await fetch(`${app.base}/`)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-security-policy') || '', /frame-ancestors 'none'/)
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer')

  // 伪造 Host 头（含非法字符）时拒绝生成音箱拉流地址
  const bad = await new Promise((resolve) => {
    const body = JSON.stringify({ url: app.media.url('/x.mp3'), allowedHosts: HOSTS })
    const req = http.request(`${app.base}/api/play`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ADMIN}`,
        'X-Requested-With': 'zmusic-bridge',
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        Host: 'evil.com/path',
      },
    }, (res) => { res.resume(); resolve(res.statusCode) })
    req.on('error', () => resolve(0))
    req.end(body)
  })
  assert.ok([400, 403].includes(bad), `非法 Host 应被拒绝，实际 ${bad}`)
})

test('会话修复回归：重复 key 去重、定时分钟按剩余折算、用户命令撤销自动切歌重试', async (t) => {
  const app = await makeApp({
    mediaFiles: { '/a.mp3': { size: 16000 }, '/b.mp3': { size: 16000 } },
    sessionOptions: { pollPlayingMs: 120, verifyCastMs: 50, fastPollMs: 60, backoffMs: [200, 400, 800, 1000] },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const queue = [
    musicTrack(app.media, '/a.mp3', { key: 'dup', duration: 2, title: 'A' }),
    musicTrack(app.media, '/b.mp3', { key: 'dup', duration: 2, title: 'B' }),
  ]
  const started = await app.playSession({ deviceId: 'dev-a', queue, index: 1, mode: 'loop', allowedHosts: HOSTS })
  assert.equal(started.status, 200, JSON.stringify(started.data))
  assert.equal(started.data.snapshot.index, 1, '重复 key 不应把 index=1 跳回第一首')
  const sess = app.api.sessions.getSession('dev-a')
  assert.equal(new Set(sess.queue.map((q) => q.key)).size, 2, '队列 key 应去重')

  const timer = await app.command({ deviceId: 'dev-a', action: 'setTimer', type: 'minutes', minutes: 30, remainingSec: 1200 })
  assert.equal(timer.status, 200)
  assert.ok(Math.abs(timer.data.snapshot.timer.minutes - 20) <= 0.2, 'minutes 应按剩余秒数折算')
  await app.command({ deviceId: 'dev-a', action: 'clearTimer' })

  // 自动切歌失败进入 connecting 后，用户暂停必须撤销挂起的重试定时器
  app.cloud.stats.failPlay = true
  const connecting = await waitFor(async () => {
    const s = await app.getSession()
    return s.state === 'connecting' && s.index === 0 ? s : null
  }, { timeout: 6000, label: '切歌失败进入 connecting' })
  assert.ok(connecting.error)
  const pause = await app.command({ deviceId: 'dev-a', action: 'pause' })
  assert.equal(pause.status, 200, JSON.stringify(pause.data))
  assert.equal(app.api.sessions.getSession('dev-a')._advanceHandle, null, '用户暂停后不应残留自动切歌重试定时器')
  app.cloud.stats.failPlay = false
  const before = app.cloud.stats.ubusCalls.filter((c) => c.method === 'player_play_url').length
  await sleep(900)
  assert.equal(app.cloud.stats.ubusCalls.filter((c) => c.method === 'player_play_url').length, before, '暂停后旧重试定时器不得重新投流出声')
})
