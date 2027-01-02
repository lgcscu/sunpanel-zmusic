/**
 * 小爱音箱投放（合规网络透传层）
 *
 * 微应用只通过 Sun-Panel 的 api.network.request 调用用户自部署的 NAS 桥接服务，
 * 不接触小米账号凭据，不使用禁用 API；扫码登录与 MiNA 指令全部由桥接服务承担。
 */

import { getStreamUrl } from './subsonic.js';
import { absSongStreamUrl } from './audiobookshelf.js';

export function normalizeSpeaker(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: Boolean(value.enabled),
    bridgeUrl: String(value.bridgeUrl || '').trim().replace(/\/+$/, ''),
    bridgeToken: String(value.bridgeToken || '').trim(),
    deviceId: String(value.deviceId || '').trim(),
  };
}

export function hasSpeakerBridge(speaker) {
  const s = normalizeSpeaker(speaker);
  return Boolean(s.enabled && /^https?:\/\//i.test(s.bridgeUrl) && s.bridgeToken);
}

function bridgeBase(speaker) {
  return normalizeSpeaker(speaker).bridgeUrl;
}

const BLOCKED_BRIDGE_HOSTS = new Set(['169.254.169.254', '169.254.170.2', '100.100.100.200', 'metadata.google.internal']);
let bridgeAllowedHosts = [];

/** 由应用启动时注入网络白名单（ZMUSIC_HOSTS / networkDomains），用于限制管理口令外发范围 */
export function setBridgeAllowedHosts(hosts) {
  bridgeAllowedHosts = Array.isArray(hosts)
    ? hosts.filter((h) => typeof h === 'string' && h.trim()).map((h) => h.trim().toLowerCase().split(':')[0])
    : [];
}

function isPrivateBridgeHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1') return true;
  const v4 = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return /^f[cd][0-9a-f]{2}:/i.test(h);
}

/** 发送管理口令前校验目标：拒绝元数据地址、公网明文 HTTP、非白名单主机 */
export function validateBridgeTarget(speaker) {
  const s = normalizeSpeaker(speaker);
  let u;
  try {
    u = new URL(s.bridgeUrl);
  } catch {
    throw new Error('桥接服务地址无效');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('桥接服务地址仅支持 http/https');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || BLOCKED_BRIDGE_HOSTS.has(host)) throw new Error('桥接服务地址被安全策略拦截');
  if (bridgeAllowedHosts.length && !bridgeAllowedHosts.includes(host)) {
    throw new Error('桥接服务主机不在应用网络白名单中，请检查 ZMUSIC_HOSTS 配置');
  }
  if (u.protocol === 'http:' && !isPrivateBridgeHost(host)) {
    throw new Error('管理口令不允许通过公网明文 HTTP 发送，请使用 HTTPS 或内网桥接地址');
  }
  return u;
}

function unwrap(payload) {
  let body = payload;
  if (body && typeof body === 'object' && body.data !== undefined && !('ok' in body)) body = body.data;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      throw new Error('桥接服务返回了非 JSON 内容');
    }
  }
  if (!body || typeof body !== 'object') throw new Error('桥接服务响应异常');
  return body;
}

/** 统一调用桥接服务；写接口附带 X-Requested-With 防盗用标识 */
export async function speakerCall(api, speaker, path, options = {}) {
  const { method = 'GET', body = null } = options;
  const s = normalizeSpeaker(speaker);
  if (!/^https?:\/\//i.test(s.bridgeUrl)) throw new Error('请先填写小爱音箱桥接服务地址');
  if (!s.bridgeToken) throw new Error('请先填写桥接服务管理口令');
  validateBridgeTarget(s);
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${s.bridgeToken}`,
    'X-Requested-With': 'zmusic-bridge',
  };
  let payload;
  try {
    payload = await api.network.request({
      request: {
        targetUrl: `${bridgeBase(s)}${path}`,
        method,
        headers: body === null ? headers : { ...headers, 'Content-Type': 'application/json' },
        ...(body === null ? {} : { body: JSON.stringify(body) }),
      },
    });
  } catch (err) {
    throw new Error(`无法连接桥接服务：${err?.message || '网络异常'}`);
  }
  const data = unwrap(payload);
  if (data.error) throw new Error(String(data.error));
  return data;
}

export async function speakerHealth(api, speaker) {
  return speakerCall(api, speaker, '/api/health');
}

/** 桥接服务是否支持会话引擎（/api/session/*）；旧版桥接仅支持单曲 /api/play */
export function speakerSupportsSession(health) {
  const features = health && Array.isArray(health.features) ? health.features : [];
  return features.includes('session-v1');
}

/**
 * 桥接服务是否支持按需切片（2.1+ 且桥接容器内有 ffmpeg）。
 * 不支持时中途投放会被退化为从头播放，微应用需先提示而不是假装已从原位置续播。
 */
export function speakerSupportsSlice(health) {
  const features = health && Array.isArray(health.features) ? health.features : [];
  return features.includes('slice-ffmpeg');
}

/**
 * 从媒体库配置与音频地址中提取回源主机白名单。
 * 桥接服务只允许回源到会话登记的主机（忽略端口），并始终拦截云元数据地址。
 */
export function allowedHostsForConfig(config, urls = []) {
  const hosts = [];
  const add = (value) => {
    const raw = String(value || '').trim();
    if (!raw) return;
    try {
      const u = new URL(raw);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname && !hosts.includes(u.hostname)) {
        hosts.push(u.hostname);
      }
    } catch {
      // 非法地址忽略
    }
  };
  if (config) {
    add(config.apiBase);
    add(config.streamBase);
  }
  if (Array.isArray(urls)) urls.forEach(add);
  return hosts.slice(0, 16);
}

export async function speakerDevices(api, speaker, refresh = false) {
  const data = await speakerCall(api, speaker, `/api/devices${refresh ? '?refresh=1' : ''}`);
  return {
    devices: Array.isArray(data.devices) ? data.devices : [],
    selectedDeviceIds: Array.isArray(data.selectedDeviceIds) ? data.selectedDeviceIds : [],
    loggedIn: Boolean(data.loggedIn),
  };
}

export async function speakerSelectDevices(api, speaker, deviceIds) {
  return speakerCall(api, speaker, '/api/devices/select', {
    method: 'POST',
    body: { deviceIds: (deviceIds || []).map(String).slice(0, 16) },
  });
}

/** 取当前曲目可供音箱直连的音频地址与鉴权头（ABS 与 Subsonic 均使用查询参数鉴权） */
export function songToSpeakerPayload(song, config) {
  if (!song || !config) return null;
  const url = config.type === 'audiobookshelf'
    ? absSongStreamUrl(config, song)
    : getStreamUrl(config, song.id);
  if (!url) return null;
  return {
    url,
    headers: {},
    title: song.title || '',
    artist: song.artist || '',
    audioId: song.abs?.audioId ? String(song.abs.audioId) : '',
  };
}

export async function speakerPlaySong(api, speaker, payload, deviceId = '') {
  if (!payload?.url) throw new Error('当前曲目没有可用的音频地址');
  return speakerCall(api, speaker, '/api/play', {
    method: 'POST',
    body: {
      url: payload.url,
      headers: payload.headers || {},
      title: payload.title || '',
      artist: payload.artist || '',
      audioId: payload.audioId || '',
      allowedHosts: allowedHostsForConfig(null, [payload.url]),
      ...(deviceId ? { deviceIds: [deviceId] } : {}),
    },
  });
}

export async function speakerControl(api, speaker, action, options = {}) {
  const pathMap = {
    pause: '/api/pause',
    resume: '/api/resume',
    stop: '/api/stop',
    volume: '/api/volume',
  };
  const path = pathMap[action];
  if (!path) throw new Error(`不支持的音箱操作：${action}`);
  return speakerCall(api, speaker, path, {
    method: 'POST',
    body: {
      ...(options.deviceId ? { deviceIds: [options.deviceId] } : {}),
      ...(action === 'volume' ? { volume: Number(options.volume) || 0 } : {}),
    },
  });
}

/**
 * 把一首歌/一节有声书映射成桥接会话队列项。
 * - 音乐与多文件有声书：startAt=0、endAt=0、totalDuration=duration；
 * - 单文件多章节有声书（sharedStream）：登记整本书切片 startAt/endAt/totalDuration，
 *   桥接服务按需用 ffmpeg 实时截取单章音频流（无 ffmpeg 时退化为从头播放整文件）。
 */
export function songToSpeakerQueueItem(song, config, index = 0) {
  if (!song || !config) return null;
  const url = config.type === 'audiobookshelf'
    ? absSongStreamUrl(config, song)
    : getStreamUrl(config, song.id);
  if (!url) return null;
  const duration = Number(song.duration) || 0;
  if (!(duration > 0)) return null;
  const abs = song.abs || null;
  const shared = Boolean(config.type === 'audiobookshelf' && abs?.sharedStream);
  const startAt = shared ? Math.max(0, Number(abs.startOffset) || 0) : 0;
  const endAt = shared ? Math.max(0, Number(abs.endOffset) || 0) : 0;
  const totalDuration = shared
    ? Math.max(0, Number(abs.duration) || endAt || (startAt + duration))
    : duration;
  return {
    key: String(song.id || `${song.title || ''}|${song.artist || ''}|${index}`),
    title: song.title || '',
    artist: song.artist || '',
    url,
    headers: {},
    duration,
    startAt,
    endAt,
    totalDuration,
    audioId: abs?.audioId ? String(abs.audioId) : '',
  };
}

/* ---------------------- 会话引擎接口（桥接 2.0+） ---------------------- */

export async function speakerSessionPlay(api, speaker, body) {
  return speakerCall(api, speaker, '/api/session/play', { method: 'POST', body });
}

export async function speakerSessionCommand(api, speaker, deviceId, action, extra = {}) {
  return speakerCall(api, speaker, '/api/session/command', {
    method: 'POST',
    body: { deviceId, action, ...extra },
  });
}

export async function speakerSessionGet(api, speaker, deviceId) {
  const query = `?deviceId=${encodeURIComponent(deviceId)}`;
  return speakerCall(api, speaker, `/api/session${query}`);
}

export async function speakerStatus(api, speaker, deviceId = '') {
  const query = deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : '';
  return speakerCall(api, speaker, `/api/status${query}`);
}
