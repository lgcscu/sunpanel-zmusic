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
/** 全局账户键：三库凭据/地址与小爱音箱设置只存一份，所有卡片与内外网入口共享 */
export const CONFIG_KEY = 'zmusic';
export const CARD_CONFIG_PREFIX = `${CONFIG_KEY}:widget:`;
export const ACCOUNT_SCHEMA_VERSION = 2;

/** 卡片数据节点 key；只存外观、默认槽位与卡片偏好，不存账号密码与地址 */
export function configKeyFor(widgetId) {
  return widgetId && widgetId !== '__default__'
    ? `${CARD_CONFIG_PREFIX}${widgetId}`
    : CONFIG_KEY;
}
export const LIBRARY_SLOTS = ['lib1', 'lib2', 'lib3'];
const CARD_FIELDS = [
  'activeLibrary', 'showCover', 'showControls', 'coverStyle', 'showLyrics', 'showFavorite',
  'cardTone', 'cardRadius', 'controlsMode', 'brandIcon', 'cardSolidColor', 'cardSolidOpacity',
  'connectionCollapsed', 'speakerCollapsed',
];
const CARD_LIBRARY_PREFS = ['showLyrics', 'absSkipSeconds'];
const ACCOUNT_LIBRARY_FIELDS = ['type', 'apiBase', 'streamBase', 'username', 'password', 'token'];
const ACCOUNT_SPEAKER_FIELDS = ['enabled', 'bridgeUrl', 'bridgeToken', 'deviceId'];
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

/* ------------------------------------------------------------------ */
/* 配置分层：全局账户层 + 卡片层                                         */
/* - 全局 zmusic：三库凭据/地址、小爱音箱设置；同一 micro_app_id 的所有卡片与内外网入口共用；
 * - 卡片 zmusic:widget:<widgetId>：外观、默认槽位、歌词/快进步长等仅本卡片的偏好。
 * ------------------------------------------------------------------ */

const accountCache = { value: null, promise: null };
const cardCache = new Map();
const composedCache = new Map();
const migratedApis = new WeakSet();
const migrationTasks = new WeakMap();
const knownWidgetIds = new Set();

function normalizeAccount(raw) {
  const libraries = {};
  LIBRARY_SLOTS.forEach((slot) => {
    const lib = raw?.libraries?.[slot] || {};
    const normalized = normalizeLibrary(lib, LIBRARY_SLOT_DEFAULTS[slot]);
    libraries[slot] = {
      ...DEFAULT_LIBRARY,
      ...normalized,
      type: LIBRARY_SLOT_DEFAULTS[slot].type,
    };
    delete libraries[slot].showLyrics;
    delete libraries[slot].absSkipSeconds;
  });
  return {
    schemaVersion: ACCOUNT_SCHEMA_VERSION,
    libraries,
    speaker: {
      ...DEFAULT_CONFIG.speaker,
      ...(raw?.speaker && typeof raw.speaker === 'object' ? raw.speaker : {}),
    },
  };
}

function normalizeCard(raw) {
  const card = {};
  if (raw && typeof raw === 'object') {
    CARD_FIELDS.forEach((field) => {
      if (raw[field] !== undefined) card[field] = raw[field];
    });
  }
  const libraryPrefs = {};
  LIBRARY_SLOTS.forEach((slot) => { libraryPrefs[slot] = {}; });
  const collectPrefs = (slot, source) => {
    if (!source || typeof source !== 'object') return;
    CARD_LIBRARY_PREFS.forEach((field) => {
      if (source[field] !== undefined && libraryPrefs[slot][field] === undefined) {
        libraryPrefs[slot][field] = source[field];
      }
    });
  };
  if (raw?.libraryPrefs && typeof raw.libraryPrefs === 'object') {
    LIBRARY_SLOTS.forEach((slot) => collectPrefs(slot, raw.libraryPrefs[slot]));
  }
  // 兼容尚未迁移的旧卡片键：歌词开关与有声书快进步长原本保存在 libraries[slot]
  if (raw?.libraries && typeof raw.libraries === 'object') {
    LIBRARY_SLOTS.forEach((slot) => collectPrefs(slot, raw.libraries[slot]));
  }
  card.libraryPrefs = libraryPrefs;
  return card;
}

function composeConfig(account, card) {
  const libraries = {};
  LIBRARY_SLOTS.forEach((slot) => {
    libraries[slot] = normalizeLibrary(
      { ...(account?.libraries?.[slot] || {}), ...(card?.libraryPrefs?.[slot] || {}) },
      LIBRARY_SLOT_DEFAULTS[slot],
    );
  });
  const raw = {
    ...DEFAULT_CONFIG,
    ...(card || {}),
    libraries,
    speaker: { ...DEFAULT_CONFIG.speaker, ...(account?.speaker || {}) },
  };
  delete raw.libraryPrefs;
  return normalizeConfig(raw);
}

function splitConfig(config) {
  const src = normalizeConfig(config);
  const libraries = {};
  const libraryPrefs = {};
  LIBRARY_SLOTS.forEach((slot) => {
    const lib = src.libraries[slot] || {};
    libraries[slot] = { type: LIBRARY_SLOT_DEFAULTS[slot].type };
    libraryPrefs[slot] = {};
    ACCOUNT_LIBRARY_FIELDS.forEach((field) => {
      if (lib[field] !== undefined) libraries[slot][field] = lib[field];
    });
    CARD_LIBRARY_PREFS.forEach((field) => {
      if (lib[field] !== undefined) libraryPrefs[slot][field] = lib[field];
    });
  });
  const speaker = {};
  ACCOUNT_SPEAKER_FIELDS.forEach((field) => {
    speaker[field] = src.speaker?.[field] ?? DEFAULT_CONFIG.speaker[field];
  });
  const card = { libraryPrefs };
  CARD_FIELDS.forEach((field) => {
    if (src[field] !== undefined) card[field] = src[field];
  });
  return {
    account: { schemaVersion: ACCOUNT_SCHEMA_VERSION, libraries, speaker },
    card,
  };
}

function accountFingerprint(account) {
  return JSON.stringify([
    LIBRARY_SLOTS.map((slot) => ACCOUNT_LIBRARY_FIELDS.map((field) => account?.libraries?.[slot]?.[field] ?? '')),
    ACCOUNT_SPEAKER_FIELDS.map((field) => account?.speaker?.[field] ?? ''),
  ]);
}

function cardHasContent(card) {
  return CARD_FIELDS.some((field) => card[field] !== undefined)
    || LIBRARY_SLOTS.some((slot) => Object.keys(card.libraryPrefs?.[slot] || {}).length > 0);
}

function hasAccountContent(data) {
  if (!data || typeof data !== 'object') return false;
  const hasLibrary = LIBRARY_SLOTS.some((slot) => {
    const lib = data.libraries?.[slot] || (slot === 'lib1' ? data : {});
    return isConfigured(lib) || Boolean(lib.apiBase);
  });
  return hasLibrary || Boolean(data.speaker?.bridgeUrl || data.speaker?.bridgeToken);
}

function legacyCandidateKeys(widgetId) {
  const keys = new Set([CONFIG_KEY]);
  if (widgetId && widgetId !== '__default__') {
    knownWidgetIds.add(String(widgetId));
    keys.add(configKeyFor(widgetId));
  }
  knownWidgetIds.forEach((id) => keys.add(`${CARD_CONFIG_PREFIX}${id}`));
  const numeric = Number(widgetId);
  // Sun-Panel item_card.id 通常是连续正整数：首次迁移无 widgetId 时批量探测常见范围，
  // 有 widgetId 时围绕当前卡片扩展，确保一次 getByKeys 就能找到全部旧分片
  const from = Number.isInteger(numeric) && numeric > 0 ? Math.max(1, numeric - 60) : 1;
  const to = Number.isInteger(numeric) && numeric > 0 ? numeric + 60 : 300;
  for (let id = from; id <= to; id += 1) {
    keys.add(`${CARD_CONFIG_PREFIX}${id}`);
  }
  return Array.from(keys);
}

async function readRaw(api, key) {
  if (!api?.dataNode?.user?.getByKey) return null;
  try {
    const raw = await api.dataNode.user.getByKey(CONFIG_NODE, key);
    return raw && typeof raw === 'object' ? await decryptSecrets(raw) : null;
  } catch {
    return null;
  }
}

async function readRawBatch(api, keys) {
  const result = {};
  if (!api?.dataNode?.user) return result;
  if (typeof api.dataNode.user.getByKeys === 'function') {
    try {
      const map = await api.dataNode.user.getByKeys(CONFIG_NODE, keys);
      for (const key of keys) {
        const raw = map?.[key];
        if (raw && typeof raw === 'object') {
          try { result[key] = await decryptSecrets(raw); } catch { /* 损坏的旧片忽略 */ }
        }
      }
      return result;
    } catch {
      // 平台不支持批量读取时逐个回退
    }
  }
  for (const key of keys) {
    const raw = await readRaw(api, key);
    if (raw) result[key] = raw;
  }
  return result;
}

function accountScore(data) {
  if (!data || typeof data !== 'object') return 0;
  let score = 0;
  LIBRARY_SLOTS.forEach((slot) => {
    const lib = data.libraries?.[slot] || (slot === 'lib1' ? data : {});
    if (isConfigured(normalizeLibrary(lib, LIBRARY_SLOT_DEFAULTS[slot]))) score += 10;
    if (normalizeBase(lib.apiBase)) score += 1;
  });
  if (data.speaker?.bridgeToken) score += 4;
  if (data.speaker?.bridgeUrl) score += 1;
  return score;
}

/** 一次性迁移：从内容最完整的旧卡片配置合并到全局 zmusic，并把每个卡片键裁剪为卡片层字段 */
async function migrateLegacyConfig(api, widgetId) {
  const keys = legacyCandidateKeys(widgetId);
  const raws = await readRawBatch(api, keys);
  const globalRaw = raws[CONFIG_KEY];
  const legacyEntries = Object.entries(raws)
    .filter(([key, value]) => key.startsWith(CARD_CONFIG_PREFIX) && value && typeof value === 'object');
  const needsLegacyScan = legacyEntries.some(([, value]) => hasAccountContent(value));

  if (globalRaw?.schemaVersion === ACCOUNT_SCHEMA_VERSION && !needsLegacyScan) {
    accountCache.value = normalizeAccount(globalRaw);
    return;
  }

  const sources = [globalRaw, ...legacyEntries.map(([, value]) => value)]
    .filter((value) => value && typeof value === 'object')
    .sort((a, b) => accountScore(b) - accountScore(a));

  const libraries = {};
  LIBRARY_SLOTS.forEach((slot) => {
    let picked = normalizeLibrary(null, LIBRARY_SLOT_DEFAULTS[slot]);
    for (const source of sources) {
      const candidate = normalizeLibrary(source.libraries?.[slot] || (slot === 'lib1' ? source : {}), LIBRARY_SLOT_DEFAULTS[slot]);
      if (isConfigured(candidate)) { picked = candidate; break; }
      if (!normalizeBase(picked.apiBase) && normalizeBase(candidate.apiBase)) picked = candidate;
    }
    libraries[slot] = picked;
  });
  const speaker = { ...DEFAULT_CONFIG.speaker };
  for (const source of sources) {
    const s = source.speaker && typeof source.speaker === 'object' ? source.speaker : {};
    ACCOUNT_SPEAKER_FIELDS.forEach((field) => {
      if (!speaker[field] && s[field]) speaker[field] = s[field];
    });
  }
  const account = normalizeAccount({ libraries, speaker });

  if (hasAccountContent(account)) {
    await api.dataNode.user.setByKey(CONFIG_NODE, CONFIG_KEY, await encryptSecrets(account));
  }
  accountCache.value = account;
  accountCache.promise = null;

  // 清理旧卡片分片里的账号密码与地址：有卡片层内容则保留精简副本，否则直接删除
  for (const [key, value] of legacyEntries) {
    const card = normalizeCard(value);
    try {
      if (cardHasContent(card)) {
        await api.dataNode.user.setByKey(CONFIG_NODE, key, await encryptSecrets(card));
      } else {
        await api.dataNode.user.delByKey?.(CONFIG_NODE, key);
      }
    } catch {
      // 单个分片清理失败不阻塞其余迁移
    }
  }
  cardCache.clear();
  composedCache.clear();
}

function ensureMigrated(api, widgetId) {
  if (!api?.dataNode?.user) return Promise.resolve();
  if (migratedApis.has(api)) {
    if (widgetId && widgetId !== '__default__') knownWidgetIds.add(String(widgetId));
    return Promise.resolve();
  }
  let task = migrationTasks.get(api);
  if (!task) {
    task = migrateLegacyConfig(api, widgetId).then(
      () => { migratedApis.add(api); migrationTasks.delete(api); },
      (error) => { migrationTasks.delete(api); throw error; },
    );
    migrationTasks.set(api, task);
  }
  return task;
}

/** 同步取已缓存的明文配置（用于卡片交互时立即切换生效连接） */
export function peekConfigCache(widgetId = '') {
  const key = configKeyFor(widgetId);
  if (composedCache.has(key)) return composedCache.get(key);
  // 卡片层尚未读取时必须返回 null，让调用方走 loadConfig 读取该卡片自己的默认槽位
  if (accountCache.value && cardCache.has(widgetId)) {
    return composeConfig(accountCache.value, cardCache.get(widgetId).value);
  }
  return null;
}

/** 判断指定卡片是否已独立保存过卡片层配置 */
export async function hasWidgetConfig(api, widgetId = '') {
  const key = configKeyFor(widgetId);
  if (!api?.dataNode?.user || !widgetId || key === CONFIG_KEY) return false;
  try {
    const raw = await api.dataNode.user.getByKey(CONFIG_NODE, key);
    return Boolean(raw && typeof raw === 'object' && cardHasContent(normalizeCard(await decryptSecrets(raw))));
  } catch {
    return false;
  }
}

/** 缓存已保存/已读取的明文配置（调用方传入的配置应为独立副本） */
export function primeConfigCache(config, widgetId = '') {
  if (!config || typeof config !== 'object') {
    if (widgetId) { cardCache.delete(widgetId); composedCache.delete(configKeyFor(widgetId)); }
    return null;
  }
  const { account, card } = splitConfig(config);
  accountCache.value = account;
  if (widgetId && widgetId !== '__default__') cardCache.set(widgetId, { value: card, promise: null });
  const composed = normalizeConfig(config);
  composedCache.set(configKeyFor(widgetId), composed);
  return composed;
}

/** 读取全局账户层配置（三库凭据/地址与音箱设置） */
export async function loadAccountConfig(api) {
  if (!api?.dataNode?.user) return normalizeAccount({});
  await ensureMigrated(api, '');
  if (accountCache.value) return accountCache.value;
  if (accountCache.promise) return accountCache.promise;
  const promise = readRaw(api, CONFIG_KEY).then((raw) => {
    const account = normalizeAccount(raw);
    accountCache.value = account;
    accountCache.promise = null;
    return account;
  });
  accountCache.promise = promise;
  return promise;
}

/** 读取卡片层配置（外观、默认槽位、歌词/快进步长） */
export async function loadCardConfig(api, widgetId = '') {
  await ensureMigrated(api, widgetId);
  if (!widgetId || widgetId === '__default__') return normalizeCard({});
  const cached = cardCache.get(widgetId);
  if (cached?.value) return cached.value;
  if (cached?.promise) return cached.promise;
  const promise = readRaw(api, configKeyFor(widgetId)).then((raw) => {
    const card = normalizeCard(raw);
    cardCache.set(widgetId, { value: card, promise: null });
    return card;
  });
  cardCache.set(widgetId, { value: null, promise });
  return promise;
}

/** 读取完整配置：全局账户层 + 指定卡片层合成，形状与原配置完全一致 */
export async function loadConfig(api, widgetId = '') {
  if (!api || !api.dataNode) return null;
  const [account, card] = await Promise.all([
    loadAccountConfig(api),
    loadCardConfig(api, widgetId),
  ]);
  const composed = composeConfig(account, card);
  composedCache.set(configKeyFor(widgetId), composed);
  return composed;
}

/**
 * 保存配置：账户层写入全局 zmusic，卡片层写入当前卡片键。
 * 仅外观/卡片偏好变化时不改写全局键，避免多卡片互相覆盖凭据。
 */
export async function saveConfig(api, config, widgetId = '') {
  if (!api || !api.dataNode) throw new Error('平台数据节点不可用');
  await ensureMigrated(api, widgetId);
  const { account, card } = splitConfig(config);
  const hasAccount = hasAccountContent(account);
  const accountChanged = hasAccount
    && accountFingerprint(account) !== accountFingerprint(accountCache.value);
  if (accountChanged) {
    await api.dataNode.user.setByKey(CONFIG_NODE, CONFIG_KEY, await encryptSecrets(account));
    accountCache.value = account;
  }
  if (widgetId && widgetId !== '__default__') {
    await api.dataNode.user.setByKey(CONFIG_NODE, configKeyFor(widgetId), await encryptSecrets(card));
    cardCache.set(widgetId, { value: card, promise: null });
  }
  const composed = normalizeConfig(config);
  composedCache.set(configKeyFor(widgetId), composed);
  return { accountChanged, key: configKeyFor(widgetId) };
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
