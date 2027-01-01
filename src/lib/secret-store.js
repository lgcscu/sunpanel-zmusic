/**
 * 连接凭证的存储层加密（可逆）
 *
 * - 保存配置时把 password / token 加密成 `enc:a1:` / `enc:x1:` 字符串；
 * - 读取配置时解密还原，业务层（Subsonic token 计算、ABS Bearer）拿到的仍是明文；
 * - 旧版明文配置无前缀，读取时原样返回，用户下次保存即自动升级为密文；
 * - 顶层展开字段与 libraries.lib* 内字段一并处理，scope 参与派生密钥做域分离。
 *
 * 优先使用 AES-256-GCM（纯 JS 实现，不依赖 crypto.subtle），
 * 因此 Sun-Panel 无论通过 HTTPS 还是普通 HTTP 访问，加解密结果完全互通，
 * 不会出现 HTTP 下读不了 HTTPS 保存的凭证、保存时把凭证覆盖成空的问题。
 * 旧版在非安全上下文保存的 `enc:x1:` 密文仍可读取，下次保存自动升级为 AES-GCM。
 *
 * 注意：这是前端「可逆加密 / 凭证不明文落盘」，密钥随应用分发，
 * 用于避免配置存储与界面直接暴露密钥，不等同服务端 KMS 级保密。
 */

import { gcm } from '@noble/ciphers/aes.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/ciphers/utils.js';

const SECRET_FIELDS = ['password', 'token', 'bridgeToken'];
const KEY_MATERIAL = 'sunpanel-zmusic/secret-store/v1';
const AES_PREFIX = 'enc:a1:';
const XOR_PREFIX = 'enc:x1:';
let secretPassphrase = '';

/** 设置用户自定义密钥口令：配置加密密钥由口令派生，不再仅依赖公开常量 */
export function setSecretPassphrase(value) {
  secretPassphrase = String(value || '');
}

export function hasSecretPassphrase() {
  return Boolean(secretPassphrase);
}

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

/** 派生 AES-256 密钥：SHA-256(口令或公开常量 | scope)，与旧版 Web Crypto 版完全一致 */
function deriveKey(material, scope) {
  return sha256(new TextEncoder().encode(`${material}|${scope}`));
}

/** 候选密钥：当前口令优先，同时兼容旧版公开常量加密的数据 */
function candidateKeys(scope) {
  if (secretPassphrase) return [deriveKey(secretPassphrase, scope), deriveKey(KEY_MATERIAL, scope)];
  return [deriveKey(KEY_MATERIAL, scope)];
}

function randomIv(length = 12) {
  const iv = new Uint8Array(length);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(iv);
  else iv.set(randomBytes(length));
  return iv;
}

/** 加密单个凭证；空值保持空字符串，便于「未配置」判断 */
export async function encryptSecret(value, scope) {
  const text = String(value ?? '');
  if (!text) return '';
  try {
    const iv = randomIv();
    const cipher = gcm(deriveKey(secretPassphrase || KEY_MATERIAL, scope), iv).encrypt(
      new TextEncoder().encode(text),
    );
    const packed = new Uint8Array(iv.length + cipher.length);
    packed.set(iv, 0);
    packed.set(cipher, iv.length);
    return `${AES_PREFIX}${toBase64(packed)}`;
  } catch {
    // 极端环境（无随机源）下退回流变换，至少不阻塞保存
    return `${XOR_PREFIX}${toBase64(xorTransform(new TextEncoder().encode(text), scope))}`;
  }
}

/** 解密单个凭证；兼容旧版 AES-GCM 密文、旧版流变换密文与旧明文 */
export async function decryptSecret(value, scope) {
  const text = String(value ?? '');
  if (text.startsWith(AES_PREFIX)) {
    try {
      const packed = fromBase64(text.slice(AES_PREFIX.length));
      const iv = packed.subarray(0, 12);
      const data = packed.subarray(12);
      for (const key of candidateKeys(scope)) {
        try {
          return new TextDecoder().decode(gcm(key, iv).decrypt(data));
        } catch {
          // 尝试下一个候选密钥
        }
      }
    } catch {
      // 密文损坏按空处理，交给用户重新填写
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
  if (raw.speaker && typeof raw.speaker === 'object') next.speaker = { ...raw.speaker };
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
  if (config.speaker && typeof config.speaker === 'object') pairs.push(['speaker', config.speaker]);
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
