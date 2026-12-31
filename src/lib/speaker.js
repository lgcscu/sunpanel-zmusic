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

export async function speakerStatus(api, speaker, deviceId = '') {
  const query = deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : '';
  return speakerCall(api, speaker, `/api/status${query}`);
}
