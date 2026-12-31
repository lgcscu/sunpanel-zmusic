/**
 * 极音乐 Subsonic 服务封装
 *
 * - JSON 接口走 Sun-Panel 的 network.request 后端透传，避免浏览器跨域问题；
 * - 音频流与封面是二进制资源，由浏览器直接访问用户配置的「播放地址」。
 * - 认证使用 Subsonic token（md5(password + salt)），请求中不出现明文密码。
 * - 密码 / API 密钥在存储层加密，读取时还原为明文供本文件与 ABS 适配层使用。
 */

import { decryptSecrets, encryptSecrets } from './secret-store.js';

export const CLIENT_NAME = 'sunpanel-zmusic';
export const API_VERSION = '1.16.1';
export const CONFIG_NODE = 'config';
export const CONFIG_KEY = 'zmusic';

/** 按卡片分片的数据节点 key；无 widgetId 时沿用旧全局 key，确保已安装卡片无缝升级 */
export function configKeyFor(widgetId) {
  return widgetId && widgetId !== '__default__'
    ? `${CONFIG_KEY}:widget:${widgetId}`
    : CONFIG_KEY;
}
export const LIBRARY_SLOTS = ['lib1', 'lib2', 'lib3'];
/** 有声书快退/快进步长范围（秒）：15–90 秒内可设任意整数 */
export const ABS_SKIP_MIN = 15;
export const ABS_SKIP_MAX = 90;

export const DEFAULT_LIBRARY = {
  /** subsonic = 极音乐/Navidrome（账号密码），audiobookshelf = 官方 API（Bearer Token） */
  type: 'subsonic',
  apiBase: '',
  streamBase: '',
  username: '',
  password: '',
  /** Audiobookshelf 用户 API Token（config → users → 点击账号可见） */
  token: '',
  /** Audiobookshelf 快退/快进步长（秒），15–90 秒任意整数 */
  absSkipSeconds: 15,
  /** 音乐媒体库（1 / 2）卡片是否显示歌词区 */
  showLyrics: true,
};

const DEFAULT_CONFIG = {
  ...DEFAULT_LIBRARY,
  activeLibrary: 'lib1',
  libraries: {
    lib1: { ...DEFAULT_LIBRARY },
    lib2: { ...DEFAULT_LIBRARY },
    lib3: { ...DEFAULT_LIBRARY },
  },
  cardSolidColor: '#101827',
  /** 深色纯色底色的不透明度（百分比，10~100），用于透出桌面壁纸 */
  cardSolidOpacity: 100,
  showCover: true,
  showControls: true,
  coverStyle: 'square',
  showLyrics: true,
  showFavorite: true,
  cardTone: 'cover',
  cardRadius: 'system',
  controlsMode: 'hover',
  brandIcon: 'zmusic',
  connectionCollapsed: false,
  /** 小爱音箱投放配置区默认折叠（与连接设置一致的折叠项） */
  speakerCollapsed: true,
  /** 小爱音箱桥接服务配置（仅存地址与令牌，小米凭据只存 NAS 桥接服务本地） */
  speaker: { enabled: false, bridgeUrl: '', bridgeToken: '', deviceId: '' },
};

/** 槽位类型固定：1 / 2 只走 Subsonic 兼容协议，3 只走 Audiobookshelf 官方 API */
const LIBRARY_SLOT_DEFAULTS = {
  lib1: { type: 'subsonic' },
  lib2: { type: 'subsonic' },
  lib3: { type: 'audiobookshelf' },
};

function normalizeLibrary(raw, defaults = {}) {
  const value = raw && typeof raw === 'object' ? raw : {};
  // 以槽位类型为准，忽略配置里残留的 type，避免媒体库 1 / 2 被误判成 ABS 而显示 API 密钥；
  // 旧版扁平配置（无槽位默认值）仍按账号密码 / type 自动迁移
  const type = defaults.type
    || ((value.username || value.password) ? 'subsonic' : value.type)
    || 'subsonic';
  const rawSkip = Number(value.absSkipSeconds);
  const skip = Number.isFinite(rawSkip)
    ? Math.min(ABS_SKIP_MAX, Math.max(ABS_SKIP_MIN, Math.round(rawSkip)))
    : DEFAULT_LIBRARY.absSkipSeconds;
  return {
    ...DEFAULT_LIBRARY,
    ...defaults,
    ...value,
    type,
    showLyrics: value.showLyrics !== false,
    absSkipSeconds: skip,
  };
}

/**
 * 统一配置结构：
 * - 新版保存 libraries.lib1 / lib2 / lib3 与 activeLibrary；
 * - 同时在顶层展开当前选中媒体库的连接字段，兼容原有读取 config.apiBase 的代码；
 * - 自动把旧版扁平配置迁移到媒体库 1，不丢失既有连接信息。
 */
export function normalizeConfig(raw) {
  const merged = { ...DEFAULT_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
  const libraries = raw?.libraries && typeof raw.libraries === 'object'
    ? {
      lib1: normalizeLibrary(raw.libraries.lib1, LIBRARY_SLOT_DEFAULTS.lib1),
      lib2: normalizeLibrary(raw.libraries.lib2, LIBRARY_SLOT_DEFAULTS.lib2),
      lib3: normalizeLibrary(raw.libraries.lib3, LIBRARY_SLOT_DEFAULTS.lib3),
    }
    : {
      lib1: normalizeLibrary(raw),
      lib2: normalizeLibrary(),
      lib3: normalizeLibrary(null, LIBRARY_SLOT_DEFAULTS.lib3),
    };
  const activeLibrary = LIBRARY_SLOTS.includes(merged.activeLibrary)
    ? merged.activeLibrary
    : 'lib1';
  const cardTone = merged.cardTone === 'solid' ? 'solid' : 'cover';
  return {
    ...merged,
    cardTone,
    activeLibrary,
    libraries,
    ...libraries[activeLibrary],
    speaker: {
      ...DEFAULT_CONFIG.speaker,
      ...(merged.speaker && typeof merged.speaker === 'object' ? merged.speaker : {}),
    },
  };
}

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

/**
 * 配置内存缓存：按卡片 key 分片，页面与卡片共用同一模块实例时，
 * 设置页打开、卡片初始化与保存后回读直接命中内存，不必反复跨平台桥读取 dataNode 并重复解密。
 */
const configCache = new Map();

/** 同步取已缓存的明文配置（用于卡片交互时立即切换生效连接） */
export function peekConfigCache(widgetId = '') {
  return configCache.get(configKeyFor(widgetId))?.value || null;
}

/** 判断指定卡片是否已独立保存过配置（区别于继承全局模板） */
export async function hasWidgetConfig(api, widgetId = '') {
  const key = configKeyFor(widgetId);
  if (!api?.dataNode || !widgetId || key === CONFIG_KEY) return false;
  try {
    const raw = await api.dataNode.user.getByKey(CONFIG_NODE, key);
    return Boolean(raw && typeof raw === 'object');
  } catch {
    return false;
  }
}

/** 缓存已保存/已读取的明文配置（调用方传入的配置应为独立副本） */
export function primeConfigCache(config, widgetId = '') {
  const next = config && typeof config === 'object' ? normalizeConfig(config) : null;
  const key = configKeyFor(widgetId);
  if (next) configCache.set(key, { value: next, promise: null });
  else configCache.delete(key);
  return next;
}

export function loadConfig(api, widgetId = '') {
  if (!api || !api.dataNode) return Promise.resolve(null);
  const key = configKeyFor(widgetId);
  const cached = configCache.get(key);
  if (cached?.value) return Promise.resolve(cached.value);
  if (cached?.promise) return cached.promise;
  const promise = (async () => {
    try {
      let raw = await api.dataNode.user.getByKey(CONFIG_NODE, key);
      // 卡片尚未独立保存过：继承旧全局 zmusic 作为默认模板，不改写旧数据
      if ((!raw || typeof raw !== 'object') && key !== CONFIG_KEY) {
        raw = await api.dataNode.user.getByKey(CONFIG_NODE, CONFIG_KEY);
      }
      if (!raw || typeof raw !== 'object') return null;
      // 密文 → 明文：兼容旧版明文配置（无加密前缀时原样返回）
      const config = normalizeConfig(await decryptSecrets(raw));
      configCache.set(key, { value: config, promise: null });
      return config;
    } catch (error) {
      console.warn('[zmusic] 读取配置失败', error);
      return null;
    }
  })();
  configCache.set(key, { value: null, promise });
  promise.then(
    () => {
      const entry = configCache.get(key);
      if (entry?.promise === promise) entry.promise = null;
    },
    () => {
      const entry = configCache.get(key);
      if (entry?.promise === promise) entry.promise = null;
    },
  );
  return promise;
}

export async function saveConfig(api, config, widgetId = '') {
  if (!api || !api.dataNode) throw new Error('平台数据节点不可用');
  // 明文 → 密文：只加密密码与 API 密钥，地址 / 账号等仍可直接在配置页展示
  const normalized = normalizeConfig(config);
  const stored = await encryptSecrets(normalized);
  await api.dataNode.user.setByKey(CONFIG_NODE, configKeyFor(widgetId), stored);
  primeConfigCache(normalized, widgetId);
}

export function isConfigured(config) {
  if (!config || !normalizeBase(config.apiBase)) return false;
  return libraryType(config) === 'audiobookshelf'
    ? Boolean(config.token)
    : Boolean(config.username && config.password);
}

/** 当前媒体库类型：只有显式标记 audiobookshelf 才走官方 API，其余一律 Subsonic */
export function libraryType(config) {
  return config?.type === 'audiobookshelf' ? 'audiobookshelf' : 'subsonic';
}

export function isAbsConfig(config) {
  return libraryType(config) === 'audiobookshelf';
}

/* ------------------------------------------------------------------ */
/* URL 构造                                                            */
/* ------------------------------------------------------------------ */

// 认证盐值复用 6 小时：封面 URL 保持稳定，浏览器与 Navidrome 缩略图缓存可长期命中
const AUTH_TTL = 6 * 60 * 60 * 1000;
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
  const base = normalizeBase(
    options.base || (options.binary ? config.streamBase || config.apiBase : config.apiBase),
  );
  if (!base) throw new Error('未填写服务地址');

  const url = new URL(`${base}/rest/${method}`);
  const query = { ...authQuery(config), ...params };
  if (!options.binary) query.f = 'json';

  Object.entries(query).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    // 官方接口允许重复参数（如多个 songId / songIdToAdd / songIndexToRemove），
    // 数组必须用 append 逐项写入，不能用 set 覆盖成单个值。
    if (Array.isArray(value)) {
      value.forEach((item) => {
        if (item !== undefined && item !== null && item !== '') {
          url.searchParams.append(key, String(item));
        }
      });
      return;
    }
    url.searchParams.set(key, String(value));
  });
  return url.toString();
}

const coverUrlCache = new Map();
// 所有卡片与预加载统一使用 512 档：服务端与浏览器只生成/缓存一张缩略图，
// 2x2、2x4、4x4、1xfull 与紧凑卡片之间共享同一缓存，避免不同尺寸重复生成首图。
const COVER_SIZE_TIERS = [512];

function normalizeCoverSize(_size) {
  return COVER_SIZE_TIERS[0];
}

/**
 * 生成封面 URL；baseOverride 用于失败时切换备选地址（apiBase ↔ streamBase）。
 * token 复用 6 小时 + 固定尺寸档位，可显著减少 Navidrome 封面重复生成与下载。
 */
export function getCoverUrl(config, id, size = 300, baseOverride = '') {
  if (!config || !id) return '';
  const tier = normalizeCoverSize(size);
  const base = baseOverride || config.streamBase || config.apiBase;
  const cacheKey = `${config.username}|${md5(config.password)}|${base}|${id}|${tier}`;
  const cached = coverUrlCache.get(cacheKey);
  if (cached) return cached;
  const url = buildUrl(config, 'getCoverArt', { id, size: tier }, { binary: true, base });
  if (coverUrlCache.size > 500) coverUrlCache.clear();
  coverUrlCache.set(cacheKey, url);
  return url;
}

/** 封面地址候选列表：优先浏览器可达的播放地址，失败时回退到服务地址 */
export function coverUrlCandidates(config, id, size = 300) {
  if (!config || !id) return [];
  const primary = normalizeBase(config.streamBase || config.apiBase);
  const secondary = normalizeBase(config.apiBase);
  const bases = [primary];
  if (secondary && secondary !== primary) bases.push(secondary);
  return bases.map((base) => getCoverUrl(config, id, size, base));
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

/** 新建歌单（传 playlistId 时按官方规范等价于覆盖更新） */
export async function subsonicCreatePlaylist(api, config, { name, playlistId, songIds = [] } = {}) {
  const params = {};
  if (playlistId) params.playlistId = playlistId;
  if (name) params.name = name;
  if (songIds.length) params.songId = songIds;
  return subsonicCall(api, config, 'createPlaylist', params);
}

/** 更新歌单资料与歌曲（对齐官方 updatePlaylist 参数名） */
export async function subsonicUpdatePlaylist(api, config, {
  playlistId,
  name,
  comment,
  isPublic,
  songIdsToAdd = [],
  songIndexesToRemove = [],
} = {}) {
  if (!playlistId) throw new Error('缺少歌单 ID');
  const params = { playlistId };
  if (name !== undefined) params.name = name;
  if (comment !== undefined) params.comment = comment;
  if (isPublic !== undefined) params.public = String(Boolean(isPublic));
  if (songIdsToAdd.length) params.songIdToAdd = songIdsToAdd;
  if (songIndexesToRemove.length) params.songIndexToRemove = songIndexesToRemove;
  return subsonicCall(api, config, 'updatePlaylist', params);
}

/** 删除歌单 */
export async function subsonicDeletePlaylist(api, config, id) {
  if (!id) throw new Error('缺少歌单 ID');
  return subsonicCall(api, config, 'deletePlaylist', { id });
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
