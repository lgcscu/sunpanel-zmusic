/**
 * 单例播放控制器
 *
 * 小部件与音乐库主页面共享同一个 <audio> 实例，避免两处同时播放。
 * 状态通过订阅机制推送给组件，队列与音量存入用户级缓存。
 */

import { getStreamUrl, getCoverUrl, loadConfig } from './subsonic.js';

const CACHE_KEY = 'zmusic-player-state';

const initialState = {
  queue: [],
  index: -1,
  playing: false,
  currentTime: 0,
  duration: 0,
  volume: 0.8,
  repeat: 'off', // off | all | one
  shuffle: false,
  error: '',
  config: null,
  ready: false,
};

const state = { ...initialState };
let api = null;
let audio = null;
let initialized = false;
const listeners = new Set();

function emit() {
  const snapshot = { ...state };
  listeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch (error) {
      console.warn('[zmusic] 播放状态订阅回调出错', error);
    }
  });
}

function persist() {
  if (!api || !api.localCache) return;
  api.localCache.user
    .set(CACHE_KEY, {
      queue: state.queue,
      index: state.index,
      volume: state.volume,
      repeat: state.repeat,
      shuffle: state.shuffle,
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
  audio.preload = 'metadata';
  audio.style.display = 'none';
  audio.addEventListener('timeupdate', () => {
    state.currentTime = audio.currentTime || 0;
    emit();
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
    if (state.repeat === 'one') {
      audio.currentTime = 0;
      audio.play().catch(() => {});
      return;
    }
    const isLast = state.index >= state.queue.length - 1;
    if (isLast && state.repeat === 'off') {
      state.playing = false;
      emit();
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
    state.config = await loadConfig(api);
    emit();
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
        state.repeat = ['off', 'all', 'one'].includes(saved.repeat) ? saved.repeat : 'off';
        state.shuffle = Boolean(saved.shuffle);
      }
    }
  } catch (error) {
    console.warn('[zmusic] 恢复播放状态失败', error);
  }
  state.config = await loadConfig(api);
  state.ready = true;
  emit();
}

export async function refreshConfig() {
  state.config = await loadConfig(api);
  emit();
  return state.config;
}

export function getState() {
  return { ...state };
}

export function subscribe(listener) {
  listeners.add(listener);
  listener(getState());
  return () => listeners.delete(listener);
}

/** 用新的歌曲列表开始播放 */
export function playQueue(songs, index = 0) {
  if (!Array.isArray(songs) || songs.length === 0) return;
  state.queue = songs.slice();
  state.index = Math.max(0, Math.min(index, songs.length - 1));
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

export function playCurrent() {
  const song = currentSong();
  if (!song) return;
  if (!state.config || !state.config.apiBase) {
    state.error = '尚未配置极音乐连接信息';
    emit();
    return;
  }
  try {
    const element = ensureAudio();
    element.src = getStreamUrl(state.config, song.id);
    element.volume = state.volume;
    element.load();
    state.currentTime = 0;
    state.duration = Number(song.duration) || 0;
    state.error = '';
    emit();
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
  if (!currentSong()) {
    if (state.queue.length > 0) playCurrent();
    return;
  }
  const element = ensureAudio();
  if (element.paused) {
    const result = element.play();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } else {
    element.pause();
  }
}

/** direction: 1 下一首，-1 上一首 */
export function goTo(direction, fromEnded = false) {
  if (state.queue.length === 0) return;
  let next = state.index + direction;
  if (state.shuffle && !fromEnded) {
    next = Math.floor(Math.random() * state.queue.length);
  } else if (next < 0) {
    next = state.queue.length - 1;
  } else if (next >= state.queue.length) {
    next = state.repeat === 'off' && !fromEnded ? state.queue.length - 1 : 0;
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
  emit();
}

export function setVolume(value) {
  const volume = Math.max(0, Math.min(1, Number(value) || 0));
  state.volume = volume;
  if (audio) audio.volume = volume;
  persist();
  emit();
}

export function toggleRepeat() {
  const order = ['off', 'all', 'one'];
  state.repeat = order[(order.indexOf(state.repeat) + 1) % order.length];
  persist();
  emit();
}

export function toggleShuffle() {
  state.shuffle = !state.shuffle;
  persist();
  emit();
}

export function clearError() {
  state.error = '';
  emit();
}

export function currentCoverUrl(size = 300) {
  const song = currentSong();
  if (!song || !state.config) return '';
  if (song.coverArt) return getCoverUrl(state.config, song.coverArt, size);
  if (song.parent) return getCoverUrl(state.config, song.parent, size);
  return '';
}

/** 组件卸载时调用；所有订阅者离开后释放音频资源 */
export function unsubscribe(listener) {
  listeners.delete(listener);
  if (listeners.size === 0 && audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    audio.remove();
    audio = null;
  }
}
