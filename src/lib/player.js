/**
 * 单例播放控制器
 *
 * 小部件与音乐库主页面共享同一个 <audio> 实例，避免两处同时播放。
 * 状态通过订阅机制推送给组件；队列与音量、播放模式存入用户级缓存。
 *
 * 播放模式（mode）：
 *   sequence 顺序播放（播完停止） | loop 顺序循环 | single 单曲循环 | shuffle 随机播放
 */

import {
  getStreamUrl,
  getCoverUrl,
  loadConfig,
  subsonicCall,
  clearUrlCache,
  asArray,
} from './subsonic.js';
import { parseStructuredLyrics, parseLegacyLyrics } from './lyrics.js';
import { MODES, nextMode } from './playback-ui.js';

const CACHE_KEY = 'zmusic-player-state';
const TIME_EMIT_STEP = 0.25;
const LYRICS_CACHE_MAX = 40;

const initialState = {
  queue: [],
  index: -1,
  playing: false,
  currentTime: 0,
  duration: 0,
  volume: 0.8,
  mode: 'sequence',
  error: '',
  config: null,
  ready: false,
  source: null, // { type: 'album' | 'playlist' | ..., id, name, songs? }
  lyrics: { songId: '', status: 'idle', lines: [], synced: false, error: '' },
  timer: emptyTimer(),
};

function emptyTimer() {
  return { active: false, type: '', endsAt: 0, minutes: 0, tracksLeft: 0, tracksTotal: 0, clock: '' };
}

function normalizeTimer(saved) {
  if (!saved || typeof saved !== 'object' || !saved.active) return emptyTimer();
  const type = ['minutes', 'clock', 'tracks'].includes(saved.type) ? saved.type : '';
  if (!type) return emptyTimer();
  if (type === 'tracks') {
    const left = Math.max(0, Math.round(Number(saved.tracksLeft) || 0));
    if (left <= 0) return emptyTimer();
    return {
      ...emptyTimer(),
      active: true,
      type,
      tracksLeft: left,
      tracksTotal: Math.max(left, Math.round(Number(saved.tracksTotal) || left)),
    };
  }
  const endsAt = Number(saved.endsAt) || 0;
  if (endsAt <= Date.now()) return emptyTimer();
  return {
    ...emptyTimer(),
    active: true,
    type,
    endsAt,
    minutes: Math.max(0, Number(saved.minutes) || 0),
    clock: String(saved.clock || ''),
  };
}

const state = { ...initialState };
let api = null;
let audio = null;
let initialized = false;
let lastEmitTime = -1;
const listeners = new Set();

/* 歌词缓存与能力探测 */
const lyricsCache = new Map();
const lyricsCapability = { bySongId: true, legacy: true };
let lyricsToken = 0;

/* 已预加载的封面 URL，避免重复请求 */
const preloadedCovers = new Set();

/* 定时停止：按分钟/指定时刻的倒计时器（按曲目数在 ended 时递减，不需要定时器） */
let timerInterval = null;

function timerNeedsTick() {
  return state.timer.active && (state.timer.type === 'minutes' || state.timer.type === 'clock');
}

function stopTimerTick() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function ensureTimerTick() {
  if (timerNeedsTick()) {
    if (!timerInterval) timerInterval = setInterval(timerTick, 1000);
  } else {
    stopTimerTick();
  }
}

function timerTick() {
  if (!timerNeedsTick()) {
    stopTimerTick();
    return;
  }
  if (state.timer.endsAt <= Date.now()) {
    fireTimer();
    return;
  }
  emit();
}

/** 定时到点：暂停播放并清除定时 */
function fireTimer() {
  stopTimerTick();
  state.timer = emptyTimer();
  if (audio) {
    try {
      audio.pause();
    } catch {
      // 忽略暂停失败
    }
  }
  state.playing = false;
  persist();
  emit();
}

/** 单曲循环在启用「按曲目定时」时改为手动重播，否则原生 loop 不会触发 ended，定时永远不会结束 */
function shouldUseNativeLoop() {
  return state.mode === 'single' && !(state.timer.active && state.timer.type === 'tracks');
}

function syncLoopFlag() {
  if (audio) audio.loop = shouldUseNativeLoop();
}

function emit() {
  const snapshot = { ...state };
  listeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch (error) {
      console.warn('[zmusic] 播放状态订阅回调出错', error);
    }
  });
  syncMediaSession();
}

function normalizeMode(saved) {
  if (saved && MODES.includes(saved.mode)) return saved.mode;
  if (!saved) return 'sequence';
  if (saved.repeat === 'one') return 'single';
  if (saved.shuffle) return 'shuffle';
  if (saved.repeat === 'all') return 'loop';
  return 'sequence';
}

function persist() {
  if (!api || !api.localCache) return;
  const sourceMeta = state.source
    ? { type: state.source.type || '', id: state.source.id || '', name: state.source.name || '' }
    : null;
  api.localCache.user
    .set(CACHE_KEY, {
      queue: state.queue,
      index: state.index,
      volume: state.volume,
      mode: state.mode,
      source: sourceMeta,
      timer: state.timer.active ? state.timer : null,
    })
    .catch(() => {
      // 缓存失败不影响播放
    });
}

function currentSong() {
  return state.index >= 0 ? state.queue[state.index] : null;
}

function ensureAudio() {
  if (audio) return audio;
  audio = document.createElement('audio');
  audio.preload = 'auto';
  audio.style.display = 'none';
  audio.addEventListener('timeupdate', () => {
    const t = audio.currentTime || 0;
    state.currentTime = t;
    if (t === 0 || Math.abs(t - lastEmitTime) >= TIME_EMIT_STEP) {
      lastEmitTime = t;
      emit();
    }
  });
  audio.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audio.duration)) state.duration = audio.duration;
    emit();
  });
  audio.addEventListener('play', () => {
    state.playing = true;
    state.error = '';
    emit();
  });
  audio.addEventListener('pause', () => {
    state.playing = false;
    emit();
  });
  audio.addEventListener('ended', () => {
    // 1) 按曲目数定时：每播完一首递减，归零即停止
    if (state.timer.active && state.timer.type === 'tracks') {
      const left = state.timer.tracksLeft - 1;
      if (left <= 0) {
        fireTimer();
        return;
      }
      state.timer = { ...state.timer, tracksLeft: left };
      persist();
      emit();
    }
    // 2) 单曲循环：原生 loop 关闭时（按曲目定时）手动重播当前曲目
    if (state.mode === 'single') {
      try {
        audio.currentTime = 0;
        state.currentTime = 0;
        lastEmitTime = -1;
        emit();
        const result = audio.play();
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch {
        playCurrent();
      }
      return;
    }
    goTo(1, true);
  });
  audio.addEventListener('error', () => {
    state.playing = false;
    state.error = '音频加载失败，请检查「播放地址」是否可被浏览器访问';
    emit();
  });
  document.body.appendChild(audio);
  return audio;
}

/** 组件初始化时调用，注入平台 API 并恢复上次状态 */
export async function initPlayer(platformApi) {
  if (platformApi) api = platformApi;
  if (initialized) {
    if (!state.config) {
      state.config = await loadConfig(api);
      emit();
    }
    return;
  }
  initialized = true;
  try {
    if (api && api.localCache) {
      const saved = await api.localCache.user.get(CACHE_KEY);
      if (saved && typeof saved === 'object') {
        state.queue = Array.isArray(saved.queue) ? saved.queue : [];
        state.index = Number.isInteger(saved.index) ? saved.index : -1;
        state.volume = typeof saved.volume === 'number' ? saved.volume : 0.8;
        state.mode = normalizeMode(saved);
        state.source =
          saved.source && typeof saved.source === 'object'
            ? {
              type: saved.source.type || '',
              id: saved.source.id || '',
              name: saved.source.name || '',
              songs: null,
            }
            : null;
        if (state.index >= state.queue.length) state.index = state.queue.length - 1;
      }
      if (saved && typeof saved === 'object') {
        state.timer = normalizeTimer(saved.timer);
      }
    }
  } catch (error) {
    console.warn('[zmusic] 恢复播放状态失败', error);
  }
  state.config = await loadConfig(api);
  state.ready = true;
  ensureMediaSession();
  emit();
  const song = currentSong();
  if (song) scheduleLyrics(song);
}

export async function refreshConfig() {
  const previous = state.config;
  state.config = await loadConfig(api);
  const changed =
    !previous ||
    !state.config ||
    previous.apiBase !== state.config.apiBase ||
    previous.streamBase !== state.config.streamBase ||
    previous.username !== state.config.username ||
    previous.password !== state.config.password;
  if (changed) {
    clearUrlCache();
    lyricsCache.clear();
    lyricsCapability.bySongId = true;
    lyricsCapability.legacy = true;
    preloadedCovers.clear();
  }
  ensureMediaSession();
  emit();
  const song = currentSong();
  if (song && changed) scheduleLyrics(song);
  return state.config;
}

export function getState() {
  return { ...state };
}

export function subscribe(listener) {
  listeners.add(listener);
  listener(getState());
  ensureTimerTick();
  return () => listeners.delete(listener);
}

/** 用新的歌曲列表开始播放；meta 用于记录来源（专辑/歌单），供卡片展开曲目清单使用 */
export function playQueue(songs, index = 0, meta = null) {
  if (!Array.isArray(songs) || songs.length === 0) return;
  state.queue = songs.slice();
  state.index = Math.max(0, Math.min(index, songs.length - 1));
  if (meta && (meta.type === 'album' || meta.type === 'playlist')) {
    state.source = {
      type: meta.type,
      id: meta.id || '',
      name: meta.name || '',
      songs: songs.slice(),
    };
  } else {
    state.source = null;
  }
  persist();
  playCurrent();
}

/** 追加到当前播放队列（不立即播放） */
export function enqueue(songs) {
  if (!Array.isArray(songs) || songs.length === 0) return;
  state.queue = [...state.queue, ...songs];
  persist();
  emit();
}

/** 随便听听：从极音乐乐库随机取一批歌曲并立即播放 */
export async function playRandomFromLibrary(size = 30) {
  const config = state.config;
  if (!config || !config.apiBase) {
    state.error = '尚未配置极音乐连接信息';
    emit();
    return false;
  }
  try {
    const response = await subsonicCall(api, config, 'getRandomSongs', { size });
    let songs = asArray(response?.randomSongs?.song);
    if (songs.length === 0) {
      // 兼容不支持 getRandomSongs 的服务：随机取一张专辑再取其中的歌曲
      const albumRes = await subsonicCall(api, config, 'getAlbumList2', { type: 'random', size: 8 });
      const albums = asArray(albumRes?.albumList2?.album);
      const pick = albums[Math.floor(Math.random() * albums.length)];
      if (pick) {
        const album = await subsonicCall(api, config, 'getAlbum', { id: pick.id });
        songs = asArray(album?.album?.song);
      }
    }
    if (songs.length === 0) {
      state.error = '乐库中暂无可随机播放的歌曲';
      emit();
      return false;
    }
    state.error = '';
    playQueue(songs, 0, null);
    return true;
  } catch (error) {
    state.error = `随机播放失败：${error?.message || error}`;
    emit();
    return false;
  }
}

/** 当前应展示的曲目清单：优先当前歌曲所属专辑/歌单，来源不明时显示播放队列 */
export function getTrackList() {
  const source = state.source;
  if (source && Array.isArray(source.songs) && source.songs.length > 0) {
    return { title: source.name || '', type: source.type || '', songs: source.songs };
  }
  return { title: '', type: '', songs: state.queue };
}

/** 播放展开清单里的第 index 首歌 */
export function playTrackAt(index) {
  const list = getTrackList().songs;
  const song = list[index];
  if (!song) return;
  const queueIndex = state.queue.findIndex((item) => item.id === song.id);
  if (queueIndex >= 0) {
    state.index = queueIndex;
    persist();
    playCurrent();
    return;
  }
  const source = state.source;
  playQueue(
    list,
    index,
    source ? { type: source.type, id: source.id, name: source.name } : null,
  );
}

export function playCurrent() {
  const song = currentSong();
  if (!song) return;
  if (!state.config || !state.config.apiBase) {
    state.error = '尚未配置极音乐连接信息';
    emit();
    return;
  }
  scheduleLyrics(song);
  try {
    const element = ensureAudio();
    element.loop = shouldUseNativeLoop();
    element.src = getStreamUrl(state.config, song.id);
    element.volume = state.volume;
    state.currentTime = 0;
    lastEmitTime = -1;
    state.duration = Number(song.duration) || 0;
    state.error = '';
    emit();
    preloadNeighbors();
    const result = element.play();
    if (result && typeof result.catch === 'function') {
      result.catch(() => {
        state.error = '浏览器阻止了自动播放，请手动点击播放按钮';
        emit();
      });
    }
  } catch (error) {
    state.error = error && error.message ? error.message : '播放失败';
    emit();
  }
}

export function togglePlay() {
  const song = currentSong();
  if (!song) {
    if (state.queue.length > 0) playCurrent();
    return;
  }
  const element = ensureAudio();
  // 页面刷新后队列从缓存恢复，但 <audio> 还没装载音源：必须先走 playCurrent 设置 src
  if (!element.getAttribute('src')) {
    playCurrent();
    return;
  }
  if (element.paused) {
    const result = element.play();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } else {
    element.pause();
  }
}

/** 重播当前歌曲（回到开头并播放） */
export function restart() {
  const song = currentSong();
  if (!song) return;
  if (!audio || !audio.getAttribute('src')) {
    playCurrent();
    return;
  }
  try {
    audio.currentTime = 0;
    state.currentTime = 0;
    lastEmitTime = -1;
    state.error = '';
    emit();
    const result = audio.play();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch {
    playCurrent();
  }
}

/** direction: 1 下一首，-1 上一首 */
export function goTo(direction, fromEnded = false) {
  const len = state.queue.length;
  if (len === 0) return;

  if (state.mode === 'shuffle' && direction > 0) {
    let next = state.index;
    if (len > 1) {
      for (let guard = 0; guard < 20 && next === state.index; guard += 1) {
        next = Math.floor(Math.random() * len);
      }
    }
    state.index = next;
    persist();
    playCurrent();
    return;
  }

  let next = state.index + direction;
  if (next < 0) {
    next = state.mode === 'loop' && fromEnded ? len - 1 : 0;
  } else if (next >= len) {
    next = state.mode === 'loop' ? 0 : len - 1;
  }
  if (next === state.index && fromEnded && state.mode === 'sequence') {
    state.playing = false;
    emit();
    return;
  }
  state.index = next;
  persist();
  playCurrent();
}

export function seek(seconds) {
  const element = ensureAudio();
  if (!currentSong() || !Number.isFinite(element.duration)) return;
  element.currentTime = Math.max(0, Math.min(seconds, element.duration));
  state.currentTime = element.currentTime;
  lastEmitTime = element.currentTime;
  emit();
}

export function setVolume(value) {
  const volume = Math.max(0, Math.min(1, Number(value) || 0));
  state.volume = volume;
  if (audio) audio.volume = volume;
  persist();
  emit();
}

/** 设置播放模式：sequence | loop | single | shuffle */
export function setMode(mode) {
  if (!MODES.includes(mode) || state.mode === mode) return;
  state.mode = mode;
  syncLoopFlag();
  persist();
  emit();
}

/** 切换到下一个播放模式 */
export function cycleMode() {
  setMode(nextMode(state.mode));
}

export function clearError() {
  state.error = '';
  emit();
}

/* ------------------------------------------------------------------ */
/* 定时停止                                                            */
/* ------------------------------------------------------------------ */

/** 按分钟定时停止（支持小数，最小 0.05 分钟） */
export function setTimerMinutes(minutes) {
  const value = Number(minutes);
  if (!Number.isFinite(value) || value <= 0) return;
  const m = Math.max(0.05, Math.min(600, value));
  state.timer = {
    ...emptyTimer(),
    active: true,
    type: 'minutes',
    endsAt: Date.now() + m * 60000,
    minutes: m,
  };
  stopTimerTick();
  syncLoopFlag();
  ensureTimerTick();
  persist();
  emit();
}

/** 再播完 count 首后停止（1 表示播完当前歌曲） */
export function setTimerTracks(count) {
  const value = Math.round(Number(count));
  if (!Number.isFinite(value) || value <= 0) return;
  const n = Math.max(1, Math.min(99, value));
  state.timer = { ...emptyTimer(), active: true, type: 'tracks', tracksLeft: n, tracksTotal: n };
  stopTimerTick();
  syncLoopFlag();
  persist();
  emit();
}

/** 在指定时刻停止（HH:MM；已过则顺延到次日） */
export function setTimerClock(hhmm) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!match) return;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  if (hours > 23 || mins > 59) return;
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, mins, 0, 0);
  if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
  state.timer = {
    ...emptyTimer(),
    active: true,
    type: 'clock',
    endsAt: target.getTime(),
    clock: `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`,
  };
  stopTimerTick();
  syncLoopFlag();
  ensureTimerTick();
  persist();
  emit();
}

/** 取消定时停止 */
export function clearTimer() {
  if (!state.timer.active) return;
  state.timer = emptyTimer();
  stopTimerTick();
  syncLoopFlag();
  persist();
  emit();
}

export function coverUrlForSong(song, size = 300) {
  if (!song || !state.config) return '';
  const id = song.coverArt || song.parent || song.albumId;
  if (!id) return '';
  return getCoverUrl(state.config, id, size);
}

export function currentCoverUrl(size = 300) {
  return coverUrlForSong(currentSong(), size);
}

/* ------------------------------------------------------------------ */
/* 封面预加载                                                          */
/* ------------------------------------------------------------------ */

function preloadCover(song, size = 200) {
  if (!song || !state.config) return;
  const id = song.coverArt || song.parent || song.albumId;
  if (!id) return;
  const url = getCoverUrl(state.config, id, size);
  if (!url || preloadedCovers.has(url)) return;
  preloadedCovers.add(url);
  if (preloadedCovers.size > 80) preloadedCovers.clear();
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
}

function preloadNeighbors() {
  const len = state.queue.length;
  if (len <= 1) return;
  let nextIndex = state.index + 1;
  if (nextIndex >= len) nextIndex = state.mode === 'loop' ? 0 : -1;
  if (nextIndex >= 0) preloadCover(state.queue[nextIndex], 200);
  if (state.index - 1 >= 0) preloadCover(state.queue[state.index - 1], 200);
}

/* ------------------------------------------------------------------ */
/* 歌词                                                                */
/* ------------------------------------------------------------------ */

function emptyLyrics() {
  return { songId: '', status: 'idle', lines: [], synced: false, error: '' };
}

function isUnsupportedError(error) {
  if (error && error.subsonicCode === 0) return true;
  return /unknown method|not supported|not found|不支持|404/i.test(String(error?.message || ''));
}

async function requestLyrics(song) {
  const config = state.config;
  if (!api || !config || !config.apiBase) return { status: 'empty', lines: [], synced: false };

  if (lyricsCapability.bySongId) {
    try {
      const response = await subsonicCall(api, config, 'getLyricsBySongId', { id: song.id });
      const parsed = parseStructuredLyrics(response);
      if (parsed) return { status: 'ready', ...parsed };
    } catch (error) {
      if (isUnsupportedError(error)) lyricsCapability.bySongId = false;
    }
  }

  if (lyricsCapability.legacy) {
    try {
      const response = await subsonicCall(api, config, 'getLyrics', {
        artist: song.artist || '',
        title: song.title || '',
      });
      const parsed = parseLegacyLyrics(response);
      if (parsed) return { status: 'ready', ...parsed };
    } catch (error) {
      if (isUnsupportedError(error)) lyricsCapability.legacy = false;
    }
  }

  return { status: 'empty', lines: [], synced: false };
}

function scheduleLyrics(song) {
  const token = (lyricsToken += 1);
  if (!song) {
    state.lyrics = emptyLyrics();
    emit();
    return;
  }
  const cached = lyricsCache.get(song.id);
  if (cached) {
    state.lyrics = { songId: song.id, ...cached };
    emit();
    return;
  }
  state.lyrics = { songId: song.id, status: 'loading', lines: [], synced: false, error: '' };
  emit();
  if (!api || !state.config || !state.config.apiBase) {
    state.lyrics = { songId: song.id, status: 'empty', lines: [], synced: false, error: '' };
    emit();
    return;
  }
  requestLyrics(song)
    .then((result) => {
      if (result.status === 'ready' && result.lines.length > 0) {
        if (lyricsCache.size >= LYRICS_CACHE_MAX) {
          const first = lyricsCache.keys().next().value;
          lyricsCache.delete(first);
        }
        lyricsCache.set(song.id, result);
      }
      if (lyricsToken !== token) return;
      state.lyrics = { songId: song.id, ...result };
      emit();
    })
    .catch((error) => {
      if (lyricsToken !== token) return;
      state.lyrics = {
        songId: song.id,
        status: 'empty',
        lines: [],
        synced: false,
        error: error?.message || '',
      };
      emit();
    });
}

/* ------------------------------------------------------------------ */
/* 系统媒体控制（Media Session API）                                     */
/* ------------------------------------------------------------------ */

const mediaSessionState = {
  handlersBound: false,
  metadataKey: '',
  playbackState: '',
  lastPositionSync: 0,
};

function mediaSessionAvailable() {
  return typeof navigator !== 'undefined' && 'mediaSession' in navigator;
}

function updateMediaSessionPosition() {
  if (!mediaSessionAvailable()) return;
  const session = navigator.mediaSession;
  if (typeof session.setPositionState !== 'function') return;
  const duration = audio && Number.isFinite(audio.duration) && audio.duration > 0
    ? audio.duration
    : Number(state.duration) || 0;
  if (!(duration > 0)) return;
  const position = Math.min(Math.max(0, state.currentTime || 0), duration);
  try {
    session.setPositionState({
      duration,
      playbackRate: (audio && audio.playbackRate) || 1,
      position,
    });
  } catch {
    // 某些浏览器在位置越界或未加载媒体时会抛错，忽略即可
  }
}

/**
 * 把当前歌曲与播放状态同步到浏览器 / 操作系统媒体控制中心：
 * Chrome 工具栏媒体按钮、系统媒体键（播放/暂停/上一首/下一首）与锁屏控件，
 * 都依赖这里设置的 metadata、playbackState 与 action handler。
 */
function syncMediaSession(forcePosition = false) {
  if (!mediaSessionAvailable()) return;
  const session = navigator.mediaSession;
  const song = currentSong();
  const cover = song ? coverUrlForSong(song, 512) : '';
  const album = song ? (song.album || state.source?.name || '') : '';
  const metadataKey = song
    ? [song.id, song.title || '', song.artist || '', album, cover].join('|')
    : '';
  if (metadataKey !== mediaSessionState.metadataKey) {
    mediaSessionState.metadataKey = metadataKey;
    forcePosition = true;
    try {
      if (!song) {
        session.metadata = null;
      } else {
        const info = {
          title: song.title || song.path || '未知歌曲',
          artist: song.artist || '未知歌手',
          album,
          artwork: cover ? [{ src: cover, sizes: '512x512' }] : [],
        };
        const MediaMetadataCtor = globalThis.MediaMetadata;
        session.metadata = typeof MediaMetadataCtor === 'function'
          ? new MediaMetadataCtor(info)
          : info;
      }
    } catch {
      // 忽略元数据设置失败
    }
  }
  const playbackState = !song ? 'none' : (state.playing ? 'playing' : 'paused');
  if (playbackState !== mediaSessionState.playbackState) {
    mediaSessionState.playbackState = playbackState;
    forcePosition = true;
    try {
      session.playbackState = playbackState;
    } catch {
      // 忽略不支持 playbackState 的浏览器
    }
  }
  const now = Date.now();
  if (forcePosition || (state.playing && now - mediaSessionState.lastPositionSync >= 1000)) {
    mediaSessionState.lastPositionSync = now;
    updateMediaSessionPosition();
  }
}

function clearMediaSession() {
  if (!mediaSessionAvailable()) return;
  const session = navigator.mediaSession;
  try {
    session.metadata = null;
    session.playbackState = 'none';
    if (typeof session.setPositionState === 'function') session.setPositionState();
  } catch {
    // 忽略清理失败
  }
  mediaSessionState.metadataKey = '';
  mediaSessionState.playbackState = '';
}

function ensureMediaSession() {
  if (!mediaSessionAvailable()) return;
  const session = navigator.mediaSession;
  if (!mediaSessionState.handlersBound) {
    mediaSessionState.handlersBound = true;
    const bind = (action, handler) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // 浏览器不支持该动作时跳过
      }
    };
    bind('play', () => {
      if (!currentSong()) return;
      const element = ensureAudio();
      if (!element.getAttribute('src')) {
        playCurrent();
        return;
      }
      if (element.paused) {
        const result = element.play();
        if (result && typeof result.catch === 'function') result.catch(() => {});
      }
    });
    bind('pause', () => {
      if (!audio) return;
      try {
        audio.pause();
      } catch {
        // 忽略暂停失败
      }
    });
    bind('stop', () => {
      if (!audio) return;
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch {
        // 忽略停止失败
      }
      state.playing = false;
      state.currentTime = 0;
      lastEmitTime = -1;
      emit();
    });
    bind('previoustrack', () => goTo(-1));
    bind('nexttrack', () => goTo(1));
    bind('seekto', (details) => {
      if (details && Number.isFinite(details.seekTime)) seek(details.seekTime);
    });
    bind('seekbackward', (details) => {
      seek((state.currentTime || 0) - (details?.seekOffset || 10));
    });
    bind('seekforward', (details) => {
      seek((state.currentTime || 0) + (details?.seekOffset || 10));
    });
  }
  syncMediaSession(true);
}

/* ------------------------------------------------------------------ */
/* 红心歌曲（Subsonic star / unstar）                                    */
/* ------------------------------------------------------------------ */

function patchSongStarred(songId, starred) {
  const patch = (list) => {
    if (!Array.isArray(list)) return list;
    return list.map((item) => {
      if (!item || item.id !== songId) return item;
      if (starred) return { ...item, starred: new Date().toISOString() };
      const { starred: _omit, ...rest } = item;
      return rest;
    });
  };
  state.queue = patch(state.queue);
  if (state.source && Array.isArray(state.source.songs)) {
    state.source = { ...state.source, songs: patch(state.source.songs) };
  }
}

/** 切换当前歌曲红心：调用极音乐 Subsonic 的 star / unstar 接口并同步本地队列状态 */
export async function toggleCurrentStarred() {
  const song = currentSong();
  if (!song) return { ok: false, error: '暂无正在播放的歌曲' };
  if (!state.config || !state.config.apiBase) {
    return { ok: false, error: '尚未配置极音乐连接信息' };
  }
  const next = !song.starred;
  try {
    await subsonicCall(api, state.config, next ? 'star' : 'unstar', { id: song.id });
  } catch (error) {
    state.error = `红心标记失败：${error?.message || error}`;
    emit();
    return { ok: false, error: error?.message || String(error) };
  }
  state.error = '';
  patchSongStarred(song.id, next);
  persist();
  emit();
  return { ok: true, starred: next };
}

/** 组件卸载时调用；所有订阅者离开后释放音频资源 */
export function unsubscribe(listener) {
  listeners.delete(listener);
  if (listeners.size === 0) {
    stopTimerTick();
  }
  if (listeners.size === 0) {
    clearMediaSession();
  }
  if (listeners.size === 0 && audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    audio.remove();
    audio = null;
  }
}
