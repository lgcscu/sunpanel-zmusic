/**
 * 歌词解析（Subsonic / OpenSubsonic / LRC）
 *
 * 运行时会依次尝试：
 *   1. getLyricsBySongId —— OpenSubsonic songLyrics 扩展，可返回逐行带时间戳的歌词；
 *   2. getLyrics —— Subsonic 经典接口，按 歌手 + 歌名 返回纯文本或 LRC 文本。
 * 支持逐行时间戳、行结束时间（end）以及增强 LRC / OpenSubsonic 词级时间戳，
 * 用于逐字渐进着色；两者都不可用或无歌词时由播放器状态降级为空歌词，不影响播放。
 */

import { asArray } from './subsonic.js';

const LRC_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TAG = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;

function stampToSeconds(min, sec, fracRaw) {
  const frac = fracRaw ? Number(`0.${fracRaw}`) : 0;
  return Number(min) * 60 + Number(sec) + frac;
}

/** 解析增强 LRC 中的行内逐字时间戳，如 <00:12.34>我<00:12.60>爱 */
function parseInlineWords(content, lineStart) {
  WORD_TAG.lastIndex = 0;
  const matches = [];
  let match = WORD_TAG.exec(content);
  while (match) {
    matches.push({
      time: stampToSeconds(match[1], match[2], match[3]),
      index: match.index,
      end: match.index + match[0].length,
    });
    match = WORD_TAG.exec(content);
  }
  if (matches.length === 0) return null;

  const words = [];
  if (matches[0].index > 0) {
    const prefix = content.slice(0, matches[0].index).trim();
    if (prefix) words.push({ time: lineStart, text: prefix });
  }
  for (let i = 0; i < matches.length; i += 1) {
    const from = matches[i].end;
    const to = i + 1 < matches.length ? matches[i + 1].index : content.length;
    const text = content.slice(from, to).trim();
    if (text) words.push({ time: matches[i].time, text });
  }
  return words.length > 0 ? words : null;
}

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
        stamps.push(stampToSeconds(match[1], match[2], match[3]));
        match = LRC_TAG.exec(raw);
      }
      if (stamps.length === 0) return;
      const content = raw.replace(LRC_TAG, '').trim();
      if (!content) return;
      stamps.forEach((time) => {
        const words = parseInlineWords(content, time);
        lines.push({
          time,
          text: words ? words.map((w) => w.text).join('') : content,
          words,
        });
      });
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

function parseWordCues(value) {
  const list = asArray(value);
  if (list.length === 0) return null;
  const words = list
    .map((item) => ({
      time: Math.max(0, (Number(item?.start ?? item?.time) || 0) / 1000),
      text: String(item?.value ?? item?.text ?? '').trim(),
    }))
    .filter((word) => word.text);
  return words.length > 0 ? words : null;
}

/** 解析 OpenSubsonic getLyricsBySongId 响应 */
export function parseStructuredLyrics(response) {
  const list = asArray(response?.lyricsList?.structuredLyrics);
  if (list.length === 0) return null;

  const synced = list.find((item) => item?.synced && asArray(item.line).length > 0);
  if (synced) {
    const offset = (Number(synced.offset) || 0) / 1000;
    const lines = asArray(synced.line)
      .map((line) => {
        const start = Math.max(0, (Number(line?.start) || 0) / 1000 - offset);
        const endRaw = line?.end;
        const end = endRaw !== undefined && endRaw !== null
          ? Math.max(0, (Number(endRaw) || 0) / 1000 - offset)
          : null;
        const text = String(line?.value ?? '').trim();
        const words = parseWordCues(line?.words || line?.cues || line?.agents);
        return {
          time: start,
          ...(end && end > start ? { end } : {}),
          text,
          ...(words ? { words } : {}),
        };
      })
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
