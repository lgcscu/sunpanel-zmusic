import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeApp, musicTrack, sleep, waitFor } from './app-helper.js'

const HOSTS = ['127.0.0.1']

function chapters(media, file, parts, total) {
  return parts.map(([start, end, title], i) => ({
    key: `ch-${i}`,
    title: title || `第 ${i + 1} 章`,
    artist: '作者',
    url: `${media.base}${file}`,
    headers: {},
    duration: end - start,
    startAt: start,
    endAt: end,
    totalDuration: total,
    audioId: '',
  }))
}

test('歌单自动连播、循环回绕与播完位置归零兜底', async (t) => {
  const app = await makeApp({
    mediaFiles: {
      '/a.mp3': { size: 16000 },
      '/b.mp3': { size: 16000 },
    },
    sessionOptions: { pollPlayingMs: 150, verifyCastMs: 60, fastPollMs: 80 },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const queue = [
    musicTrack(app.media, '/a.mp3', { key: 'a', duration: 2, title: 'A' }),
    musicTrack(app.media, '/b.mp3', { key: 'b', duration: 2, title: 'B' }),
  ]
  const res = await app.playSession({ deviceId: 'dev-a', queue, index: 0, mode: 'loop', allowedHosts: HOSTS, volume: 60 })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(res.data.snapshot.state, 'playing')
  assert.equal(res.data.snapshot.index, 0)

  const second = await waitFor(async () => {
    const s = await app.getSession()
    return s && s.index === 1 && s.state === 'playing' ? s : null
  }, { timeout: 9000, label: '自动切到第二首' })
  assert.equal(second.trackKey, 'b')
  assert.equal(second.queueLength, 2)

  await waitFor(async () => {
    const s = await app.getSession()
    return s && s.position > 0.25 ? s : null
  }, { timeout: 2000, label: '第二首开始推进' })

  const wrapped = await waitFor(async () => {
    const s = await app.getSession()
    return s && s.index === 0 && s.state === 'playing' ? s : null
  }, { timeout: 10000, label: '循环回第一首' })
  assert.equal(wrapped.trackKey, 'a')
  const dev = app.cloud.getDevice('dev-a')
  assert.ok(dev.endedCount >= 2, `假音箱播完次数应≥2，实际 ${dev.endedCount}`)
  const playCalls = app.cloud.stats.ubusCalls.filter((c) => c.method === 'player_play_url' && c.deviceId === 'dev-a')
  assert.ok(playCalls.length >= 3, `投流次数应≥3，实际 ${playCalls.length}`)
  const fetches = await waitFor(() => {
    const list = app.cloud.stats.streamFetches.filter((f) => f.device === 'dev-a')
    return list.length >= 3 ? list : null
  }, { timeout: 3000, label: '三次完整拉流记录' })
  assert.ok(
    fetches.every((f) => f.status === 200 && f.length === 16000),
    `拉流记录异常：${JSON.stringify(fetches)}`,
  )
})

test('单曲循环：播完重投当前曲目', async (t) => {
  const app = await makeApp({
    mediaFiles: { '/s.mp3': { size: 12000 } },
    sessionOptions: { pollPlayingMs: 150, verifyCastMs: 60, fastPollMs: 80 },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const queue = [
    musicTrack(app.media, '/s.mp3', { key: 's', duration: 1.5, title: 'S' }),
    musicTrack(app.media, '/s.mp3', { key: 's2', duration: 1.5, title: 'S2' }),
  ]
  const res = await app.playSession({ deviceId: 'dev-a', queue, index: 0, mode: 'loop', allowedHosts: HOSTS })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  const modeRes = await app.command({ deviceId: 'dev-a', action: 'setMode', mode: 'single' })
  assert.equal(modeRes.data.snapshot.mode, 'single')
  const dev = app.cloud.getDevice('dev-a')
  await waitFor(() => dev.endedCount >= 1, { timeout: 4000, label: '第一次播完' })
  await waitFor(async () => {
    const s = await app.getSession()
    return s && s.index === 0 && s.state === 'playing' ? s : null
  }, { timeout: 2000, label: '重新播放同一首' })
  await waitFor(() => dev.endedCount >= 2, { timeout: 4000, label: '第二次播完' })
  const s = await app.getSession()
  assert.equal(s.index, 0)
  assert.equal(s.trackKey, 's')
  assert.equal(s.state, 'playing')
})

test('暂停与恢复：普通机型云端续播、需停止机型重投偏移流', async (t) => {
  const app = await makeApp({
    mediaFiles: { '/p.mp3': { size: 48000 } },
    devices: [
      { id: 'dev-a', name: '客厅音箱', hardware: 'LX99', byteRate: 8000 },
      { id: 'dev-b', name: '卧室音箱', hardware: 'LX06', byteRate: 8000 },
    ],
    sessionOptions: { pollPlayingMs: 200, verifyCastMs: 60, fastPollMs: 80 },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const makeQueue = () => [musicTrack(app.media, '/p.mp3', { key: 'p', duration: 6, title: 'P' })]

  // 普通机型：pause 真正暂停，play 走云端续播
  let res = await app.playSession({ deviceId: 'dev-a', queue: makeQueue(), index: 0, mode: 'loop', allowedHosts: HOSTS })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  await waitFor(async () => ((await app.getSession('dev-a')).position || 0) > 0.5, { timeout: 2500, label: 'dev-a 播放推进' })
  const pauseRes = await app.command({ deviceId: 'dev-a', action: 'pause' })
  assert.equal(pauseRes.status, 200, JSON.stringify(pauseRes.data))
  const paused = pauseRes.data.snapshot
  assert.equal(paused.state, 'paused')
  assert.ok(paused.position > 0.3 && paused.position < 2.5, `暂停位置异常：${paused.position}`)
  assert.ok(Math.abs(paused.position - app.cloud.getDevice('dev-a').basePos) < 0.4, '暂停位置应与云端一致')
  await sleep(450)
  const stillPaused = await app.getSession('dev-a')
  assert.ok(Math.abs(stillPaused.position - paused.position) < 0.15, '暂停后位置不应继续前进')
  assert.equal(app.cloud.getDevice('dev-a').status, 2)
  const playRes = await app.command({ deviceId: 'dev-a', action: 'play' })
  assert.equal(playRes.status, 200, JSON.stringify(playRes.data))
  await waitFor(async () => {
    const s = await app.getSession('dev-a')
    return s.state === 'playing' && s.position >= paused.position - 0.3 ? s : null
  }, { timeout: 3000, label: 'dev-a 从暂停位置继续' })
  const resumed = await app.getSession('dev-a')
  assert.ok(resumed.position < paused.position + 2, '续播不应从头开始')

  // 需停止机型：pauseVerified 走 stop，play 必须重新投递带偏移的流
  res = await app.playSession({ deviceId: 'dev-b', queue: makeQueue(), index: 0, mode: 'loop', allowedHosts: HOSTS })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  await waitFor(async () => ((await app.getSession('dev-b')).position || 0) > 0.5, { timeout: 2500, label: 'dev-b 播放推进' })
  const pauseB = await app.command({ deviceId: 'dev-b', action: 'pause' })
  assert.equal(pauseB.status, 200, JSON.stringify(pauseB.data))
  assert.equal(pauseB.data.snapshot.state, 'paused')
  const posB = pauseB.data.snapshot.position
  assert.ok(posB > 0.3 && posB < 2.5, `dev-b 暂停位置异常：${posB}`)
  assert.equal(app.cloud.getDevice('dev-b').status, 0, 'LX06 暂停应发送 stop')
  const fetchesBefore = app.cloud.stats.streamFetches.filter((f) => f.device === 'dev-b').length
  const playB = await app.command({ deviceId: 'dev-b', action: 'play' })
  assert.equal(playB.status, 200, JSON.stringify(playB.data))
  await waitFor(() => app.cloud.stats.streamFetches.filter((f) => f.device === 'dev-b').length > fetchesBefore, { timeout: 2000, label: 'dev-b 重新拉流' })
  await waitFor(async () => {
    const s = await app.getSession('dev-b')
    return s.state === 'playing' && s.position >= posB - 0.4 ? s : null
  }, { timeout: 3000, label: 'dev-b 从偏移继续' })
  const resumedB = await app.getSession('dev-b')
  assert.ok(resumedB.position < posB + 2, `重投后位置应接近暂停位置：${resumedB.position} vs ${posB}`)
})

test('有声书单文件多章节：切片起点、章节内拖动、跨章快退快进、暂停后定位', async (t) => {
  const app = await makeApp({
    mediaFiles: { '/book.m4b': { size: 96000 } },
    sessionOptions: { pollPlayingMs: 200, verifyCastMs: 60, fastPollMs: 80 },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const queue = chapters(app.media, '/book.m4b', [[0, 4, '第一章'], [4, 8, '第二章'], [8, 12, '第三章']], 12)
  const ffCalls = app.ffmpeg.state.calls
  const waitSlice = (pred, label) => waitFor(() => {
    const call = ffCalls.at(-1)
    return call && call.url === app.media.url('/book.m4b') && pred(call) ? call : null
  }, { timeout: 2500, label })
  const res = await app.playSession({ deviceId: 'dev-a', queue, index: 1, mode: 'loop', startAt: 1, allowedHosts: HOSTS })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(res.data.snapshot.index, 1)
  assert.equal(res.data.snapshot.sliceMode, 'ffmpeg')
  assert.ok(Math.abs(res.data.snapshot.streamStart - 1) < 0.05, `流起点应接近 1：${res.data.snapshot.streamStart}`)
  assert.ok(Math.abs(res.data.snapshot.position - 1) < 0.3, `起始位置应接近 1：${res.data.snapshot.position}`)
  // 第二章从整本书 4s 开始，起点 1s -> -ss 5.000 -t 3.000
  await waitSlice((c) => Math.abs(c.start - 5) < 0.1 && Math.abs(c.len - 3) < 0.1, '第二章按需切片（-ss 5 -t 3）')

  // 章内绝对定位到 0.5 秒 -> -ss 4.500 -t 3.500
  let cmd = await app.command({ deviceId: 'dev-a', action: 'seek', position: 0.5 })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  assert.ok(Math.abs(cmd.data.snapshot.position - 0.5) < 0.2)
  await waitSlice((c) => Math.abs(c.start - 4.5) < 0.1 && Math.abs(c.len - 3.5) < 0.1, '章内拖动切片（-ss 4.5 -t 3.5）')

  // 快退 1 秒：从第二章 0.5 秒跨到第一章 3.5 秒
  cmd = await app.command({ deviceId: 'dev-a', action: 'seekRelative', delta: -1 })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  assert.equal(cmd.data.snapshot.index, 0)
  assert.ok(Math.abs(cmd.data.snapshot.position - 3.5) < 0.25, `跨章快退位置异常：${cmd.data.snapshot.position}`)
  // 相对跳转基于“当前推算位置”，等待期间播放仍在推进，所以起点允许 ±0.45s 误差；第一章在 4s 结束
  await waitSlice((c) => Math.abs(c.start - 3.5) < 0.45 && Math.abs(c.len - (4 - c.start)) < 0.1, '第一章尾段切片（-ss≈3.5 -t≈0.5）')

  // 快进 1 秒：回到第二章 0.5 秒
  cmd = await app.command({ deviceId: 'dev-a', action: 'seekRelative', delta: 1 })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  assert.equal(cmd.data.snapshot.index, 1)
  // 相对跳转的起点包含命令执行前流逝的播放时间，并行跑测试时可能有几百毫秒误差
  assert.ok(Math.abs(cmd.data.snapshot.position - 0.5) < 0.85, `跨章快进位置异常：${cmd.data.snapshot.position}`)
  await waitFor(() => ffCalls.filter((c) => c.url === app.media.url('/book.m4b')).length >= 4, { timeout: 1500, label: '跨章快进重新切片' })

  // 暂停后拖动：只保存位置，不重投流；点播放从新位置投流
  cmd = await app.command({ deviceId: 'dev-a', action: 'pause' })
  assert.equal(cmd.data.snapshot.state, 'paused')
  const playBeforePausedSeek = app.cloud.stats.ubusCalls.filter((c) => c.method === 'player_play_url').length
  const ffBeforePausedSeek = ffCalls.length
  cmd = await app.command({ deviceId: 'dev-a', action: 'seek', position: 1.2 })
  assert.equal(cmd.data.snapshot.state, 'paused')
  assert.ok(Math.abs(cmd.data.snapshot.position - 1.2) < 0.05)
  assert.equal(app.cloud.stats.ubusCalls.filter((c) => c.method === 'player_play_url').length, playBeforePausedSeek)
  assert.equal(ffCalls.length, ffBeforePausedSeek, '暂停中拖动不应启动切片')
  cmd = await app.command({ deviceId: 'dev-a', action: 'play' })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  assert.equal(cmd.data.snapshot.state, 'playing')
  assert.ok(Math.abs(cmd.data.snapshot.position - 1.2) < 0.4, `暂停拖动后播放位置异常：${cmd.data.snapshot.position}`)
  await waitSlice((c) => Math.abs(c.start - 5.2) < 0.15 && Math.abs(c.len - 2.8) < 0.15, '暂停拖动后从 5.2s 切片')

  // 继续播完第二章后自动进入第三章（8s -> 12s）
  await waitFor(async () => {
    const s = await app.getSession()
    return s && s.index === 2 && s.state === 'playing' ? s : null
  }, { timeout: 6000, label: '自动进入第三章' })
  await waitSlice((c) => Math.abs(c.start - 8) < 0.05 && Math.abs(c.len - 4) < 0.05, '第三章切片（-ss 8 -t 4）')
})

test('无 ffmpeg 的旧桥接/降级环境：中途投放退化为从头播放且快照标明 sliceMode=none', async (t) => {
  const app = await makeApp({
    mediaFiles: { '/book.m4b': { size: 96000 } },
    streamOptions: { ffmpegOptions: { version: false } },
    sessionOptions: { pollPlayingMs: 200, verifyCastMs: 60, fastPollMs: 80 },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const queue = chapters(app.media, '/book.m4b', [[0, 4, '第一章'], [4, 8, '第二章']], 12)
  const res = await app.playSession({ deviceId: 'dev-a', queue, index: 1, mode: 'loop', startAt: 1, allowedHosts: HOSTS })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(res.data.snapshot.sliceMode, 'none')
  assert.equal(res.data.snapshot.streamStart, 0)
  assert.ok(res.data.snapshot.position < 0.3, `降级后应从头开始：${res.data.snapshot.position}`)
  assert.ok(Math.abs(res.data.snapshot.position - (await app.getSession()).position) < 5)
  assert.equal(app.ffmpeg.state.calls.length, 0, '无 ffmpeg 不应尝试切片')
  // 音箱拿到的是整文件原码
  await waitFor(() => app.cloud.stats.streamFetches.length >= 1, { timeout: 2000, label: '音箱拉流' })
  const fetchInfo = app.cloud.stats.streamFetches.at(-1)
  assert.equal(fetchInfo.status, 200)
  assert.equal(fetchInfo.length, 96000)
  assert.equal(app.media.requests.some((r) => {
    const m = /^bytes=(\d+)-(\d+)$/.exec(r.range || '')
    return m && Number(m[2]) > 1
  }), false, '不应再按字节范围切片回源')
})

test('定时停止：分钟、按曲目数、指定时刻，均由桥接执行', async (t) => {
  const app = await makeApp({
    mediaFiles: {
      '/t.mp3': { size: 64000 },
      '/x.mp3': { size: 9600 },
      '/y.mp3': { size: 9600 },
    },
    sessionOptions: { pollPlayingMs: 150, verifyCastMs: 60, fastPollMs: 80 },
  })
  t.after(async () => { await app.close(); app.cleanup() })

  // 分钟定时
  let res = await app.playSession({
    deviceId: 'dev-a',
    queue: [musicTrack(app.media, '/t.mp3', { key: 't', duration: 8 })],
    index: 0,
    mode: 'loop',
    allowedHosts: HOSTS,
  })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  let cmd = await app.command({ deviceId: 'dev-a', action: 'setTimer', type: 'minutes', minutes: 0.02, remainingSec: 1 })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  assert.equal(cmd.data.snapshot.timer.type, 'minutes')
  await waitFor(async () => {
    const s = await app.getSession()
    return s.state === 'paused' && !s.timer ? s : null
  }, { timeout: 4000, label: '分钟定时到点暂停' })
  const afterMinutes = await app.getSession()
  assert.ok(afterMinutes.position > 0.5 && afterMinutes.position < 3.5, `定时暂停位置异常：${afterMinutes.position}`)
  assert.notEqual(app.cloud.getDevice('dev-a').status, 1)

  // 按曲目定时：播完当前曲目后停在结尾，不切下一首
  const tracks = [
    musicTrack(app.media, '/x.mp3', { key: 'x', duration: 1.2, title: 'X' }),
    musicTrack(app.media, '/y.mp3', { key: 'y', duration: 1.2, title: 'Y' }),
  ]
  res = await app.playSession({ deviceId: 'dev-a', queue: tracks, index: 0, mode: 'loop', allowedHosts: HOSTS })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  cmd = await app.command({ deviceId: 'dev-a', action: 'setTimer', type: 'tracks', tracksLeft: 1 })
  assert.equal(cmd.data.snapshot.timer.tracksLeft, 1)
  const stoppedByTracks = await waitFor(async () => {
    const s = await app.getSession()
    return s.state === 'paused' && !s.timer ? s : null
  }, { timeout: 4500, label: '按曲目定时到点暂停' })
  assert.equal(stoppedByTracks.index, 0)
  assert.ok(stoppedByTracks.position >= 1.1, `应停在曲目结尾：${stoppedByTracks.position}`)
  // 再点播放从头重播该曲
  cmd = await app.command({ deviceId: 'dev-a', action: 'play' })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  assert.equal(cmd.data.snapshot.state, 'playing')
  await sleep(250)
  const replayed = await app.getSession()
  assert.equal(replayed.index, 0)
  assert.ok(replayed.position < 1.1, `重播应从开头开始：${replayed.position}`)

  // 指定时刻定时（用 remainingSec 触发）
  cmd = await app.command({ deviceId: 'dev-a', action: 'setTimer', type: 'clock', clock: '23:59', remainingSec: 1 })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  assert.equal(cmd.data.snapshot.timer.type, 'clock')
  await waitFor(async () => {
    const s = await app.getSession()
    return s.state === 'paused' && !s.timer ? s : null
  }, { timeout: 4000, label: '时刻定时到点暂停' })
})

test('桥接重启：会话恢复为已中断不自动出声，点播放从保存位置续播；定时保留', async (t) => {
  const app = await makeApp({
    mediaFiles: { '/r.mp3': { size: 64000 } },
    sessionOptions: { pollPlayingMs: 200, verifyCastMs: 60, fastPollMs: 80 },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const queue = [musicTrack(app.media, '/r.mp3', { key: 'r', duration: 8 })]
  let res = await app.playSession({ deviceId: 'dev-a', queue, index: 0, mode: 'loop', allowedHosts: HOSTS })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  await waitFor(async () => ((await app.getSession()).position || 0) > 0.6, { timeout: 2500, label: '播放推进' })
  const beforeRestart = await app.getSession()
  await app.restartServer()

  const restored = await app.getSession()
  assert.equal(restored.state, 'interrupted')
  assert.equal(restored.interrupted, true)
  assert.ok(Math.abs(restored.position - beforeRestart.position) < 0.5, `恢复位置偏差过大：${restored.position} vs ${beforeRestart.position}`)
  const playCallsAfterRestart = app.cloud.stats.ubusCalls.filter((c) => c.method === 'player_play_url').length
  await sleep(400)
  assert.equal(app.cloud.stats.ubusCalls.filter((c) => c.method === 'player_play_url').length, playCallsAfterRestart, '重启后不应自动出声')
  assert.equal((await app.getSession()).state, 'interrupted', '重启后保持中断状态等待用户操作')

  const playRes = await app.command({ deviceId: 'dev-a', action: 'play' })
  assert.equal(playRes.status, 200, JSON.stringify(playRes.data))
  assert.equal(playRes.data.snapshot.state, 'playing')
  assert.ok(playRes.data.snapshot.position >= restored.position - 0.3, `应从保存位置继续：${playRes.data.snapshot.position} vs ${restored.position}`)
  await sleep(300)
  const resumed = await app.getSession()
  assert.equal(resumed.state, 'playing')
  assert.ok(resumed.position > restored.position - 0.5 && resumed.position < restored.position + 2)

  // 设置分钟定时后再次重启：定时仍生效，点播放后到点停止
  let cmd = await app.command({ deviceId: 'dev-a', action: 'setTimer', type: 'minutes', minutes: 0.03, remainingSec: 1.5 })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  await app.restartServer()
  const afterSecondRestart = await app.getSession()
  assert.equal(afterSecondRestart.state, 'interrupted')
  assert.ok(afterSecondRestart.timer && afterSecondRestart.timer.active, '重启后定时应保留')
  cmd = await app.command({ deviceId: 'dev-a', action: 'play' })
  assert.equal(cmd.status, 200, JSON.stringify(cmd.data))
  await waitFor(async () => {
    const s = await app.getSession()
    return s.state === 'paused' && !s.timer ? s : null
  }, { timeout: 5000, label: '重启后的定时到点暂停' })
})

test('小米云故障：退避重试、不中断播放，恢复后补齐播放状态并自动切歌', async (t) => {
  const app = await makeApp({
    mediaFiles: {
      '/o1.mp3': { size: 16000 },
      '/o2.mp3': { size: 16000 },
    },
    sessionOptions: {
      pollPlayingMs: 150,
      verifyCastMs: 60,
      fastPollMs: 80,
      backoffMs: [120, 200, 300, 400],
    },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const queue = [
    musicTrack(app.media, '/o1.mp3', { key: 'o1', duration: 2, title: 'O1' }),
    musicTrack(app.media, '/o2.mp3', { key: 'o2', duration: 2, title: 'O2' }),
  ]
  const res = await app.playSession({ deviceId: 'dev-a', queue, index: 0, mode: 'loop', allowedHosts: HOSTS })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  await sleep(250)
  const failFrom = Date.now()
  app.cloud.setForcedError(0, 2300)
  const warned = await waitFor(async () => {
    const s = await app.getSession()
    return s && s.warning ? s : null
  }, { timeout: 2500, label: '出现重试提示' })
  assert.match(warned.warning, /小米云暂时不可用/)
  assert.equal(warned.state, 'playing', '云端故障不应改变本地播放状态')
  // 故障窗口内状态查询次数应受退避限制
  const recovered = await waitFor(async () => {
    const s = await app.getSession()
    return s && s.index === 1 && s.state === 'playing' && !s.warning ? s : null
  }, { timeout: 7000, label: '云恢复后自动切歌' })
  assert.equal(recovered.trackKey, 'o2')
  const statusCallsInWindow = app.cloud.stats.ubusCalls.filter((c) => c.method === 'player_get_play_status' && c.at >= failFrom && c.at < failFrom + 2300)
  assert.ok(statusCallsInWindow.length <= 10, `故障期间状态查询次数过多：${statusCallsInWindow.length}`)
})

test('会话参数校验、主机白名单与队列同步', async (t) => {
  const app = await makeApp({
    mediaFiles: {
      '/a.mp3': { size: 16000 },
      '/b.mp3': { size: 16000 },
    },
    sessionOptions: { pollPlayingMs: 200, verifyCastMs: 60, fastPollMs: 80 },
  })
  t.after(async () => { await app.close(); app.cleanup() })
  const a = musicTrack(app.media, '/a.mp3', { key: 'a', duration: 2, title: 'A' })
  const b = musicTrack(app.media, '/b.mp3', { key: 'b', duration: 2, title: 'B' })

  let res = await app.playSession({ deviceId: 'dev-a', queue: [a], index: 0, mode: 'loop' })
  assert.equal(res.status, 400)
  res = await app.playSession({ deviceId: 'dev-a', queue: [a], index: 0, mode: 'loop', allowedHosts: ['other.example'] })
  assert.equal(res.status, 400)
  res = await app.playSession({ deviceId: 'nope', queue: [a], index: 0, mode: 'loop', allowedHosts: HOSTS })
  assert.equal(res.status, 400)
  const metadata = { ...a, key: 'meta', url: 'http://169.254.169.254/latest/meta-data/' }
  res = await app.playSession({ deviceId: 'dev-a', queue: [metadata], index: 0, mode: 'loop', allowedHosts: ['169.254.169.254'] })
  assert.equal(res.status, 400)
  res = await app.playSession({ deviceId: 'dev-a', queue: [], index: 0, mode: 'loop', allowedHosts: HOSTS })
  assert.equal(res.status, 400)

  res = await app.playSession({ deviceId: 'dev-a', queue: [a, b], index: 0, mode: 'loop', allowedHosts: HOSTS })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(res.data.snapshot.trackKey, 'a')
  const sync = await app.command({ deviceId: 'dev-a', action: 'setQueue', queue: [b, a], index: 0, allowedHosts: HOSTS })
  assert.equal(sync.status, 200, JSON.stringify(sync.data))
  assert.equal(sync.data.snapshot.index, 1)
  assert.equal(sync.data.snapshot.trackKey, 'a')
  const unknown = await app.command({ deviceId: 'dev-a', action: 'nope' })
  assert.equal(unknown.status, 400)
  const noSession = await app.command({ deviceId: 'ghost', action: 'pause' })
  assert.equal(noSession.status, 400)
})
