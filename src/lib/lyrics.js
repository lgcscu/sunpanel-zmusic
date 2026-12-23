/**
 * 歌词解析（Subsonic / OpenSubsonic / LRC）
 *
 * 运行时会依次尝试：
 *   1. getLyricsBySongId —— OpenSubsonic songLyrics 扩展，可返回逐行带时间戳的歌词；
 *   2. getLyrics —— Subsonic 经典接口，按 歌手 + 歌名 返回纯文本或 LRC 文本。
 *
 * 时间轴规范（参考 lrc-kit / Musly / OpenSubsonic structuredLyrics）：
 *   - 行起点严格来自时间戳，行终点取「下一行起点 - 1ms」，最后一行取歌曲时长或 start + 5s；
 *   - 支持 LRC [offset:±N]（毫秒，正值表示歌词提前）与 OpenSubsonic offset；
 *   - 只有真实词级时间戳（增强 LRC <mm:ss.xx> / line.words）才保留 words，
 *     否则不做按字数均摊的假逐字动画，由渲染层做整行平滑强调；
 *   - 渲染时钟统一使用 audio.currentTime，避免 timeupdate 节流（约 4Hz）造成滞后或跳变。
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

/**
 * 统一规范化时间轴：行区间无缝衔接、词级 cue 补齐 end、剔除假逐字。
 * duration 为歌曲总时长（秒），未知时末行按 start + 5s 收尾。
 */
export function normalizeLyricsLines(parsed, duration = 0) {
  if (!parsed || !Array.isArray(parsed.lines) || parsed.lines.length === 0) return parsed;
  const lines = parsed.lines
    .map((line) => ({
      time: Math.max(0, Number(line.time) || 0),
      text: String(line.text || '').trim(),
      ...(line.end != null ? { end: Math.max(0, Number(line.end) || 0) } : {}),
      ...(Array.isArray(line.words) && line.words.length ? { words: line.words } : {}),
    }))
    .filter((line) => line.text)
    .sort((a, b) => a.time - b.time);

  lines.forEach((line, index) => {
    const next = lines[index + 1];
    const limit = next
      ? next.time - 0.001
      : (Number(duration) > 0 ? Math.max(Number(duration), line.time) : line.time + 5);
    let end = line.end != null && line.end > line.time ? Math.min(line.end, limit) : limit;
    if (!(end > line.time + 0.05)) end = line.time + 0.5;
    line.end = end;

    if (line.words && line.words.length) {
      const words = line.words
        .map((word) => ({
          time: Math.max(line.time, Number(word.time) || 0),
          end: word.end != null ? Number(word.end) || 0 : null,
          text: String(word.text || '').trim(),
        }))
        .filter((word) => word.text)
        .sort((a, b) => a.time - b.time);
      words.forEach((word, wordIndex) => {
        const nextWord = words[wordIndex + 1];
        word.end = nextWord ? Math.min(nextWord.time, end) : end;
        if (!(word.end > word.time)) word.end = Math.min(end, word.time + 0.15);
      });
      line.words = words;
      line.wordSynced = true;
    } else {
      delete line.words;
      line.wordSynced = false;
    }
  });

  return { ...parsed, lines };
}

/** 解析 LRC 文本为逐行歌词；时间统一为秒 */
export function parseLrc(text) {
  const raw = String(text || '');
  const offsetMatch = /\[offset:\s*([+-]?\d+)\s*\]/i.exec(raw);
  const offsetMs = offsetMatch ? Number(offsetMatch[1]) : 0;
  const offsetSec = Number.isFinite(offsetMs) ? offsetMs / 1000 : 0;

  const lines = [];
  raw.split(/\r?\n/).forEach((row) => {
    LRC_TAG.lastIndex = 0;
    const stamps = [];
    let match = LRC_TAG.exec(row);
    while (match) {
      stamps.push(Math.max(0, stampToSeconds(match[1], match[2], match[3]) - offsetSec));
      match = LRC_TAG.exec(row);
    }
    if (stamps.length === 0) return;
    const content = row.replace(LRC_TAG, '').trim();
    if (!content) return;
    stamps.forEach((time) => {
      const words = parseInlineWords(content, time);
      lines.push({
        time,
        text: words ? words.map((w) => w.text).join('') : content,
        ...(words ? { words } : {}),
      });
    });
  });
  if (lines.length === 0) return null;
  lines.sort((a, b) => a.time - b.time);
  return normalizeLyricsLines({ synced: true, lines });
}

/** 纯文本歌词按行拆分 */
export function parsePlainLyrics(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\[[a-z]+:.*?\]/gi, '').trim())
    .filter(Boolean)
    .map((line) => ({ time: 0, text: line }));
  if (lines.length === 0) return null;
  return normalizeLyricsLines({ synced: false, lines });
}

function parseWordCues(value) {
  const list = asArray(value);
  if (list.length === 0) return null;
  const words = list
    .map((item) => ({
      time: Math.max(0, (Number(item?.start ?? item?.time) || 0) / 1000),
      end: item?.end != null ? (Number(item.end) || 0) / 1000 : null,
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
    if (lines.length > 0) return normalizeLyricsLines({ synced: true, lines });
  }

  const plain = list.find((item) => asArray(item.line).length > 0);
  if (plain) {
    const lines = asArray(plain.line)
      .map((line) => ({ time: 0, text: String(line?.value ?? '').trim() }))
      .filter((line) => line.text);
    if (lines.length > 0) return normalizeLyricsLines({ synced: false, lines });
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
