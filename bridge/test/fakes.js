// 测试与长跑用的假媒体源、假小米云（含模拟音箱拉流与播放状态）
import http from 'node:http'
import { URL } from 'node:url'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 假媒体源：按配置提供支持 Range 的音频文件，记录所有回源请求
 * files: { '/audio/a.mp3': { size, byteRate, ignoreRange?, requireAuth?, statusCode? } }
 */
export async function startMedia(files = {}) {
  const configs = new Map()
  for (const [p, cfg] of Object.entries(files)) {
    const size = Number(cfg.size) || 0
    const buffer = Buffer.alloc(size)
    if (cfg.pattern) {
      for (let i = 0; i < size; i += 1) buffer[i] = (i * 31 + 7) & 0xff
    }
    configs.set(p, {
      size,
      byteRate: Number(cfg.byteRate) || 8000,
      ignoreRange: Boolean(cfg.ignoreRange),
      requireAuth: cfg.requireAuth || '',
      statusCode: cfg.statusCode || 0,
      ...cfg,
      buffer,
    })
  }
  const requests = []
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost')
    const cfg = configs.get(u.pathname)
    requests.push({ path: u.pathname, method: req.method, range: req.headers.range || '', auth: req.headers.authorization || '', at: Date.now() })
    if (!cfg) {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('not found')
      return
    }
    if (cfg.statusCode) {
      res.writeHead(cfg.statusCode, { 'Content-Type': 'text/plain' })
      res.end('error')
      return
    }
    if (cfg.requireAuth && req.headers.authorization !== cfg.requireAuth) {
      res.writeHead(401, { 'Content-Type': 'text/plain' })
      res.end('unauthorized')
      return
    }
    const total = cfg.buffer.length
    const range = String(req.headers.range || '')
    const m = /^bytes=(\d*)-(\d*)$/.exec(range)
    let start = 0
    let end = total - 1
    let partial = false
    if (m && !cfg.ignoreRange) {
      if (m[1] === '' && m[2] !== '') {
        start = Math.max(0, total - Number(m[2]))
      } else {
        start = m[1] === '' ? 0 : Number(m[1])
        end = m[2] === '' ? total - 1 : Math.min(Number(m[2]), total - 1)
      }
      if (start >= total || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` })
        res.end()
        return
      }
      partial = true
    }
    const body = cfg.buffer.subarray(start, end + 1)
    const headers = {
      'Content-Type': cfg.contentType || 'audio/mpeg',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(body.length),
    }
    if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${total}`
    res.writeHead(partial ? 206 : 200, headers)
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    res.end(body)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}`
  return {
    port,
    base,
    requests,
    url: (p) => `${base}${p}`,
    resetRequests: () => { requests.length = 0 },
    close: () => new Promise((r) => {
      server.closeAllConnections?.()
      server.close(() => r())
    }),
  }
}

/**
 * 假小米云：实现 ubus 指令、设备列表、模拟音箱拉流与播放状态。
 * devices: [{ id, name, hardware, byteRate }]
 * 播放时假音箱会真实请求桥接的 /api/stream 并按 byteRate 节流读取，用来验证长连接、切片与重连。
 */
export async function startCloud({ devices = [], account = true } = {}) {
  const devs = new Map()
  for (const d of devices) {
    devs.set(String(d.id), {
      id: String(d.id),
      name: d.name || d.id,
      hardware: d.hardware || 'LX99',
      model: d.model || '',
      presence: d.presence || 'online',
      byteRate: Number(d.byteRate) || 8000,
      status: 0, // 0 停止 1 播放 2 暂停
      basePos: 0,
      resumeAt: 0,
      duration: 0,
      url: '',
      gen: 0,
      vol: 50,
      totalBytes: 0,
      endedCount: 0,
      streamEnded: false,
      pendingResume: false,
      readerTimer: null,
      endTimer: null,
      _req: null,
      _res: null,
      _resumeTimer: null,
      _posTimer: null,
    })
  }
  const stats = {
    ubusCalls: [],
    deviceListCalls: 0,
    serviceLoginCalls: 0,
    issuedServiceTokens: 0,
    forcedError: null, // { from, until } 时间窗内 ubus 返回 500
    currentServiceToken: 'svc-initial',
    requireExactToken: false,
    failAccount: false,
    redirectCalls: 0,
    failRedirect: false,
    ignorePlay: false, // 投流指令返回成功但音箱不开始播放（模拟设备未起播）
    failPlay: false, // 投流指令直接返回失败（模拟投流失败）
    lastRangeSeen: [],
    streamFetches: [],
  }

  function currentPos(dev) {
    if (dev.status === 1 && dev.resumeAt) {
      const p = dev.basePos + (Date.now() - dev.resumeAt) / 1000
      return dev.duration > 0 ? Math.min(p, dev.duration) : p
    }
    return dev.basePos
  }

  function refreshEnd(dev) {
    if (dev.status !== 1) return
    if (dev.duration > 0 && currentPos(dev) >= dev.duration - 0.001) {
      // 模拟「播完位置归零」的机型
      dev.status = 0
      dev.basePos = 0
      dev.resumeAt = 0
      dev.streamEnded = true
      dev.endedCount += 1
      abortReader(dev)
    }
  }

  function abortReader(dev) {
    dev.gen += 1
    if (dev._resumeTimer) clearTimeout(dev._resumeTimer)
    dev._resumeTimer = null
    if (dev.endTimer) clearTimeout(dev.endTimer)
    dev.endTimer = null
    try {
      dev._res?.destroy()
    } catch {
      // ignore
    }
    try {
      dev._req?.destroy()
    } catch {
      // ignore
    }
    dev._res = null
    dev._req = null
    dev.pendingResume = false
  }

  function startPlay(dev, url) {
    abortReader(dev)
    dev.url = url
    dev.status = 1
    dev.basePos = 0
    dev.resumeAt = Date.now()
    dev.duration = 0
    dev.totalBytes = 0
    dev.streamEnded = false
    dev.pendingResume = false
    const gen = dev.gen
    let bytes = 0
    let parsed
    try {
      parsed = new URL(url)
    } catch {
      return
    }
    const req = http.get(parsed, (res) => {
      if (gen !== dev.gen) {
        res.destroy()
        return
      }
      const len = Number(res.headers['content-length']) || 0
      dev.totalBytes = len
      dev.duration = len > 0 ? len / dev.byteRate : 0
      stats.streamFetches.push({ device: dev.id, url, status: res.statusCode, length: len, range: '', at: Date.now() })
      dev._res = res
      const pace = () => {
        if (gen !== dev.gen) return
        if (res.readableEnded || res.destroyed) return
        res.resume()
      }
      res.on('data', (chunk) => {
        if (gen !== dev.gen) return
        bytes += chunk.length
        res.pause()
        const wait = Math.max(10, Math.round((chunk.length / dev.byteRate) * 1000))
        dev._resumeTimer = setTimeout(() => {
          if (gen !== dev.gen) return
          if (dev.status === 1) pace()
          else dev.pendingResume = true
        }, wait)
      })
      res.on('end', () => {
        if (gen !== dev.gen) return
        dev.streamEnded = true
        // 分块传输没有 Content-Length：按实收字节与 byteRate 估算播放时长，模拟真实音箱播完上报
        if (!(dev.duration > 0) && dev.byteRate > 0 && bytes > 0) dev.duration = bytes / dev.byteRate
      })
    })
    dev._req = req
    req.on('error', () => {})
  }

  // 统一用 http 即可（桥接流地址为 http）
  function opPlay(dev) {
    if (dev.status === 1) return
    if (dev.status === 2 && dev.url) {
      dev.status = 1
      dev.resumeAt = Date.now()
      dev.basePos = currentPos(dev)
    }
  }

  function pauseDev(dev) {
    if (dev.status !== 1) return
    dev.basePos = currentPos(dev)
    dev.status = 2
    dev.resumeAt = 0
  }

  function stopDev(dev) {
    abortReader(dev)
    dev.status = 0
    dev.basePos = 0
    dev.resumeAt = 0
    dev.duration = 0
    dev.url = ''
  }

  function handleUbus(deviceId, method, message) {
    const dev = devs.get(String(deviceId))
    if (!dev) return { code: 1, message: 'device not found' }
    stats.ubusCalls.push({ deviceId: dev.id, method, at: Date.now() })
    if (stats.forcedError) {
      const now = Date.now()
      if (now >= stats.forcedError.from && now < stats.forcedError.until) {
        return { httpStatus: 500 }
      }
    }
    if (method === 'player_play_url') {
      if (stats.failPlay) return { code: 1, message: 'play rejected' }
      if (stats.ignorePlay) return { code: 0, data: { code: 0 } }
      startPlay(dev, String(message.url || ''))
      return { code: 0, data: { code: 0 } }
    }
    if (method === 'player_play_music') {
      if (stats.failPlay) return { code: 1, message: 'play rejected' }
      if (stats.ignorePlay) return { code: 0, data: { code: 0 } }
      let url = ''
      try {
        const music = JSON.parse(String(message.music || '{}'))
        url = music?.payload?.audio_items?.[0]?.stream?.url || ''
      } catch {
        url = ''
      }
      startPlay(dev, url)
      return { code: 0, data: { code: 0 } }
    }
    if (method === 'player_play_operation') {
      const action = String(message.action || '')
      if (action === 'play') opPlay(dev)
      else if (action === 'pause') pauseDev(dev)
      else if (action === 'stop') stopDev(dev)
      if (action === 'play' && dev.status === 1 && dev.pendingResume) {
        dev.pendingResume = false
        try {
          dev._res?.resume()
        } catch {
          // ignore
        }
      }
      return { code: 0, data: { code: 0 } }
    }
    if (method === 'player_set_volume') {
      dev.vol = Number(message.volume) || 0
      return { code: 0, data: { code: 0 } }
    }
    if (method === 'player_get_play_status') {
      refreshEnd(dev)
      return {
        code: 0,
        data: {
          status: dev.status,
          position: currentPos(dev),
          duration: dev.duration,
          volume: dev.vol,
          play_song_detail: { position: currentPos(dev), duration: dev.duration, volume: dev.vol },
        },
      }
    }
    return { code: 0, data: { code: 0 } }
  }

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost')
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      const send = (status, data, headers = {}) => {
        const body = typeof data === 'string' ? data : JSON.stringify(data)
        res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers })
        res.end(body)
      }
      if (u.pathname === '/remote/ubus' && req.method === 'POST') {
        const form = new URLSearchParams(raw)
        const deviceId = form.get('deviceId') || ''
        const method = form.get('method') || ''
        let message = {}
        try {
          message = JSON.parse(form.get('message') || '{}')
        } catch {
          message = {}
        }
        // Cookie 中的 serviceToken 校验
        const cookie = String(req.headers.cookie || '')
        const tokenMatch = /serviceToken=([^;]+)/.exec(cookie)
        const token = tokenMatch ? tokenMatch[1] : ''
        if (stats.requireExactToken && token !== stats.currentServiceToken) {
          send(401, { code: 401, message: 'token expired' })
          return
        }
        const out = handleUbus(deviceId, method, message)
        if (out.httpStatus) {
          send(out.httpStatus, { code: 500, message: 'injected error' })
          return
        }
        send(200, out)
        return
      }
      if (u.pathname === '/admin/v2/device_list' && req.method === 'GET') {
        const cookie = String(req.headers.cookie || '')
        const tokenMatch = /serviceToken=([^;]+)/.exec(cookie)
        const token = tokenMatch ? tokenMatch[1] : ''
        if (stats.requireExactToken && token !== stats.currentServiceToken) {
          send(401, { code: 401, message: 'token expired' })
          return
        }
        stats.deviceListCalls += 1
        const master = u.searchParams.get('master') || '0'
        const data = master === '0' ? Array.from(devs.values()).map((d) => ({
          deviceID: d.id,
          name: d.name,
          hardware: d.hardware,
          model: d.model,
          presence: d.presence,
        })) : []
        send(200, { code: 0, data })
        return
      }
      if (u.pathname === '/pass/serviceLogin' && req.method === 'GET') {
        stats.serviceLoginCalls += 1
        if (stats.failAccount) {
          send(500, { code: 500, message: 'account error injected' })
          return
        }
        const sid = u.searchParams.get('sid') || ''
        const cookie = String(req.headers.cookie || '')
        if (sid === 'mijia') {
          // 扫码第一步：返回 _sign / qs / callback
          const payload = { code: 0, _sign: 'sign', qs: 'qs', callback: 'cb' }
          send(200, `&&&START&&&${JSON.stringify(payload)}`)
          return
        }
        if (sid === 'micoapi') {
          // exchangeServiceToken：返回 location / ssecurity / nonce
          if (!/passToken=/.test(cookie)) {
            send(200, JSON.stringify({ code: 70016, message: 'bad cookie' }))
            return
          }
          const payload = {
            code: 0,
            location: `${base}/redirect?sid=${sid}`,
            ssecurity: 'ssec',
            nonce: 1234567890,
            userId: 'user-1',
          }
          send(200, `&&&START&&&${JSON.stringify(payload)}`)
          return
        }
        send(200, `&&&START&&&${JSON.stringify({ code: 0, _sign: 's', qs: 'q', callback: 'c' })}`)
        return
      }
      if (u.pathname === '/longPolling/loginUrl') {
        const payload = {
          code: 0,
          lp: `${base}/longPolling/poll`,
          qr: `${base}/qr.png`,
          loginUrl: `${base}/login`,
        }
        send(200, `&&&START&&&${JSON.stringify(payload)}`)
        return
      }
      if (u.pathname === '/redirect') {
        stats.redirectCalls += 1
        if (stats.failRedirect) {
          send(500, { code: 500, message: 'redirect error injected' })
          return
        }
        stats.issuedServiceTokens += 1
        const token = `svc-${stats.issuedServiceTokens}`
        stats.currentServiceToken = token
        const body = JSON.stringify({ ok: true })
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Set-Cookie': `serviceToken=${token}; Path=/; HttpOnly`,
          'Content-Length': Buffer.byteLength(body),
        })
        res.end(body)
        return
      }
      send(404, { code: 404, message: 'not found' })
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}`
  return {
    port,
    base,
    devices: devs,
    stats,
    getDevice: (id) => devs.get(String(id)),
    setForcedError: (fromMs, untilMs) => {
      stats.forcedError = { from: Date.now() + fromMs, until: Date.now() + untilMs }
    },
    clearForcedError: () => { stats.forcedError = null },
    close: async () => {
      for (const dev of devs.values()) abortReader(dev)
      server.closeAllConnections?.()
      await new Promise((r) => server.close(() => r()))
    },
  }
}
