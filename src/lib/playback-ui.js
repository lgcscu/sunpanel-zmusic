/**
 * 播放模式常量与通用 SVG 图标（卡片与音乐库共用）
 */

import { html } from 'lit';
import { SWITCH_LIBRARY_ICON } from './switch-icon-data.js';
import { MI_ICON } from './mi-icon-data.js';

/** 播放模式枚举：仅保留 顺序循环 / 随机播放 / 单曲循环 三种 */
export const MODES = ['loop', 'shuffle', 'single'];

/** 菜单展示顺序 */
export const MODE_ORDER = ['loop', 'shuffle', 'single'];

export const MODE_LABEL_KEY = {
  loop: 'MODE_LOOP',
  shuffle: 'MODE_SHUFFLE',
  single: 'MODE_SINGLE',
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
/** 收藏红心（实心，激活时着色） */
export const ICON_HEART = svg(
  'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z',
);
/** 一键切换媒体库：三色循环箭头彩色图标 */
export const ICON_SWITCH_LIBRARY = html`<img class="switch-icon" src=${SWITCH_LIBRARY_ICON} alt="" />`;
/** 顺序循环：圆润的双箭头循环（网易云风格线性图标） */
export const ICON_REPEAT = html`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
  <path d="M16.6 2.6 20 6l-3.4 3.4" />
  <path d="M20 6H8.2A4.7 4.7 0 0 0 3.5 10.7v.8" />
  <path d="M7.4 21.4 4 18l3.4-3.4" />
  <path d="M4 18h11.8a4.7 4.7 0 0 0 4.7-4.7v-.8" />
</svg>`;
/** 随机播放：交叉双箭头 */
export const ICON_SHUFFLE = html`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
  <path d="M3 6.8h2.9c1.5 0 2.9.7 3.7 2l4.9 6.4c.8 1.3 2.2 2 3.7 2h2.4" />
  <path d="M17.7 14 21 17.2l-3.3 3.2" />
  <path d="M3 17.2h2.9c1.5 0 2.9-.7 3.7-2l4.9-6.4c.8-1.3 2.2-2 3.7-2h2.4" />
  <path d="M17.7 3.6 21 6.8l-3.3 3.2" />
</svg>`;
export const ICON_SEQUENCE = ICON_REPEAT;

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

/** 投放到小爱音箱 */
export const ICON_SPEAKER = html`<svg viewBox="0 0 24 24" aria-hidden="true">
  <path fill="currentColor" d="M3 9v6h4l5 4V5L7 9H3zm12.5 3a3.5 3.5 0 0 0-2-3.16v6.32A3.5 3.5 0 0 0 15.5 12zM13 3.2v2.06a6.8 6.8 0 0 1 0 13.48v2.06a8.8 8.8 0 0 0 0-17.6z" />
</svg>`;

/** 小爱音箱投放（用户提供的图标，内联 data URL，全平台一致） */
export const ICON_MI = html`<img class="mi-icon" src=${MI_ICON} alt="" />`;

/** 随便听听：双音符图标（SVG 绘制，避免系统缺少音乐符号字体时显示空白） */
export const ICON_RANDOM_LISTEN = html`<svg viewBox="0 0 24 24" aria-hidden="true">
  <path
    fill="currentColor"
    d="M20 4v11.2a3.2 3.2 0 1 1-2-2.96V7.3l-8 1.7v7.2a3.2 3.2 0 1 1-2-2.96V6.1L20 4z"
  />
</svg>`;

export function modeIcon(mode) {
  if (mode === 'shuffle') return ICON_SHUFFLE;
  return ICON_REPEAT;
}

/** 播放模式图标按钮的内部结构（单曲循环的数字 1 位于循环图标正中） */
export function modeButtonInner(mode) {
  return html`${modeIcon(mode)}${mode === 'single'
    ? html`<span class="mode-badge" aria-hidden="true">1</span>`
    : ''}`;
}
