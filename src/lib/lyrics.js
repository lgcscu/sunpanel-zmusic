/**
 * 歌词解析（Subsonic / OpenSubsonic）
 *
 * 运行时会依次尝试：
 *   1. getLyricsBySongId —— OpenSubsonic songLyrics 扩展，可返回逐行带时间戳的歌词；
 *   2. getLyrics —— Subsonic 经典接口，按 歌手 + 歌名 返回纯文本或 LRC 文本。
 * 两者都不可用或无歌词时由播放器状态降级为空歌词，不影响播放。
 */

import { asArray } from './subsonic.js';

const LRC_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

/** 解析 LRC 文本为逐行歌词；时间统一为秒 */
export function parseLrc(text) {
  const lines = [];
  String(text || '')
    .split(/\r?\n/)
    .forEach((raw) => {
      LRC_TAG.lastIndex = 0;
      const stamps = [];
      let match = LRC_TAG.exec(raw);
      while (match) {
        const min = Number(match[1]) || 0;
        const sec = Number(match[2]) || 0;
        const fracRaw = match[3] || '';
        const frac = fracRaw ? Number(`0.${fracRaw}`) : 0;
        stamps.push(min * 60 + sec + frac);
        match = LRC_TAG.exec(raw);
      }
      if (stamps.length === 0) return;
      const content = raw.replace(LRC_TAG, '').trim();
      if (!content) return;
      stamps.forEach((time) => lines.push({ time, text: content }));
    });
  if (lines.length === 0) return null;
  lines.sort((a, b) => a.time - b.time);
  return { synced: true, lines };
}

/** 纯文本歌词按行拆分 */
export function parsePlainLyrics(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\[[a-z]+:.*?\]/gi, '').trim())
    .filter(Boolean)
    .map((line) => ({ time: 0, text: line }));
  if (lines.length === 0) return null;
  return { synced: false, lines };
}

/** 解析 OpenSubsonic getLyricsBySongId 响应 */
export function parseStructuredLyrics(response) {
  const list = asArray(response?.lyricsList?.structuredLyrics);
  if (list.length === 0) return null;

  const synced = list.find((item) => item?.synced && asArray(item.line).length > 0);
  if (synced) {
    const offset = (Number(synced.offset) || 0) / 1000;
    const lines = asArray(synced.line)
      .map((line) => ({
        time: Math.max(0, (Number(line?.start) || 0) / 1000 + offset),
        text: String(line?.value ?? '').trim(),
      }))
      .filter((line) => line.text);
    if (lines.length > 0) return { synced: true, lines };
  }

  const plain = list.find((item) => asArray(item.line).length > 0);
  if (plain) {
    const lines = asArray(plain.line)
      .map((line) => ({ time: 0, text: String(line?.value ?? '').trim() }))
      .filter((line) => line.text);
    if (lines.length > 0) return { synced: false, lines };
  }
  return null;
}

/** 解析 Subsonic getLyrics 响应（value 可能是字符串、对象或数组） */
export function parseLegacyLyrics(response) {
  const raw = response?.lyrics;
  let text = '';
  if (typeof raw === 'string') {
    text = raw;
  } else if (Array.isArray(raw)) {
    text = raw
      .map((item) => (typeof item === 'string' ? item : item?.value || item?.lyric || ''))
      .filter(Boolean)
      .join('\n');
  } else if (raw && typeof raw === 'object') {
    text = raw.value || raw.lyric || raw.text || '';
  }
  if (!text || !text.trim()) return null;
  return parseLrc(text) || parsePlainLyrics(text);
}
