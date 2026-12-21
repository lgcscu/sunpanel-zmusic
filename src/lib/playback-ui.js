/**
 * 播放模式常量与通用 SVG 图标（卡片与音乐库共用）
 */

import { html } from 'lit';

/** 播放模式枚举：顺序播放 / 顺序循环 / 单曲循环 / 随机播放 */
export const MODES = ['sequence', 'loop', 'single', 'shuffle'];

/** 菜单展示顺序（单曲循环、随机播放、顺序播放、顺序循环） */
export const MODE_ORDER = ['single', 'shuffle', 'sequence', 'loop'];

export const MODE_LABEL_KEY = {
  sequence: 'MODE_SEQUENCE',
  loop: 'MODE_LOOP',
  single: 'MODE_SINGLE',
  shuffle: 'MODE_SHUFFLE',
};

export function nextMode(mode) {
  const index = MODES.indexOf(mode);
  return MODES[(index < 0 ? 0 : index + 1) % MODES.length];
}

export const MUSIC_ICON = html`
  <svg viewBox="0 0 24 24" width="48" height="48" aria-hidden="true">
    <path
      fill="currentColor"
      d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6zm2 14a2 2 0 1 1-2-2 2 2 0 0 1 2 2z"
    />
  </svg>
`;

const svg = (path) => html`<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d=${path} /></svg>`;

export const ICON_PLAY = svg('M8 5v14l11-7z');
export const ICON_PAUSE = svg('M7 5h4v14H7zm6 0h4v14h-4z');
export const ICON_PREV = svg('M6 6h2v12H6zm3.5 6 8.5 6V6z');
export const ICON_NEXT = svg('M16 6h2v12h-2zM6 6l8.5 6L6 18z');
export const ICON_REPLAY = svg(
  'M12 5V2L7 6l5 4V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7z',
);
export const ICON_REPEAT = svg(
  'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z',
);
export const ICON_SHUFFLE = svg(
  'M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z',
);
export const ICON_SEQUENCE = svg(
  'M4 6h16v2H4zm0 5h10v2H4zm0 5h10v2H4zm12.5-1.5L18 13l3.5 3.5L18 20l-1.5-1.5L18.5 16.5h-4v-2h4l-2-2z',
);

export const ICON_TIMER = html`<svg viewBox="0 0 24 24" aria-hidden="true">
  <circle cx="12" cy="13.2" r="7.6" fill="none" stroke="currentColor" stroke-width="2" />
  <path
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    d="M12 8.8v4.6l3 1.8M9.2 2.6h5.6"
  />
</svg>`;

/** 随便听听：高音谱号（𝄞）符号图标 */
export const ICON_RANDOM_LISTEN = html`<span class="clef-glyph" aria-hidden="true">𝄞</span>`;

export function modeIcon(mode) {
  if (mode === 'loop' || mode === 'single') return ICON_REPEAT;
  if (mode === 'shuffle') return ICON_SHUFFLE;
  return ICON_SEQUENCE;
}

/** 播放模式图标按钮的内部结构（单曲循环带 1 角标） */
export function modeButtonInner(mode) {
  return html`${modeIcon(mode)}${mode === 'single'
    ? html`<span class="mode-badge" aria-hidden="true">1</span>`
    : ''}`;
}
