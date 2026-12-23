/* global __ZMUSIC_VERSION__ */
import appConfig from '../../config/app.config.js';

/**
 * 插件版本与更新检查
 * 构建态由 vite.config.js 注入 __ZMUSIC_VERSION__；开发者测试模式（Vite dev）
 * 不注入该宏，直接回退到 config/app.config.js 的 version，保证与 app.json 一致。
 * 全程使用 Sun-Panel 平台 API（localCache.user / network.request），
 * 不直接调用浏览器原生存储与网络方法。
 */

export const APP_VERSION = typeof __ZMUSIC_VERSION__ !== 'undefined'
  ? String(__ZMUSIC_VERSION__)
  : String(appConfig.version);

export const RELEASE_PAGE_URL = 'https://github.com/lgcscu/sunpanel-zmusic/releases/latest';
const UPDATE_CHECK_URL = 'https://api.github.com/repos/lgcscu/sunpanel-zmusic/releases/latest';
const DISMISSED_KEY = 'zmusic-dismissed-version';

/** 比较语义化版本：a > b 返回 1，a < b 返回 -1，相等返回 0 */
export function compareVersions(a, b) {
  const parse = (value) => String(value || '').replace(/^v/i, '').split(/[.-]/).map((part) => Number(part) || 0);
  const left = parse(a);
  const right = parse(b);
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

/** 从用户级缓存读取已忽略的版本号 */
export async function isVersionDismissed(version, api) {
  try {
    if (!api?.localCache?.user?.get) return false;
    const value = await api.localCache.user.get(DISMISSED_KEY);
    return value === version;
  } catch {
    return false;
  }
}

/** 将已忽略的版本号写入用户级缓存 */
export async function dismissVersion(version, api) {
  try {
    if (!api?.localCache?.user?.set) return;
    await api.localCache.user.set(DISMISSED_KEY, version);
  } catch {
    // 缓存写入失败不影响正常使用
  }
}

/** 查询 GitHub 最新 Release；统一走平台网络透传，失败静默返回 null */
export async function checkLatestVersion(api) {
  if (!api?.network?.request) return null;
  try {
    const payload = await api.network.request({
      request: {
        targetUrl: UPDATE_CHECK_URL,
        method: 'GET',
        headers: { Accept: 'application/vnd.github+json' },
      },
    });
    const body = typeof payload === 'string' ? JSON.parse(payload) : payload?.data || payload;
    const latest = String(body?.tag_name || '').replace(/^v/i, '');
    if (!latest) return null;
    return {
      latest,
      url: body?.html_url || RELEASE_PAGE_URL,
      newer: compareVersions(latest, APP_VERSION) > 0,
    };
  } catch {
    return null;
  }
}
