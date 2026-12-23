/**
 * 连接凭证的存储层加密（可逆）
 *
 * - 保存配置时把 password / token 加密成 `enc:a1:` / `enc:x1:` 字符串；
 * - 读取配置时解密还原，业务层（Subsonic token 计算、ABS Bearer）拿到的仍是明文；
 * - 旧版明文配置无前缀，读取时原样返回，用户下次保存即自动升级为密文；
 * - 顶层展开字段与 libraries.lib* 内字段一并处理，scope 参与派生密钥做域分离。
 *
 * 优先使用 Web Crypto AES-GCM（安全上下文）；Sun-Panel 通过普通 http 访问时
 * crypto.subtle 不可用，自动回退到无依赖的同步流加密，保证任何环境都能还原。
 *
 * 注意：这是前端「可逆加密 / 凭证不明文落盘」，密钥随应用分发，
 * 用于避免配置存储与界面直接暴露密钥，不等同服务端 KMS 级保密。
 */

const SECRET_FIELDS = ['password', 'token'];
const KEY_MATERIAL = 'sunpanel-zmusic/secret-store/v1';
const AES_PREFIX = 'enc:a1:';
const XOR_PREFIX = 'enc:x1:';

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function hashScope(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0 || 1;
}

/** xorshift32 生成与明文等长的 keystream（无依赖回退方案） */
function xorTransform(bytes, scope) {
  let state = hashScope(`${KEY_MATERIAL}|${scope}`);
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    out[i] = bytes[i] ^ (state & 0xff);
  }
  return out;
}

const aesKeyCache = new Map();

/** 按 scope 缓存派生密钥：同一轮保存/读取通常涉及多个字段，避免重复 SHA-256 与 importKey */
function aesKey(scope) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle?.digest || !subtle?.importKey) return Promise.resolve(null);
  const cached = aesKeyCache.get(scope);
  if (cached) return cached;
  const task = (async () => {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(`${KEY_MATERIAL}|${scope}`));
    return subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  })().catch(() => {
    aesKeyCache.delete(scope);
    return null;
  });
  aesKeyCache.set(scope, task);
  return task;
}

/** 加密单个凭证；空值保持空字符串，便于「未配置」判断 */
export async function encryptSecret(value, scope) {
  const text = String(value ?? '');
  if (!text) return '';
  const subtle = globalThis.crypto?.subtle;
  if (subtle?.encrypt) {
    try {
      const key = await aesKey(scope);
      if (!key) throw new Error('no aes key');
      const iv = new Uint8Array(12);
      if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(iv);
      else for (let i = 0; i < iv.length; i += 1) iv[i] = Math.floor(Math.random() * 256);
      const cipher = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
      const packed = new Uint8Array(iv.length + cipher.length);
      packed.set(iv, 0);
      packed.set(cipher, iv.length);
      return `${AES_PREFIX}${toBase64(packed)}`;
    } catch {
      // 回退到无依赖方案
    }
  }
  return `${XOR_PREFIX}${toBase64(xorTransform(new TextEncoder().encode(text), scope))}`;
}

/** 解密单个凭证；非本模块密文（旧明文）原样返回 */
export async function decryptSecret(value, scope) {
  const text = String(value ?? '');
  if (text.startsWith(AES_PREFIX)) {
    const subtle = globalThis.crypto?.subtle;
    if (subtle?.decrypt) {
      try {
        const key = await aesKey(scope);
        const packed = fromBase64(text.slice(AES_PREFIX.length));
        const plain = await subtle.decrypt(
          { name: 'AES-GCM', iv: packed.slice(0, 12) },
          key,
          packed.slice(12),
        );
        return new TextDecoder().decode(plain);
      } catch {
        return '';
      }
    }
    return '';
  }
  if (text.startsWith(XOR_PREFIX)) {
    try {
      return new TextDecoder().decode(xorTransform(fromBase64(text.slice(XOR_PREFIX.length)), scope));
    } catch {
      return '';
    }
  }
  return text;
}

/** 复制配置对象（含 libraries 子对象），避免就地修改调用方数据 */
function copiedConfig(raw) {
  const next = { ...raw };
  if (raw.libraries && typeof raw.libraries === 'object') {
    next.libraries = {};
    Object.entries(raw.libraries).forEach(([slot, lib]) => {
      next.libraries[slot] = lib && typeof lib === 'object' ? { ...lib } : lib;
    });
  }
  return next;
}

function scopePairs(config) {
  const pairs = [['config', config]];
  if (config.libraries && typeof config.libraries === 'object') {
    Object.keys(config.libraries).forEach((slot) => {
      const lib = config.libraries[slot];
      if (lib && typeof lib === 'object') pairs.push([`libraries.${slot}`, lib]);
    });
  }
  return pairs;
}

async function mapSecrets(raw, transform) {
  if (!raw || typeof raw !== 'object') return raw;
  const next = copiedConfig(raw);
  const tasks = [];
  for (const [scope, holder] of scopePairs(next)) {
    for (const field of SECRET_FIELDS) {
      if (typeof holder[field] === 'string' && holder[field]) {
        const value = holder[field];
        tasks.push(
          Promise.resolve(transform(value, `${scope}:${field}`)).then((result) => {
            holder[field] = result;
          }),
        );
      }
    }
  }
  // 各字段的加/解密彼此独立：并行执行，缩短设置页保存与卡片初始化等待
  if (tasks.length > 0) await Promise.all(tasks);
  return next;
}

/** 读取配置后调用：密文 → 明文（旧明文兼容） */
export function decryptSecrets(raw) {
  return mapSecrets(raw, decryptSecret);
}

/** 保存配置前调用：明文 → 密文 */
export function encryptSecrets(config) {
  return mapSecrets(config, encryptSecret);
}
