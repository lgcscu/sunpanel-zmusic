/**
 * 极音乐 Subsonic 服务封装
 *
 * - JSON 接口走 Sun-Panel 的 network.request 后端透传，避免浏览器跨域问题；
 * - 音频流与封面是二进制资源，由浏览器直接访问用户配置的「播放地址」。
 * - 认证使用 Subsonic token（md5(password + salt)），请求中不出现明文密码。
 */

export const CLIENT_NAME = 'sunpanel-zmusic';
export const API_VERSION = '1.16.1';
export const CONFIG_NODE = 'config';
export const CONFIG_KEY = 'zmusic';

const DEFAULT_CONFIG = {
  apiBase: '',
  streamBase: '',
  username: '',
  password: '',
  showCover: true,
  showControls: true,
  autoOpen: false,
};

/* ------------------------------------------------------------------ */
/* MD5（Subsonic token 认证）                                           */
/* ------------------------------------------------------------------ */

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K = Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296),
);

const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) | 0;

/** 返回小写 32 位十六进制 MD5 字符串 */
export function md5(input) {
  const bytes = new TextEncoder().encode(String(input));
  const bitLen = bytes.length * 8;
  const paddedLen = (((bytes.length + 9) >> 6) + 1) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 4294967296), true);

  const init = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  // 每四步依次更新 A、D、C、B；对应的另外三个参数顺序
  const updateOrder = [0, 3, 2, 1];
  const others = {
    0: [1, 2, 3], // a = ff(a, b, c, d)
    3: [0, 1, 2], // d = ff(d, a, b, c)
    2: [3, 0, 1], // c = ff(c, d, a, b)
    1: [2, 3, 0], // b = ff(b, c, d, a)
  };

  let state = init.slice();

  for (let off = 0; off < paddedLen; off += 64) {
    const m = new Uint32Array(16);
    for (let j = 0; j < 16; j += 1) m[j] = view.getUint32(off + j * 4, true);

    const x = state.slice();

    for (let i = 0; i < 64; i += 1) {
      const idx = updateOrder[i % 4];
      const [p, q, r] = others[idx];
      let f;
      let g;
      if (i < 16) {
        f = (x[p] & x[q]) | (~x[p] & x[r]);
        g = i;
      } else if (i < 32) {
        f = (x[r] & x[p]) | (~x[r] & x[q]);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = x[p] ^ x[q] ^ x[r];
        g = (3 * i + 5) % 16;
      } else {
        f = x[q] ^ (x[p] | ~x[r]);
        g = (7 * i) % 16;
      }
      const sum = (x[idx] + f + MD5_K[i] + m[g]) | 0;
      x[idx] = (x[p] + rotl(sum, MD5_S[i])) | 0;
    }

    state = state.map((value, index) => (value + x[index]) | 0);
  }

  // MD5 输出按小端字节序写出，不能直接用 32 位整数的十六进制表示
  return state
    .map((v) =>
      [0, 8, 16, 24]
        .map((shift) => ((v >>> shift) & 0xff).toString(16).padStart(2, '0'))
        .join(''),
    )
    .join('');
}

function randomSalt() {
  const bytes = new Uint8Array(8);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/* ------------------------------------------------------------------ */
/* 配置读写                                                             */
/* ------------------------------------------------------------------ */

export function normalizeBase(value) {
  let base = String(value || '').trim().replace(/\/+$/, '');
  if (base && !/^https?:\/\//i.test(base)) base = `http://${base}`;
  return base;
}

export async function loadConfig(api) {
  if (!api || !api.dataNode) return null;
  try {
    const raw = await api.dataNode.user.getByKey(CONFIG_NODE, CONFIG_KEY);
    if (!raw || typeof raw !== 'object') return null;
    return { ...DEFAULT_CONFIG, ...raw };
  } catch (error) {
    console.warn('[zmusic] 读取配置失败', error);
    return null;
  }
}

export async function saveConfig(api, config) {
  if (!api || !api.dataNode) throw new Error('平台数据节点不可用');
  await api.dataNode.user.setByKey(CONFIG_NODE, CONFIG_KEY, {
    ...DEFAULT_CONFIG,
    ...config,
  });
}

export function isConfigured(config) {
  return Boolean(config && normalizeBase(config.apiBase) && config.username && config.password);
}

/* ------------------------------------------------------------------ */
/* URL 构造                                                            */
/* ------------------------------------------------------------------ */

const AUTH_TTL = 30 * 60 * 1000;
let authCache = { key: '', salt: '', token: '', expiresAt: 0 };

/** 清空认证与封面 URL 缓存（连接配置变更时调用） */
export function clearUrlCache() {
  authCache = { key: '', salt: '', token: '', expiresAt: 0 };
  coverUrlCache.clear();
}

/**
 * 生成认证参数。
 * salt / token 在 30 分钟内复用：同一首歌的封面 URL 保持稳定，
 * 浏览器才能命中缓存，不会因为每次渲染换随机 salt 而重复下载封面。
 */
function authQuery(config) {
  const key = `${config.username}|${md5(config.password)}`;
  const now = Date.now();
  if (authCache.key !== key || authCache.expiresAt <= now) {
    const salt = randomSalt();
    authCache = {
      key,
      salt,
      token: md5(`${config.password}${salt}`),
      expiresAt: now + AUTH_TTL,
    };
  }
  return {
    u: config.username,
    t: authCache.token,
    s: authCache.salt,
    v: API_VERSION,
    c: CLIENT_NAME,
  };
}

/**
 * 构造 Subsonic 请求 URL
 * @param {object} config 连接配置
 * @param {string} method 接口名，如 ping / search3
 * @param {object} params 接口参数
 * @param {object} options binary=true 时使用播放地址且不附加 f=json
 */
export function buildUrl(config, method, params = {}, options = {}) {
  const base = normalizeBase(options.binary ? config.streamBase || config.apiBase : config.apiBase);
  if (!base) throw new Error('未填写服务地址');

  const url = new URL(`${base}/rest/${method}`);
  const query = { ...authQuery(config), ...params };
  if (!options.binary) query.f = 'json';

  Object.entries(query).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  });
  return url.toString();
}

const coverUrlCache = new Map();

export function getCoverUrl(config, id, size = 300) {
  if (!config || !id) return '';
  const cacheKey = `${config.username}|${md5(config.password)}|${config.apiBase}|${config.streamBase}|${id}|${size}`;
  const cached = coverUrlCache.get(cacheKey);
  if (cached) return cached;
  const url = buildUrl(config, 'getCoverArt', { id, size }, { binary: true });
  if (coverUrlCache.size > 500) coverUrlCache.clear();
  coverUrlCache.set(cacheKey, url);
  return url;
}

export function getStreamUrl(config, id) {
  return buildUrl(config, 'stream', { id, format: 'raw' }, { binary: true });
}

/* ------------------------------------------------------------------ */
/* JSON 接口调用                                                        */
/* ------------------------------------------------------------------ */

function mapSubsonicError(code, message) {
  if (code === 40 || code === 41) return '媒体库账号或密码错误';
  if (code === 50) return '账号没有该操作的权限';
  if (code === 70) return '请求的歌曲或专辑不存在';
  if (code === 10) return '接口参数不完整';
  return message || `Subsonic 错误（${code}）`;
}

function unwrap(payload) {
  let body = payload;
  if (body && typeof body === 'object' && body.data !== undefined && !body['subsonic-response']) {
    body = body.data;
  }
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      throw new Error(`服务返回了非 JSON 内容：${body.slice(0, 80)}`);
    }
  }
  const response = body && (body['subsonic-response'] || body.subsonicResponse);
  if (!response) throw new Error(`无法识别服务响应：${JSON.stringify(body).slice(0, 120)}`);
  if (response.status !== 'ok') {
    const error = response.error || {};
    const wrapped = new Error(mapSubsonicError(error.code, error.message));
    wrapped.subsonicCode = error.code;
    throw wrapped;
  }
  return response;
}

/** 调用 Subsonic JSON 接口，返回 subsonic-response 对象 */
export async function subsonicCall(api, config, method, params = {}) {
  if (!isConfigured(config)) throw new Error('请先完成极音乐连接设置');
  const targetUrl = buildUrl(config, method, params);
  const payload = await api.network.request({
    request: {
      targetUrl,
      method: 'GET',
      headers: { Accept: 'application/json' },
    },
  });
  return unwrap(payload);
}

/** 数组字段在 XML→JSON 映射中可能是对象或缺失，统一成数组 */
export function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return [value];
  return [];
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const min = Math.floor(total / 60);
  const sec = String(total % 60).padStart(2, '0');
  return `${min}:${sec}`;
}
