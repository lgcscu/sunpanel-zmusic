import http from 'node:http'
import { URL } from 'node:url'
import { XiaomiClient } from './xiaomi.js'
import { StreamRegistry } from './stream.js'
import { probeUrl } from './http.js'
import { safeEqual } from './store.js'

function isPrivateIp(ip = '') {
  const clean = String(ip).replace(/^::ffff:/, '')
  if (clean === '::1' || clean === '127.0.0.1') return true
  const v4 = clean.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 10 || a === 127) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 169 && b === 254) return true
    return false
  }
  return /^f[cd][0-9a-f]{2}:/i.test(clean) || /^fe80:/i.test(clean)
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

function readBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > maxBytes) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text ? JSON.parse(text) : {})
      } catch {
        resolve({})
      }
    })
    req.on('error', reject)
  })
}

function cookiesOf(req) {
  const out = {}
  for (const part of String(req.headers.cookie || '').split(';')) {
    const pos = part.indexOf('=')
    if (pos > 0) out[part.slice(0, pos).trim()] = part.slice(pos + 1).trim()
  }
  return out
}

const ADMIN_PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>极音乐·小爱音箱桥接</title>
<style>body{font:14px/1.6 system-ui,sans-serif;max-width:640px;margin:32px auto;padding:0 16px;color:#222}section{background:#f7f8fa;border:1px solid #e3e6ec;border-radius:10px;padding:16px;margin-bottom:14px}button{padding:7px 14px;border:1px solid #c6ccd8;border-radius:6px;background:#fff;cursor:pointer}input{padding:7px 10px;border:1px solid #c6ccd8;border-radius:6px;width:100%;box-sizing:border-box}label{display:flex;gap:8px;align-items:center;margin:6px 0}img{max-width:220px}pre{white-space:pre-wrap;word-break:break-all;background:#fff;padding:8px;border-radius:6px}</style></head><body>
<h2>极音乐 · 小爱音箱桥接服务</h2>
<section id="auth"><h3>管理口令</h3><input id="token" type="password" placeholder="输入控制台打印的管理口令"><p><button onclick="saveToken()">保存并检测</button></p><pre id="authState"></pre></section>
<section id="login"><h3>小米账号（仅扫码，不保存密码）</h3><p><button onclick="getQr()">获取二维码</button> <button onclick="pollQr()">轮询扫码状态</button> <button onclick="logout()">退出登录</button></p><div id="qr"></div><pre id="loginState"></pre></section>
<section id="devices"><h3>设备选择</h3><p><button onclick="loadDevices(true)">刷新设备</button> <button onclick="saveDevices()">保存所选</button></p><div id="deviceList"></div></section>
<section id="config"><h3>音箱拉流地址（跨网段时填写）</h3><input id="publicBase" placeholder="留空自动使用当前访问地址，如 http://192.168.1.10:8099"><p><button onclick="saveConfig()">保存</button></p><pre id="configState"></pre></section>
<section id="test"><h3>投播自检</h3><input id="testUrl" placeholder="音箱可直连的音频 URL（如 http://192.168.x.x:port/...）"><p><button onclick="testPlay()">投送到所选设备</button></p><pre id="testState"></pre></section>
<script>
let adminToken = sessionStorage.getItem('bridgeToken') || '';
const $=id=>document.getElementById(id);
const show=(id,t)=>$(id).textContent=typeof t==='string'?t:JSON.stringify(t,null,2);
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
    const src=d.qrcodeImage||(/^data:image\//i.test(d.qrcodeUrl||'')?d.qrcodeUrl:'');
    $('qr').innerHTML=src?'<img src="'+src+'" alt="小米登录二维码">':'';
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
async function loadDevices(refresh){try{const d=await api('/api/devices'+(refresh?'?refresh=1':''));const sel=new Set(d.selectedDeviceIds||[]);$('deviceList').innerHTML=d.devices.map(x=>'<label><input type="checkbox" value="'+x.id+'"'+(sel.has(x.id)?' checked':'')+'> '+x.name+' ('+x.hardware+')</label>').join('')||'暂无设备，请先扫码登录';}catch(e){show('authState',e.message);}}
async function saveDevices(){try{const ids=[...$('deviceList').querySelectorAll('input:checked')].map(x=>x.value);await api('/api/devices/select',{deviceIds:ids});show('deviceList','已保存 '+ids.length+' 台设备');}catch(e){show('deviceList',e.message);}}
async function saveConfig(){try{await api('/api/config',{publicBaseUrl:$('publicBase').value.trim()});show('configState','已保存');}catch(e){show('configState',e.message);}}
async function testPlay(){try{const d=await api('/api/play',{url:$('testUrl').value.trim()});show('testState',d);}catch(e){show('testState',e.message);}}
async function check(){try{const d=await api('/api/health');show('authState',{ok:true,loggedIn:d.loggedIn});const c=await api('/api/config');$('publicBase').value=c.publicBaseUrl||'';if(d.loggedIn)loadDevices(false);}catch(e){show('authState','鉴权失败：'+e.message);}}
</script></body></html>`

export function createServer({ store }) {
  const xiaomi = new XiaomiClient(store)
  const streams = new StreamRegistry(store.state.secret)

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
      if (!store.allow(`stream:${ip}`, 240, 60_000)) {
        sendJson(res, 429, { error: '请求过于频繁' })
        return
      }
      await streams.proxy(req, res, parsed.searchParams.get('token'))
      return
    }

    if (pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(ADMIN_PAGE)
      return
    }

    const cookie = cookiesOf(req)
    const authHeader = String(req.headers.authorization || '')
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : String(req.headers['x-admin-token'] || '')
    const authorized = store.verifyAdminToken(token) || store.verifySession(cookie.zmusic_session)
    if (!authorized) {
      sendJson(res, 401, { error: '管理口令无效，请查看服务启动日志' })
      return
    }
    if (method === 'POST' && String(req.headers['x-requested-with'] || '') !== 'zmusic-bridge') {
      sendJson(res, 403, { error: '缺少请求来源标识' })
      return
    }
    if (!store.allow(`api:${ip}`, 180, 60_000)) {
      sendJson(res, 429, { error: '请求过于频繁' })
      return
    }

    let body = {}
    if (method === 'POST') body = await readBody(req)

    try {
      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, { ok: true, loggedIn: store.hasXiaomiToken() })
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
        const devices = parsed.searchParams.get('refresh') === '1' || !store.state.deviceCache
          ? await xiaomi.getDeviceList()
          : store.state.deviceCache
        store.state.deviceCache = devices
        store.persistState()
        sendJson(res, 200, { devices, selectedDeviceIds: store.state.selectedDeviceIds || [] })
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
        })
        return
      }
      if (pathname === '/api/config' && method === 'POST') {
        store.state.publicBaseUrl = String(body.publicBaseUrl || '').trim().replace(/\/+$/, '')
        store.state.disabledModels = (Array.isArray(body.disabledModels) ? body.disabledModels : []).map(String).slice(0, 32)
        store.persistState()
        sendJson(res, 200, { ok: true })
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
        const base = String(store.state.publicBaseUrl || '').replace(/\/+$/, '')
          || `http://${String(req.headers.host || '').replace(/^0\.0\.0\.0/, '127.0.0.1')}`
        // 先由桥接服务探测音频源：源不可达/鉴权失败时直接给出明确原因，避免音箱只回一句「请检查网络」
        let upstreamHost = ''
        try {
          const parsedUpstream = new URL(url)
          upstreamHost = `${parsedUpstream.protocol}//${parsedUpstream.host}${parsedUpstream.pathname}`
        } catch {
          sendJson(res, 400, { error: '音频地址无效' })
          return
        }
        const probe = await probeUrl(url, { headers: body.headers || {}, insecureTLS: true })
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
        const streamUrl = `${base}/api/stream?token=${encodeURIComponent(streams.create(url, body.headers))}`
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
            results.push({ deviceId, ...r })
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
      sendJson(res, msg.includes('登录') ? 401 : 502, { error: msg })
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: '服务异常' })
      else res.destroy()
    })
  })
  return { server, xiaomi, streams }
}

function resolveDevices(store, requested) {
  if (Array.isArray(requested) && requested.length) return requested.map(String).slice(0, 16)
  return Array.isArray(store.state.selectedDeviceIds) ? store.state.selectedDeviceIds.map(String) : []
}
