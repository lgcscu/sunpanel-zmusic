import http from 'node:http'
import crypto from 'node:crypto'
import { URL } from 'node:url'
import { XiaomiClient } from './xiaomi.js'
import { StreamRegistry } from './stream.js'
import { SessionManager } from './session.js'
import { probeUrl } from './http.js'
import { hostAllowed, normalizeAllowedHosts } from './guard.js'
import {
  BRIDGE_FEATURES,
  AUTH_CACHE_TTL_MS,
  MAX_BODY_DRAIN_MS,
  MAX_BODY_DRAIN_BYTES,
} from './constants.js'

const BRIDGE_VERSION = '2.1.0'
const MAX_CONNECTIONS = 256
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
}

function isPrivateIp(ip = '') {
  const clean = String(ip).replace(/^::ffff:/, '')
  if (clean === '::1' || clean === '127.0.0.1') return true
  const v4 = clean.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 10 || a === 127) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    // 169.254.*（含云元数据 169.254.169.254）与 fe80:* 链路本地地址一律拒绝
    return false
  }
  return /^f[cd][0-9a-f]{2}:/i.test(clean)
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...SECURITY_HEADERS,
  })
  res.end(body)
}

function readBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    let done = false
    let drained = 0
    let drainTimer = null
    const chunks = []
    req.on('data', (c) => {
      if (done) {
        // 超限后只丢弃余量；超过时长/字节阈值即断开，防止超大请求体占满 socket 与 CPU
        drained += c.length
        if (drained > MAX_BODY_DRAIN_BYTES) req.destroy()
        return
      }
      size += c.length
      if (size > maxBytes) {
        done = true
        drainTimer = setTimeout(() => req.destroy(), MAX_BODY_DRAIN_MS)
        reject(Object.assign(new Error('请求体过大'), { status: 413 }))
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      if (drainTimer) clearTimeout(drainTimer)
      if (done) return
      done = true
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text ? JSON.parse(text) : {})
      } catch {
        resolve({})
      }
    })
    req.on('error', (err) => {
      if (drainTimer) clearTimeout(drainTimer)
      if (done) return
      done = true
      reject(err)
    })
  })
}

const ADMIN_PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>极音乐·小爱音箱桥接</title>
<style>body{font:14px/1.6 system-ui,sans-serif;max-width:640px;margin:32px auto;padding:0 16px;color:#222}section{background:#f7f8fa;border:1px solid #e3e6ec;border-radius:10px;padding:16px;margin-bottom:14px}button{padding:7px 14px;border:1px solid #c6ccd8;border-radius:6px;background:#fff;cursor:pointer}input{padding:7px 10px;border:1px solid #c6ccd8;border-radius:6px;width:100%;box-sizing:border-box}label{display:flex;gap:8px;align-items:center;margin:6px 0}img{max-width:220px}pre{white-space:pre-wrap;word-break:break-all;background:#fff;padding:8px;border-radius:6px}.hint{color:#6b7280;font-size:13px}</style></head><body>
<h2>极音乐 · 小爱音箱桥接服务</h2>
<p class="hint">本项目仅供学习交流，不保证长期稳定性，也不保证不触发小米账号风控；建议使用小号尝试，仅供个人自托管使用。</p>
<section id="auth"><h3>管理口令</h3><input id="token" type="password" placeholder="输入控制台打印的管理口令"><p><button onclick="saveToken()">保存并检测</button></p><pre id="authState"></pre></section>
<section id="login"><h3>小米账号（仅扫码，不保存密码）</h3><p><button onclick="getQr()">获取二维码</button> <button onclick="pollQr()">轮询扫码状态</button> <button onclick="logout()">退出登录</button></p><div id="qr"></div><pre id="loginState"></pre></section>
<section id="devices"><h3>设备</h3><p><button onclick="loadDevices(true)">刷新设备</button> <button onclick="saveDevices()">保存默认设备</button></p><div id="deviceList"></div><p class="hint">微应用设置页里也可以从同一份设备清单中选择音箱；未勾选时默认使用列表第一台。</p></section>
<section id="config"><h3>音箱拉流地址（跨网段时填写）</h3><input id="publicBase" placeholder="留空自动使用当前访问地址，如 http://192.168.1.10:8099"><p><button onclick="saveConfig()">保存</button></p><pre id="configState"></pre>
<h3 style="margin-top:16px">允许自签名证书的主机</h3><input id="insecureHosts" placeholder="例如 books.example.com,192.168.1.10（逗号分隔，留空表示全部校验证书）"><p><button onclick="saveInsecure()">保存</button></p><p class="hint">桥接回源默认校验 HTTPS 证书；媒体库使用自签名证书时才把主机名填到这里。</p></section>
<section id="test"><h3>投播自检</h3><input id="testUrl" placeholder="音箱可直连的音频 URL（如 http://192.168.x.x:port/...）"><p><button onclick="testPlay()">投送到所选设备</button></p><pre id="testState"></pre></section>
<script>
let adminToken = sessionStorage.getItem('bridgeToken') || '';
const $=id=>document.getElementById(id);
const show=(id,t)=>$(id).textContent=typeof t==='string'?t:JSON.stringify(t,null,2);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path, body){
  const h={'X-Requested-With':'zmusic-bridge'};
  if(adminToken) h['Authorization']='Bearer '+adminToken;
  if(body!==undefined) h['Content-Type']='application/json';
  const r=await fetch(path,{method:body===undefined?'GET':'POST',headers:h,body:body===undefined?undefined:JSON.stringify(body)});
  const d=await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(d.error||('HTTP '+r.status));
  return d;
}
function saveToken(){adminToken=$('token').value.trim();sessionStorage.setItem('bridgeToken',adminToken);check();}
let pollTimer=null,pollBusy=false;
function stopPoll(){if(pollTimer){clearTimeout(pollTimer);pollTimer=null;}}
function schedulePoll(){stopPoll();pollTimer=setTimeout(()=>{pollTimer=null;pollQr();},2000);}
async function getQr(){
  stopPoll();pollBusy=false;
  try{
    const d=await api('/api/login/qrcode',{});
    const src=d.qrcodeImage||(/^data:image\\//i.test(d.qrcodeUrl||'')?d.qrcodeUrl:'');
    $('qr').innerHTML='';
    if(src && /^data:image\\//i.test(src)){const img=document.createElement('img');img.src=src;img.alt='小米登录二维码';$('qr').appendChild(img);}
    show('loginState',src?('请用米家 App 扫码，扫码后会自动检测'+(d.loginUrl?'；也可在浏览器打开：'+d.loginUrl:'')):(('未取到二维码图片')+(d.loginUrl?'，可改用此链接登录：'+d.loginUrl:'')));
    if(src)schedulePoll();
  }catch(e){show('loginState',e.message);}
}
async function pollQr(){
  if(pollBusy)return;
  pollBusy=true;
  try{
    const d=await api('/api/login/qrcode/poll',{});
    show('loginState',d.message||'');
    if(d.state==='confirmed'){pollBusy=false;stopPoll();loadDevices(true);return;}
    if(d.state==='failed'||d.state==='expired'){pollBusy=false;stopPoll();return;}
  }catch(e){show('loginState',e.message);}
  pollBusy=false;
  schedulePoll();
}
async function logout(){stopPoll();pollBusy=false;$('qr').innerHTML='';try{await api('/api/login/logout',{});show('loginState','已退出并删除本地凭据');}catch(e){show('loginState',e.message);}}
async function loadDevices(refresh){
  try{
    const d=await api('/api/devices'+(refresh?'?refresh=1':''));
    const sel=new Set(d.selectedDeviceIds||[]);
    $('deviceList').innerHTML=d.devices.length?d.devices.map(x=>'<label><input type="checkbox" value="'+esc(x.id)+'"'+(sel.has(x.id)?' checked':'')+'> '+esc(x.name)+' ('+esc(x.hardware)+')'+(x.online===false?' · 离线':'')+'</label>').join(''):'<span class="hint">暂无设备，请先扫码登录</span>';
  }catch(e){show('authState',e.message);}
}
async function saveDevices(){try{const ids=[...$('deviceList').querySelectorAll('input:checked')].map(x=>x.value);await api('/api/devices/select',{deviceIds:ids});show('authState','已保存 '+ids.length+' 台默认设备');}catch(e){show('authState',e.message);}}
async function saveConfig(){try{await api('/api/config',{publicBaseUrl:$('publicBase').value.trim(),insecureHosts:$('insecureHosts').value.split(',').map(s=>s.trim()).filter(Boolean)});show('configState','已保存');}catch(e){show('configState',e.message);}}
async function saveInsecure(){try{await api('/api/config',{publicBaseUrl:$('publicBase').value.trim(),insecureHosts:$('insecureHosts').value.split(',').map(s=>s.trim()).filter(Boolean)});show('configState','已保存');}catch(e){show('configState',e.message);}}
async function testPlay(){try{const url=$('testUrl').value.trim();const h=new URL(url).hostname;const d=await api('/api/play',{url,allowedHosts:[h]});show('testState',d);}catch(e){show('testState',e.message);}}
async function check(){try{const d=await api('/api/health');show('authState',{ok:true,loggedIn:d.loggedIn,features:d.features});const c=await api('/api/config');$('publicBase').value=c.publicBaseUrl||'';$('insecureHosts').value=(c.insecureHosts||[]).join(',');if(d.loggedIn)loadDevices(false);}catch(e){show('authState','鉴权失败：'+e.message);}}
</script></body></html>`

export function createServer({ store, options = {} }) {
  const xiaomi = new XiaomiClient(store, options.xiaomi || {})
  const streams = new StreamRegistry(store, options.stream || {})
  const sessions = new SessionManager({ store, xiaomi, streams }, options.session || {})

  const authGuard = new Map()
  const authCache = new Map()
  const digest = (s) => crypto.createHash('sha256').update(String(s || '')).digest('hex')
  function isAuthBlocked(ip) {
    const rec = authGuard.get(ip)
    if (!rec) return false
    if (rec.until && rec.until > Date.now()) return true
    if (rec.until && rec.until <= Date.now()) {
      authGuard.delete(ip)
      return false
    }
    return false
  }
  function noteAuthFailure(ip) {
    const now = Date.now()
    let rec = authGuard.get(ip)
    if (!rec || now - rec.firstAt > 5 * 60 * 1000) rec = { count: 0, firstAt: now, until: 0 }
    rec.count += 1
    if (rec.count >= 10) rec.until = now + 5 * 60 * 1000
    authGuard.set(ip, rec)
  }

  // 旧版 /api/play 兼容：强制提供允许的媒体库主机白名单，禁止空白名单回源任意内网
  function resolveLegacyHosts(url, body) {
    return normalizeAllowedHosts(body && body.allowedHosts)
  }

  function verifyAuth(ip, token) {
    const key = `${digest(ip)}|${digest(token)}|${digest(store.state.adminHash)}`
    if ((authCache.get(key) || 0) > Date.now()) return Promise.resolve(true)
    return store.verifyAdminTokenAsync(token).then((ok) => {
      if (ok) {
        if (authCache.size > 2000) {
          const now = Date.now()
          for (const [k, until] of authCache) if (until <= now) authCache.delete(k)
        }
        authCache.set(key, Date.now() + AUTH_CACHE_TTL_MS)
      }
      return ok
    })
  }

  async function handle(req, res) {
    const ip = req.socket.remoteAddress || ''
    if (!isPrivateIp(ip)) {
      sendJson(res, 403, { error: '仅允许局域网访问' })
      return
    }
    const parsed = new URL(req.url, 'http://localhost')
    const pathname = parsed.pathname
    const method = req.method || 'GET'

    if (pathname === '/api/stream') {
      if (method !== 'GET' && method !== 'HEAD') {
        sendJson(res, 405, { error: '不支持的方法' })
        return
      }
      if (!store.allow(`stream:${ip}`, 600, 60_000)) {
        sendJson(res, 429, { error: '请求过于频繁' })
        return
      }
      await streams.proxy(req, res, parsed.searchParams.get('token'))
      return
    }

    if (pathname === '/') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        ...SECURITY_HEADERS,
      })
      res.end(ADMIN_PAGE)
      return
    }

    if (isAuthBlocked(ip)) {
      sendJson(res, 429, { error: '口令错误次数过多，请 5 分钟后再试' })
      return
    }
    const authHeader = String(req.headers.authorization || '')
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : String(req.headers['x-admin-token'] || '')
    if (!(await verifyAuth(ip, token))) {
      noteAuthFailure(ip)
      sendJson(res, 401, { error: '管理口令无效，请查看服务启动日志' })
      return
    }
    authGuard.delete(ip)
    if (method === 'POST' && String(req.headers['x-requested-with'] || '') !== 'zmusic-bridge') {
      sendJson(res, 403, { error: '缺少请求来源标识' })
      return
    }
    if (!store.allow(`api:${ip}`, 600, 60_000)) {
      sendJson(res, 429, { error: '请求过于频繁' })
      return
    }

    let body = {}
    if (method === 'POST') {
      const limit = pathname === '/api/session/play' || pathname === '/api/session/command' ? 512 * 1024 : 64 * 1024
      try {
        body = await readBody(req, limit)
      } catch (err) {
        sendJson(res, err.status || 400, { error: err?.message || '请求体无效' })
        return
      }
    }

    try {
      if (pathname === '/api/health' && method === 'GET') {
        const sliceReady = await streams.canSlice()
        sendJson(res, 200, {
          ok: true,
          loggedIn: store.hasXiaomiToken(),
          features: sliceReady ? BRIDGE_FEATURES : BRIDGE_FEATURES.filter((f) => f !== 'slice-ffmpeg'),
          version: BRIDGE_VERSION,
        })
        return
      }
      if (pathname === '/api/login/qrcode' && method === 'POST') {
        const qr = await xiaomi.getQRCode()
        if (!qr) {
          sendJson(res, 502, { error: '获取二维码失败，请确认容器可访问 account.xiaomi.com' })
          return
        }
        sendJson(res, 200, qr)
        return
      }
      if (pathname === '/api/login/qrcode/poll' && method === 'POST') {
        sendJson(res, 200, await xiaomi.pollQRCode())
        return
      }
      if (pathname === '/api/login/logout' && method === 'POST') {
        xiaomi.logout()
        sendJson(res, 200, { ok: true })
        return
      }
      if (pathname === '/api/devices' && method === 'GET') {
        const refresh = parsed.searchParams.get('refresh') === '1'
        let devices = store.state.deviceCache
        if (refresh || !Array.isArray(devices)) {
          devices = await xiaomi.getDeviceList()
          store.state.deviceCache = devices
          store.persistState()
        }
        const withOnline = (Array.isArray(devices) ? devices : []).map((d) => ({
          ...d,
          online: d.online !== undefined ? Boolean(d.online) : String(d.presence || '').toLowerCase() === 'online',
        }))
        sendJson(res, 200, {
          devices: withOnline,
          selectedDeviceIds: store.state.selectedDeviceIds || [],
          loggedIn: store.hasXiaomiToken(),
        })
        return
      }
      if (pathname === '/api/devices/select' && method === 'POST') {
        const ids = (Array.isArray(body.deviceIds) ? body.deviceIds : []).map(String).slice(0, 16)
        store.state.selectedDeviceIds = ids
        store.persistState()
        sendJson(res, 200, { ok: true, selectedDeviceIds: ids })
        return
      }
      if (pathname === '/api/config' && method === 'GET') {
        sendJson(res, 200, {
          publicBaseUrl: store.state.publicBaseUrl || '',
          disabledModels: store.state.disabledModels || [],
          insecureHosts: store.insecureHosts(),
        })
        return
      }
      if (pathname === '/api/config' && method === 'POST') {
        if (body.publicBaseUrl !== undefined) {
          store.state.publicBaseUrl = String(body.publicBaseUrl || '').trim().replace(/\/+$/, '')
        }
        if (Array.isArray(body.disabledModels)) {
          store.state.disabledModels = body.disabledModels.map(String).slice(0, 32)
        }
        if (Array.isArray(body.insecureHosts)) {
          store.state.insecureHosts = normalizeAllowedHosts(body.insecureHosts)
        }
        store.persistState()
        sendJson(res, 200, { ok: true })
        return
      }
      if (pathname === '/api/session/play' && method === 'POST') {
        const snapshot = await sessions.startSession(body, { baseUrl: baseUrlFor(req) })
        sendJson(res, 200, { ok: true, snapshot })
        return
      }
      if (pathname === '/api/session/command' && method === 'POST') {
        const deviceId = String(body.deviceId || '')
        if (!deviceId) {
          sendJson(res, 400, { error: '缺少 deviceId' })
          return
        }
        const snapshot = await sessions.command(deviceId, body)
        sendJson(res, 200, { ok: true, snapshot })
        return
      }
      if (pathname === '/api/session' && method === 'GET') {
        const deviceId = String(parsed.searchParams.get('deviceId') || '')
        if (!deviceId) {
          sendJson(res, 400, { error: '缺少 deviceId' })
          return
        }
        sendJson(res, 200, { ok: true, snapshot: sessions.snapshotFor(deviceId) })
        return
      }
      if (pathname === '/api/play' && method === 'POST') {
        const url = String(body.url || '').trim()
        if (!/^https?:\/\//i.test(url) || url.length > 4096) {
          sendJson(res, 400, { error: '音频地址无效' })
          return
        }
        const targetIds = resolveDevices(store, body.deviceIds)
        if (!targetIds.length) {
          sendJson(res, 400, { error: '未选择音箱设备' })
          return
        }
        const base = String(store.state.publicBaseUrl || '').replace(/\/+$/, '') || baseUrlFor(req)
        const allowedHosts = resolveLegacyHosts(url, body)
        if (!hostAllowed(url, allowedHosts)) {
          sendJson(res, 400, { error: '音频地址不在媒体库主机白名单中' })
          return
        }
        let upstreamHost = ''
        try {
          const parsedUpstream = new URL(url)
          upstreamHost = `${parsedUpstream.protocol}//${parsedUpstream.host}${parsedUpstream.pathname}`
        } catch {
          sendJson(res, 400, { error: '音频地址无效' })
          return
        }
        const insecureHosts = store.insecureHosts()
        const host = new URL(url).hostname.toLowerCase()
        const insecure = insecureHosts.includes(host)
        const probe = await probeUrl(url, {
          headers: body.headers || {},
          insecureTLS: insecure,
          validateHost: (u) => hostAllowed(u, allowedHosts),
          allowedHosts,
        })
        console.log(`[play] target=${upstreamHost} devices=${targetIds.join(',')} probe=${probe.ok ? 'ok' : 'fail'} status=${probe.status ?? '-'} error=${probe.error || '-'} type=${probe.contentType || '-'}`)
        if (!probe.ok) {
          const error = probe.status
            ? `音频源返回 HTTP ${probe.status}（${upstreamHost}），请检查媒体库地址、账号或该曲目是否可播放`
            : `桥接服务无法访问音频源 ${upstreamHost}（${probe.error || '网络错误'}），请确认 NAS 能访问该地址`
          sendJson(res, 502, { error })
          return
        }
        const contentType = String(probe.contentType || '').toLowerCase()
        const isAudio = !contentType
          || /^(audio|video)\//.test(contentType)
          || contentType.includes('octet-stream')
          || contentType.includes('mpegurl')
        if (!isAudio) {
          sendJson(res, 502, {
            error: `音频源返回的不是音频内容（${contentType}，${upstreamHost}），请检查媒体库地址、账号或曲目是否存在`,
          })
          return
        }
        const entry = streams.createEntry(url, body.headers || {}, { allowedHosts, insecureTLS: insecure })
        const streamUrl = `${base}/api/stream?token=${encodeURIComponent(entry.token)}`
        const results = []
        for (const deviceId of targetIds) {
          const dev = (store.state.deviceCache || []).find((d) => d.id === deviceId)
          try {
            const r = await xiaomi.playUrl(deviceId, streamUrl, dev?.hardware || '', {
              audioId: body.audioId ? String(body.audioId) : '',
              keepLight: Boolean(body.keepLight),
              disabledModels: store.state.disabledModels || [],
              forceUrlMode: Boolean(body.forceUrlMode),
            })
            results.push({ deviceId, ok: r.ok, via: r.via, error: r.error })
          } catch (err) {
            results.push({ deviceId, ok: false, error: err?.message || '投播失败' })
          }
        }
        console.log(`[play] results=${JSON.stringify(results)}`)
        const ok = results.some((r) => r.ok)
        sendJson(res, ok ? 200 : 502, { ok, streamUrl, results, error: ok ? undefined : (results[0]?.error || '投播失败') })
        return
      }
      if (['/api/pause', '/api/resume', '/api/stop', '/api/volume'].includes(pathname) && method === 'POST') {
        const targetIds = resolveDevices(store, body.deviceIds)
        if (!targetIds.length) {
          sendJson(res, 400, { error: '未选择音箱设备' })
          return
        }
        const results = []
        for (const deviceId of targetIds) {
          const dev = (store.state.deviceCache || []).find((d) => d.id === deviceId)
          try {
            let r
            if (pathname === '/api/pause') r = await xiaomi.pauseVerified(deviceId, dev?.hardware || '', { disabledModels: store.state.disabledModels || [] })
            else if (pathname === '/api/volume') r = await xiaomi.setVolume(deviceId, body.volume)
            else r = await xiaomi.operation(deviceId, pathname === '/api/resume' ? 'play' : 'stop')
            results.push({ deviceId, ok: r?.ok !== false && r?.state !== 'failed', ...r })
          } catch (err) {
            results.push({ deviceId, ok: false, error: err?.message || '控制失败' })
          }
        }
        sendJson(res, 200, { ok: results.some((r) => r.ok), results })
        return
      }
      if (pathname === '/api/status' && method === 'GET') {
        const deviceId = String(parsed.searchParams.get('deviceId') || '')
        if (!deviceId) {
          sendJson(res, 400, { error: '缺少 deviceId' })
          return
        }
        const raw = await xiaomi.getPlayerStatus(deviceId)
        sendJson(res, 200, { ok: true, ...xiaomi.parseStatusInfo(raw) })
        return
      }
      sendJson(res, 404, { error: '未找到接口' })
    } catch (err) {
      const msg = String(err?.message || '服务异常')
      const status = err?.status || ((/登录态|尚未登录|请重新扫码/.test(msg) && !/未登录小米/.test(msg)) ? 401 : 502)
      sendJson(res, status, { error: msg })
    }
  }

  function baseUrlFor(req) {
    const configured = String(store.state.publicBaseUrl || '').trim().replace(/\/+$/, '')
    if (configured) return configured
    const host = String(req.headers.host || '').replace(/^0\.0\.0\.0/, '127.0.0.1')
    if (!host || host.length > 128 || !/^[a-z0-9.\-[\]:]+(:\d{1,5})?$/i.test(host) || host.includes('..')) {
      throw Object.assign(new Error('请求 Host 头无效，请在桥接管理页设置「音箱拉流地址」'), { status: 400 })
    }
    return `http://${host}`
  }

  let activeConnections = 0
  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: '服务异常' })
      else res.destroy()
    })
  })
  server.on('connection', (socket) => {
    activeConnections += 1
    if (activeConnections > MAX_CONNECTIONS) {
      socket.destroy()
      return
    }
    socket.on('close', () => { activeConnections = Math.max(0, activeConnections - 1) })
  })
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    sessions.close()
    streams.close()
  }
  server.on('close', dispose)
  return { server, xiaomi, streams, sessions, dispose }
}

function resolveDevices(store, requested) {
  if (Array.isArray(requested) && requested.length) return requested.map(String).slice(0, 16)
  if (Array.isArray(store.state.selectedDeviceIds) && store.state.selectedDeviceIds.length) {
    return store.state.selectedDeviceIds.map(String)
  }
  const cache = Array.isArray(store.state.deviceCache) ? store.state.deviceCache : []
  if (cache.length) return [String(cache[0].id)]
  return []
}
