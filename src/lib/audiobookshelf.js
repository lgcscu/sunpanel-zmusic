/**
 * Audiobookshelf 官方 API 适配层
 *
 * 实测（v2.23+，Bearer Token 认证）：
 *  - JSON 接口：走 Sun-Panel 的 network.request 后端透传，带 Authorization: Bearer，
 *    规避服务端未开放 CORS（OPTIONS 预检返回 401）的问题；
 *  - 二进制资源（封面 / 音频）：官方文档允许 GET 用 ?token= 查询参数认证，
 *    因此 <img> / <audio> 可直连，无需自定义请求头，也就不会触发预检；
 *  - 音频端点 /api/items/:id/file/:ino 支持 Range，可拖动进度；
 *  - 数据结构：media.chapters[]（start/end/title，相对整本书秒数）与
 *    media.tracks[]（contentUrl / ino / startOffset）一一对应，一节即一个音频文件。
 */

import { normalizeBase } from './subsonic.js';

const GENERIC_COVER_COLOR = '#7b2a2a';

/**
 * JSON 接口固定走后端可达的「服务地址」（内网）；
 * 浏览器直连资源（封面/音频）优先用「播放地址」（外网 https），留空时回退服务地址。
 */
function absBase(config, binary = false) {
  return normalizeBase(binary ? config?.streamBase || config?.apiBase : config?.apiBase);
}

function absToken(config) {
  return String(config?.token || '').trim();
}

/** 走后端透传的 JSON 接口完整地址 */
export function absApiUrl(config, path) {
  const base = absBase(config);
  if (!base) throw new Error('未填写 Audiobookshelf 服务地址');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * 浏览器直连资源地址（封面、音频）。
 * GET 请求可用 ?token= 认证，避免 <img>/<audio> 触发 CORS 预检。
 */
export function absResourceUrl(config, path, extra = {}) {
  const base = absBase(config, true);
  if (!base) return '';
  const url = new URL(`${base}${path.startsWith('/') ? path : `/${path}`}`);
  url.searchParams.set('token', absToken(config));
  Object.entries(extra).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  });
  return url.toString();
}

/** 书籍封面；无 coverPath 时返回枣红纯色 + 书名文字的通用封面 */
export function absCoverUrl(config, item, width = 400) {
  if (!config || !item) return '';
  const media = item.media || {};
  if (!media.coverPath) return '';
  return absResourceUrl(config, `/api/items/${encodeURIComponent(item.id)}/cover`, { width });
}

/** 枣红纯色通用书籍封面：纯色底 + 书名文字，缺失封面时占位，不影响黑胶模式 */
export function absGenericCover(title = '') {
  const text = String(title || '').trim() || '有声书';
  const perLine = 7;
  const lines = [];
  for (let i = 0; i < text.length && lines.length < 4; i += perLine) {
    lines.push(text.slice(i, i + perLine));
  }
  if (lines.length === 4 && text.length > perLine * 4) lines[3] = `${lines[3].slice(0, perLine - 1)}…`;
  const startY = 200 - (lines.length - 1) * 25;
  const textNodes = lines
    .map(
      (line, index) =>
        `<text x="200" y="${startY + index * 50}" text-anchor="middle" dominant-baseline="middle" fill="#fff4ef" font-family="sans-serif" font-size="34" font-weight="600" letter-spacing="2">${escapeXml(line)}</text>`,
    )
    .join('');
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">' +
    `<rect width="400" height="400" fill="${GENERIC_COVER_COLOR}"/>` +
    '<rect x="26" y="26" width="348" height="348" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>' +
    '<rect x="56" y="26" width="3" height="348" fill="rgba(255,255,255,0.16)"/>' +
    textNodes +
    '</svg>';
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function escapeXml(value) {
  return String(value).replace(/[<>&"']/g, (char) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
  })[char]);
}

/** 后端透传返回值可能是字符串或 { data } 包装，统一解析成对象；DELETE 允许空响应 */
function parsePayload(payload, allowEmpty = false) {
  let body = payload;
  if (body && typeof body === 'object' && body.data !== undefined) body = body.data;
  if (body === undefined || body === null) return null;
  if (typeof body === 'string') {
    const text = body.trim();
    if (!text) {
      if (allowEmpty) return null;
      throw new Error('Audiobookshelf 返回了空内容');
    }
    try {
      body = JSON.parse(text);
    } catch {
      // DELETE 请求不关心响应体：ABS 在不同版本会返回空串 / 纯文本 / HTML，直接按成功处理
      if (allowEmpty) return null;
      throw new Error(`Audiobookshelf 返回了非 JSON 内容：${text.slice(0, 80)}`);
    }
  }
  return body;
}

/**
 * 调用 ABS JSON 接口。
 * options: { method, body }，body 为对象时自动序列化为 JSON 字符串。
 */
export async function absCall(api, config, path, options = {}) {
  if (!api?.network?.request) throw new Error('平台网络透传不可用');
  if (!absToken(config)) throw new Error('请先填写 Audiobookshelf API 密钥');
  const method = options.method || 'GET';
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${absToken(config)}`,
  };
  const request = { targetUrl: absApiUrl(config, path), method, headers };
  if (options.body !== undefined && options.body !== null) {
    headers['Content-Type'] = 'application/json';
    request.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }
  let payload;
  try {
    payload = await api.network.request({ request });
  } catch (error) {
    const message = error?.message || String(error);
    if (/401|403|Unauthorized|Forbidden/i.test(message)) {
      throw new Error('Audiobookshelf API 密钥无效或权限不足');
    }
    throw new Error(`Audiobookshelf 请求失败：${message}`);
  }
  return parsePayload(payload, method === 'DELETE');
}

/* ------------------------------ 业务接口 ------------------------------ */

/** 测试连接：GET /api/me 返回当前用户与服务器信息 */
export async function absTestConnection(api, config) {
  const me = await absCall(api, config, '/api/me');
  if (!me || !me.id) throw new Error('服务未返回有效的用户信息');
  return { username: me.username || '', userId: me.id, type: me.type || '' };
}

export async function absGetLibraries(api, config) {
  const data = await absCall(api, config, '/api/libraries');
  return Array.isArray(data?.libraries) ? data.libraries : [];
}

/** 媒体库内书籍列表（minified 精简结果，含媒体元数据） */
export async function absGetLibraryItems(api, config, libraryId, params = {}) {
  const query = new URLSearchParams({ limit: String(params.limit || 60), minified: '1' });
  if (params.offset) query.set('offset', String(params.offset));
  if (params.sort) query.set('sort', params.sort);
  if (params.desc) query.set('desc', '1');
  const data = await absCall(api, config, `/api/libraries/${encodeURIComponent(libraryId)}/items?${query}`);
  return { results: Array.isArray(data?.results) ? data.results : [], total: Number(data?.total) || 0 };
}

/** 书籍详情：?expanded=1 才返回 chapters / tracks / audioFiles */
export async function absGetItem(api, config, itemId) {
  return absCall(api, config, `/api/items/${encodeURIComponent(itemId)}?expanded=1`);
}

/** 书籍基础信息（不带 expanded）：列表卡片只需 media.metadata / coverPath，响应体积与耗时远小于详情 */
export async function absGetItemBasic(api, config, itemId) {
  return absCall(api, config, `/api/items/${encodeURIComponent(itemId)}`);
}

/** 系列书籍：ABS 的 series（results[].books 为该系列下的 libraryItem） */
export async function absGetSeries(api, config, libraryId, limit = 100) {
  const data = await absCall(api, config,
    `/api/libraries/${encodeURIComponent(libraryId)}/series?limit=${limit}`);
  return Array.isArray(data?.results) ? data.results : [];
}

/**
 * 官方库内搜索：GET /api/libraries/{id}/search?q=<query>&limit=N
 * 返回 book（或 podcast）、authors、series、tags 四类，与 ABS 网页端搜索一致
 */
export async function absSearchLibrary(api, config, libraryId, query, limit = 40) {
  const q = String(query || '').trim();
  if (!q) return { books: [], authors: [], series: [], tags: [] };
  const params = new URLSearchParams({ q, limit: String(limit) });
  const data = await absCall(api, config,
    `/api/libraries/${encodeURIComponent(libraryId)}/search?${params.toString()}`);
  const rawBooks = Array.isArray(data?.book)
    ? data.book
    : Array.isArray(data?.podcast) ? data.podcast : [];
  return {
    books: rawBooks.map((entry) => entry?.libraryItem || entry).filter(Boolean),
    authors: Array.isArray(data?.authors) ? data.authors : [],
    series: Array.isArray(data?.series) ? data.series : [],
    tags: Array.isArray(data?.tags) ? data.tags : [],
  };
}

/** 作者详情：GET /api/authors/{id}?include=items,series */
export async function absGetAuthor(api, config, authorId) {
  return absCall(api, config, `/api/authors/${encodeURIComponent(authorId)}?include=items,series`);
}

/** 全部书签（收藏） */
export async function absGetAllBookmarks(api, config) {
  const data = await absCall(api, config, '/api/me/bookmarks');
  return Array.isArray(data?.bookmarks) ? data.bookmarks : [];
}

/** 继续收听列表（首页「最近播放」）；注意返回项不含 progress 字段 */
export async function absGetItemsInProgress(api, config, limit = 20) {
  const data = await absCall(api, config, `/api/me/items-in-progress?limit=${limit}`);
  return Array.isArray(data?.libraryItems) ? data.libraryItems : [];
}

/**
 * 全部播放进度：GET /api/me/progress。
 * items-in-progress 返回的 libraryItems 由 toOldJSONMinified 构造，不含 progress；
 * 真实进度（currentTime / duration / progress / isFinished / lastUpdate）只在此接口返回。
 */
export async function absGetAllProgress(api, config) {
  const data = await absCall(api, config, '/api/me/progress');
  return Array.isArray(data?.mediaProgress) ? data.mediaProgress : [];
}

/** 单本书进度：GET /api/me/progress/{libraryItemId}，续播与章节进度用 */
export async function absGetItemProgress(api, config, itemId) {
  try {
    return await absCall(api, config, `/api/me/progress/${encodeURIComponent(itemId)}`);
  } catch {
    return null;
  }
}

/** 归一化单条进度：兼容 0~1 与 0~100 两种 progress 表示，并用 currentTime/duration 兜底 */
export function absNormalizeProgress(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const duration = Math.max(0, Number(raw.duration) || 0);
  const currentTime = Math.max(0, Number(raw.currentTime) || 0);
  const value = Number(raw.progress);
  let ratio = Number.isFinite(value) ? value : (duration > 0 ? currentTime / duration : 0);
  if (ratio > 1) ratio /= 100;
  ratio = Math.max(0, Math.min(1, ratio));
  if (duration > 0 && currentTime > 0 && (!Number.isFinite(value) || ratio <= 0)) {
    ratio = Math.min(1, currentTime / duration);
  }
  return {
    currentTime,
    duration,
    percent: ratio * 100,
    isFinished: Boolean(raw.isFinished),
    lastUpdate: Number(raw.lastUpdate) || 0,
    hideFromContinueListening: Boolean(raw.hideFromContinueListening),
  };
}

/**
 * 判断一本书是否已听完（或已从继续收听隐藏）。
 * ABS 在剩余不足 10 秒时标记 isFinished，但部分历史进度只有 currentTime/duration，
 * 因此同时用百分比与剩余时长兜底，避免「继续收听」里出现已听完的书籍。
 */
export function absIsFinished(raw) {
  const p = absNormalizeProgress(raw);
  if (!p) return false;
  if (p.isFinished || p.hideFromContinueListening) return true;
  if (p.percent >= 99.5) return true;
  if (p.duration > 0 && p.currentTime >= p.duration - 10) return true;
  return false;
}

/**
 * 上报播放进度（官方 PATCH /api/me/progress/:libraryItemId）：
 * currentTime 为整本书的绝对秒数，progress 为 0~1（与官方 MediaProgress.progress 一致）；
 * 服务端按 duration 与 currentTime 自动维护进度，并在剩余不足 10 秒时标记 isFinished。
 */
export async function absPatchProgress(api, config, itemId, currentTime, duration) {
  const time = Math.max(0, Number(currentTime) || 0);
  const dur = Math.max(0, Number(duration) || 0);
  return absCall(api, config, `/api/me/progress/${encodeURIComponent(itemId)}`, {
    method: 'PATCH',
    body: {
      currentTime: time,
      duration: dur,
      progress: dur > 0 ? Math.min(1, time / dur) : 0,
    },
  });
}

/** 当前书籍的书签（红心/收藏） */
export async function absGetBookmarks(api, config, itemId) {
  const data = await absCall(api, config, `/api/me/bookmarks/${encodeURIComponent(itemId)}`);
  return Array.isArray(data?.bookmarks) ? data.bookmarks : [];
}

export async function absCreateBookmark(api, config, itemId, time, title) {
  return absCall(api, config, `/api/me/item/${encodeURIComponent(itemId)}/bookmark`, {
    method: 'POST',
    body: { time: Math.round(time), title: String(title || '收藏').slice(0, 180) },
  });
}

export async function absDeleteBookmark(api, config, itemId, time) {
  try {
    return await absCall(api, config, `/api/me/item/${encodeURIComponent(itemId)}/bookmark/${Math.round(time)}`, {
      method: 'DELETE',
    });
  } catch (error) {
    // 书签已不存在（重复取消 / 服务端已清理）视为取消成功
    if (/404|not\s*found|不存在/i.test(error?.message || '')) return null;
    throw error;
  }
}

/* ------------------------------ 数据映射 ------------------------------ */

export function absBookMeta(item) {
  const meta = item?.media?.metadata || {};
  const authors = Array.isArray(meta.authors) ? meta.authors.map((a) => a.name).filter(Boolean) : [];
  return {
    title: meta.title || item?.media?.metadata?.title || item?.relPath || '有声书',
    author: meta.authorName || authors.join('、') || '',
    narrator: meta.narratorName || '',
    series: meta.seriesName || '',
    description: meta.descriptionPlain || '',
    duration: Number(item?.media?.duration) || 0,
    chapters: Array.isArray(item?.media?.chapters) ? item.media.chapters : [],
    tracks: Array.isArray(item?.media?.tracks) ? item.media.tracks : [],
  };
}

/**
 * 把一本书的章节映射成播放器队列里的「歌曲」。
 * 一节 = 一个 song，因此现有的队列 / 曲目清单 / 按曲目数定时 / 上一首下一首
 * 机制可以原样复用，定时任务单位自然变成「节」。
 */
export function absItemToSongs(config, item, bookmarks = []) {
  const meta = absBookMeta(item);
  const cover = absCoverUrl(config, item) || absGenericCover(meta.title);
  const bookmarkTimes = bookmarks
    .filter((b) => b.libraryItemId === item.id)
    .map((b) => Number(b.time) || 0);
  const chapters = meta.chapters.length > 0
    ? meta.chapters
    : meta.tracks.map((track, index) => ({
      id: index,
      start: Number(track.startOffset) || 0,
      end: (Number(track.startOffset) || 0) + (Number(track.duration) || 0),
      title: track.title || `第 ${index + 1} 节`,
    }));

  const tracks = Array.isArray(meta.tracks) ? meta.tracks : [];
  // ABS 编辑器转换/合并成单个 m4b 时：1 个 track + N 个 chapters。
  // 所有章节共享同一条整本书音频流，chapters 只负责时间轴切片。
  const sharedStream = tracks.length === 1 && chapters.length > 1;
  const primaryTrack = tracks[0] || {};

  return chapters.map((chapter, index) => {
    const start = Number(chapter.start) || 0;
    const fallbackDuration = Number(tracks[index]?.duration) || Number(primaryTrack.duration) || 0;
    const end = Number(chapter.end) || start + fallbackDuration;
    const track = sharedStream ? primaryTrack : (tracks[index] || {});
    const starred = bookmarkTimes.some((time) => time >= start - 1 && time < end);
    return {
      id: `${item.id}::${chapter.id ?? index}`,
      title: chapter.title || `第 ${index + 1} 节`,
      artist: meta.author,
      album: meta.narrator ? `演播：${meta.narrator}` : '',
      duration: Math.max(0, end - start),
      coverArt: cover,
      starred,
      abs: {
        itemId: item.id,
        bookTitle: meta.title,
        author: meta.author,
        narrator: meta.narrator,
        chapterIndex: index,
        chapterId: chapter.id ?? index,
        startOffset: start,
        endOffset: end,
        contentUrl: track.contentUrl || '',
        ino: track.ino || '',
        format: track.format || '',
        mimeType: track.mimeType || '',
        sharedStream,
        duration: meta.duration,
        coverUrl: cover,
        hasCover: Boolean(absCoverUrl(config, item)),
      },
    };
  });
}

/** 音频直连地址：优先 track.contentUrl，缺失时用 ino 构造 */
export function absSongStreamUrl(config, song) {
  const abs = song?.abs;
  if (!abs || !config) return '';
  const path = abs.contentUrl
    || (abs.ino ? `/api/items/${encodeURIComponent(abs.itemId)}/file/${encodeURIComponent(abs.ino)}` : '');
  return path ? absResourceUrl(config, path) : '';
}

/** 乐库页书籍卡片用：复用专辑卡片形状，并附上真实播放进度 */
export function absItemToAlbum(config, item, progressRaw = null) {
  const meta = absBookMeta(item);
  const progress = absNormalizeProgress(progressRaw || item?.media?.progress || null);
  return {
    id: item.id,
    name: meta.title,
    title: meta.title,
    artist: meta.author,
    coverArt: absCoverUrl(config, item) || absGenericCover(meta.title),
    songCount: meta.chapters.length || Number(item?.media?.numChapters) || 0,
    duration: meta.duration,
    subtitle: [meta.author, meta.narrator && `演播：${meta.narrator}`].filter(Boolean).join(' · '),
    progress,
    abs: true,
  };
}
