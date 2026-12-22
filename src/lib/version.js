/* global __ZMUSIC_VERSION__ */

/**
 * 插件版本与更新检查
 * 版本号由 vite.config.js 从 config/app.config.js 注入，保证与 app.json 一致。
 */

export const APP_VERSION = typeof __ZMUSIC_VERSION__ !== 'undefined'
  ? String(__ZMUSIC_VERSION__)
  : '1.3.3';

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

export function isVersionDismissed(version) {
  try {
    return localStorage.getItem(DISMISSED_KEY) === version;
  } catch {
    return false;
  }
}

export function dismissVersion(version) {
  try {
    localStorage.setItem(DISMISSED_KEY, version);
  } catch {
    // 忽略隐私模式下的存储失败
  }
}

/** 查询 GitHub 最新 Release；失败静默返回 null，不影响正常使用 */
export async function checkLatestVersion(api, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let data = null;
    if (api?.network?.request) {
      try {
        const payload = await api.network.request({
          request: {
            targetUrl: UPDATE_CHECK_URL,
            method: 'GET',
            headers: { Accept: 'application/vnd.github+json' },
          },
        });
        const body = typeof payload === 'string' ? JSON.parse(payload) : payload?.data || payload;
        if (body?.tag_name) data = body;
      } catch {
        // 后端透传失败时改用浏览器直接请求（GitHub API 允许跨域）
      }
    }
    if (!data) {
      const response = await fetch(UPDATE_CHECK_URL, {
        signal: controller.signal,
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      data = await response.json();
    }
    const latest = String(data?.tag_name || '').replace(/^v/i, '');
    if (!latest) return null;
    return {
      latest,
      url: data?.html_url || RELEASE_PAGE_URL,
      newer: compareVersions(latest, APP_VERSION) > 0,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
