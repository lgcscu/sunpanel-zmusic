import { SunPanelWidgetElement } from '@sun-panel/micro-app';
import { html, css, nothing } from 'lit';
import * as player from '../lib/player.js';
import { formatDuration, loadConfig, saveConfig, isConfigured, isAbsConfig } from '../lib/subsonic.js';
import { absGenericCover } from '../lib/audiobookshelf.js';
import {
  MUSIC_ICON,
  ICON_PLAY,
  ICON_PAUSE,
  ICON_PREV,
  ICON_NEXT,
  ICON_TIMER,
  ICON_HEART,
  ICON_SWITCH_LIBRARY,
  ICON_MI,
  ICON_RANDOM_LISTEN,
  modeButtonInner,
  MODE_LABEL_KEY,
} from '../lib/playback-ui.js';
import { APP_ICON } from '../lib/icon-data.js';
import { BRAND_ICONS, SLOT_BRAND } from '../lib/brand-icons.js';

const LYRICS_SIZES = new Set(['2x4', '4x4']);
/** 下一版仅支持 2×2 及以上尺寸；旧尺寸卡片显示调整提示 */
const SUPPORTED_SIZES = new Set(['2x2', '2x4', '4x4']);
/** 触屏无操作后自动收起控件的延时（毫秒） */
const CONTROLS_HIDE_DELAY = 4000;

/** 有声书媒体库下替换的文案键：把「歌曲/曲目/歌词/红心」换成「章节/收藏」语境 */
const ABS_TEXT_MAP = {
  TIMER_TRACK_UNIT: 'ABS_UNIT_CHAPTER',
  TIMER_GROUP_TRACKS: 'ABS_TIMER_GROUP_CHAPTERS',
  TIMER_TRACKS_CURRENT: 'ABS_TIMER_CURRENT_CHAPTER',
  TIMER_TRACKS_3: 'ABS_TIMER_3_CHAPTERS',
  TIMER_TRACKS_5: 'ABS_TIMER_5_CHAPTERS',
  WIDGET_TRACKLIST: 'ABS_CHAPTER_LIST',
  WIDGET_TRACKLIST_SHOW: 'ABS_CHAPTER_LIST_SHOW',
  WIDGET_TRACKLIST_HIDE: 'ABS_CHAPTER_LIST_HIDE',
  WIDGET_PREV: 'ABS_SEEK_BACK',
  WIDGET_NEXT: 'ABS_SEEK_FORWARD',
  WIDGET_FAVORITE_DONE: 'ABS_FAVORITE_DONE',
  WIDGET_FAVORITE_UNDONE: 'ABS_FAVORITE_UNDONE',
  WIDGET_FAVORITE_FAIL: 'ABS_FAVORITE_FAIL',
  WIDGET_NO_LYRICS: 'ABS_NO_CHAPTERS',
};
const GRAPHEME_SEGMENTER = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter('zh', { granularity: 'grapheme' })
  : null;

/** 按视觉字符（字素簇）拆分歌词，避免 emoji / 组合字符被切开 */
function splitChars(text) {
  const value = String(text || '');
  if (GRAPHEME_SEGMENTER) {
    return Array.from(GRAPHEME_SEGMENTER.segment(value), (item) => item.segment);
  }
  return Array.from(value);
}

/** 把 #rrggbb 与不透明度百分比转成 rgba()，用于纯色卡片的透明度 */
function solidColorWithOpacity(hex, opacity) {
  const value = /^#[0-9a-fA-F]{6}$/.test(hex || '') ? hex : '#101827';
  const r = parseInt(value.slice(1, 3), 16);
  const g = parseInt(value.slice(3, 5), 16);
  const b = parseInt(value.slice(5, 7), 16);
  const alpha = Math.min(100, Math.max(10, Number(opacity) || 100)) / 100;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** 解析 #rrggbb */
function hexToRgb(hex) {
  const value = /^#[0-9a-fA-F]{6}$/.test(hex || '') ? hex : '#101827';
  return [
    parseInt(value.slice(1, 3), 16),
    parseInt(value.slice(3, 5), 16),
    parseInt(value.slice(5, 7), 16),
  ];
}

/* ---------------------- 封面取色背景（网易云式模糊色块） ---------------------- */

/** 封面调色板缓存：url -> [r,g,b] 数组（提取失败缓存 null，避免重复请求） */
const coverPaletteCache = new Map();

function mixRgb(from, to, ratio) {
  const t = Math.min(1, Math.max(0, ratio));
  return [
    Math.round(from[0] + (to[0] - from[0]) * t),
    Math.round(from[1] + (to[1] - from[1]) * t),
    Math.round(from[2] + (to[2] - from[2]) * t),
  ];
}

/** 把 32×32 封面缩略像素量化成 3 个有区分的代表色：鲜艳色加权、过亮/过暗像素跳过 */
function quantizeCoverPalette(data) {
  const buckets = new Map();
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 160) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
    const sat = max === 0 ? 0 : (max - min) / max;
    if (lum < 0.07 || lum > 0.95) continue;
    const weight = 0.35 + sat * 1.6 + (1 - Math.abs(lum - 0.52) * 2) * 0.3;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { r: 0, g: 0, b: 0, w: 0 };
      buckets.set(key, bucket);
    }
    bucket.r += r * weight;
    bucket.g += g * weight;
    bucket.b += b * weight;
    bucket.w += weight;
  }
  const list = [...buckets.values()]
    .filter((b) => b.w > 0)
    .map((b) => ({ r: b.r / b.w, g: b.g / b.w, b: b.b / b.w, w: b.w }))
    .sort((a, b) => b.w - a.w);
  if (!list.length) return null;
  const picked = [];
  for (const item of list) {
    const distinct = picked.every((p) => Math.hypot(p.r - item.r, p.g - item.g, p.b - item.b) > 52);
    if (distinct) picked.push(item);
    if (picked.length >= 3) break;
  }
  if (!picked.length) picked.push(list[0]);
  while (picked.length < 2) picked.push(picked[0]);
  while (picked.length < 3) picked.push(picked[1]);
  return picked.slice(0, 3).map((c) => [Math.round(c.r), Math.round(c.g), Math.round(c.b)]);
}

/** 用离屏 canvas 从封面取主色；跨域受限时返回 null（降级为 CSS 模糊封面色块） */
function extractCoverPalette(url) {
  if (!url) return Promise.resolve(null);
  if (coverPaletteCache.has(url)) return Promise.resolve(coverPaletteCache.get(url));
  return new Promise((resolve) => {
    if (typeof Image === 'undefined' || typeof document === 'undefined') {
      coverPaletteCache.set(url, null);
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    const finish = (value) => {
      coverPaletteCache.set(url, value || null);
      resolve(value || null);
    };
    img.onload = () => {
      try {
        const size = 32;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return finish(null);
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        finish(quantizeCoverPalette(data));
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = url;
  });
}

/** 由主色生成暗调模糊色块背景（不含原图），保证白字与图标始终清晰可读 */
function coverPaletteGradient(palette) {
  const dark = [9, 13, 26];
  const [c1, c2, c3] = palette;
  const glow1 = mixRgb(c1, dark, 0.26);
  const glow2 = mixRgb(c2, dark, 0.3);
  const base1 = mixRgb(c1, dark, 0.5);
  const base2 = mixRgb(c2, dark, 0.56);
  const base3 = mixRgb(c3, dark, 0.62);
  const css = (c, a = 1) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;
  return [
    `radial-gradient(115% 95% at 14% 10%, ${css(glow1, 0.95)} 0%, ${css(glow1, 0)} 62%)`,
    `radial-gradient(110% 95% at 88% 92%, ${css(glow2, 0.9)} 0%, ${css(glow2, 0)} 64%)`,
    `linear-gradient(155deg, ${css(base1)} 0%, ${css(base2)} 52%, ${css(base3)} 100%)`,
  ].join(', ');
}

/** WCAG 相对亮度（0 黑 ~ 1 白） */
function relativeLuminance(rgb) {
  const channels = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

/**
 * 按卡片实际底色计算歌词文字变量：
 * 浅色卡片（纯色浅底 / 浅色玻璃）使用深色文字，深色卡片使用浅色文字；
 * 未渲染歌词、已播歌词、加载提示与滚动带都跟随，避免固定白色在浅底上看不清。
 */
function lyricThemeVars(display, darkMode) {
  const [sr, sg, sb] = hexToRgb(display.cardSolidColor);
  const alpha = Math.min(100, Math.max(10, Number(display.cardSolidOpacity) || 100)) / 100;
  const backdrop = darkMode ? [15, 20, 32] : [248, 250, 252];
  const tone = display.cardTone;
  // glass / system 使用 .glass 自身半透明深色叠加在页面底色上
  const glassAlpha = tone === 'glass' ? 0.4 : 0.62;
  let base;
  if (tone === 'solid') {
    base = [
      sr * alpha + backdrop[0] * (1 - alpha),
      sg * alpha + backdrop[1] * (1 - alpha),
      sb * alpha + backdrop[2] * (1 - alpha),
    ];
  } else {
    base = [
      15 * glassAlpha + backdrop[0] * (1 - glassAlpha),
      20 * glassAlpha + backdrop[1] * (1 - glassAlpha),
      32 * glassAlpha + backdrop[2] * (1 - glassAlpha),
    ];
  }
  const light = relativeLuminance(base) > 0.45;
  if (light) {
    return {
      '--zm-lyric-idle': 'rgba(15, 23, 42, 0.66)',
      '--zm-lyric-past': 'rgba(15, 23, 42, 0.42)',
      '--zm-lyric-empty': 'rgba(15, 23, 42, 0.7)',
      '--zm-lyric-char': 'rgba(15, 23, 42, 0.72)',
      '--zm-lyric-shadow': '0 1px 0 rgba(255, 255, 255, 0.6)',
      '--zm-lyric-grad': 'linear-gradient(90deg, #0891b2 0%, #4f46e5 46%, #c026d3 100%)',
      '--zm-ticker-idle': 'rgba(15, 23, 42, 0.48)',
      '--zm-ticker-active': 'rgba(15, 23, 42, 0.86)',
      '--zm-ticker-dim': '0.72',
      '--zm-ticker-shadow': 'none',
    };
  }
  return {
    '--zm-lyric-idle': 'rgba(255, 255, 255, 0.62)',
    '--zm-lyric-past': 'rgba(255, 255, 255, 0.42)',
    '--zm-lyric-empty': 'rgba(255, 255, 255, 0.72)',
    '--zm-lyric-char': 'rgba(255, 255, 255, 0.74)',
    '--zm-lyric-shadow': '0 1px 2px rgba(0, 0, 0, 0.45)',
    '--zm-lyric-grad': 'linear-gradient(90deg, #67e8f9 0%, #818cf8 46%, #e879f9 100%)',
    '--zm-ticker-idle': 'rgba(255, 255, 255, 0.36)',
    '--zm-ticker-active': 'rgba(255, 255, 255, 0.78)',
    '--zm-ticker-dim': '0.55',
    '--zm-ticker-shadow': '0 1px 4px rgba(0, 0, 0, 0.55)',
  };
}

export class Widget extends SunPanelWidgetElement {
  static properties = {
    spCtx: { type: Object, attribute: false },
    playback: { type: Object, attribute: false },
    display: { type: Object, attribute: false },
    tracklistOpen: { type: Boolean, attribute: false },
    trackPage: { type: Number, attribute: false },
    timerMenuOpen: { type: Boolean, attribute: false },
    timerCustomMinutes: { type: String, attribute: false },
    timerClockValue: { type: String, attribute: false },
    timerError: { type: String, attribute: false },
    favToast: { type: String, attribute: false },
    dismissedPlaybackError: { type: String, attribute: false },
    controlsRevealed: { type: Boolean, attribute: false },
  };

  constructor() {
    super();
    this.playback = player.getState();
    this.display = {
      showCover: true,
      showControls: true,
      coverStyle: 'square',
      showLyrics: true,
      showFavorite: true,
      cardTone: 'cover',
      cardRadius: 'system',
      controlsMode: 'hover',
      brandIcon: 'zmusic',
      cardSolidColor: '#101827',
      cardSolidOpacity: 100,
      activeLibrary: null,
    };
    this.tracklistOpen = false;
    this.trackPage = 0;
    this.timerMenuOpen = false;
    this.timerCustomMinutes = '';
    this.timerClockValue = '';
    this.timerError = '';
    this._unsubscribe = null;
    this._lastLyricIndex = -2;
    this._lastLyricSong = '';
    this._docPointerHandler = null;
    this._docKeyHandler = null;
    this._randomPending = false;
    this._tickerRaf = 0;
    this._visibilityHandler = null;
    this.favToast = '';
    this.dismissedPlaybackError = '';
    this._favPending = false;
    this._favToastTimer = 0;
    this._configRevision = -1;
    // 控件自动显隐（触屏点按显隐 + 桌面 hover 让位）
    this.controlsRevealed = false;
    this._touchUi = false;
    this._coarseQuery = null;
    this._onCoarseChange = null;
    this._docControlsHandler = null;
    this._hideTimer = 0;
    this._visHideHandler = null;
    this._guardHandler = null;
    this._progressDragging = false;
    this._progressUpHandler = null;
    this._speakerBusy = false;
    this._switchingLib = false;
    this._pendingSwitch = null;
    // 卡片封面取色背景（模糊色块，非原图）交叉淡入
    this._bgUrl = '';
    this._bgPrevUrl = '';
    this._bgFlip = false;
    this._bgPalette = null;
    this._bgTriedUrl = '';
    // 歌词窗口拖动浏览
    this._lyricDragging = false;
    this._lyricManual = false;
    this._lyricDragStartY = 0;
    this._lyricDragStartTop = 0;
    this._lyricDragMoved = false;
    this._lyricManualTimer = 0;
    this._lyricDownHandler = null;
    this._lyricMoveHandler = null;
    this._lyricUpHandler = null;
  }

  onInitialized() {
    this._widgetId = this.spCtx?.widgetInfo?.widgetId || '';
    this._cardConfig = null;
    this._absDefaultView = null;
    this._syncDisplay(this.spCtx?.widgetInfo?.config, this.playback?.config);
    this._unsubscribe = player.subscribe((snapshot) => {
      const prevError = this.playback?.error || '';
      this.playback = snapshot;
      if (snapshot.error && snapshot.error !== prevError) this.dismissedPlaybackError = '';
      // 仅响应本卡片（或旧版无 widgetId）的配置变更，避免其他卡片保存影响本卡外观
      if (snapshot.configRevision !== this._configRevision
        && (!this._widgetId || !snapshot.configWidgetId || snapshot.configWidgetId === this._widgetId)) {
        this._configRevision = snapshot.configRevision;
        if (this._widgetId && snapshot.configWidgetId === this._widgetId) {
          this._cardConfig = snapshot.config || this._cardConfig;
        }
        this._syncDisplay(snapshot.config || this.spCtx?.widgetInfo?.config, this._cardConfig);
        this.requestUpdate();
      }
    });
    // 仅在点击播放/控制类交互时才激活本卡连接；点卡片本体不会切换全局播放器，
    // 避免一张卡片的操作改变其他卡片的外观与媒体库
    if (this._widgetId && !this._activateHandler) {
      this._activateHandler = (event) => {
        const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
        const interactive = path.some((node) => {
          const cls = node?.classList;
          return cls && (cls.contains('controls') || cls.contains('controls-layer')
            || cls.contains('timer-menu') || cls.contains('track-panel')
            || cls.contains('track-toggle') || cls.contains('head-actions')
            || cls.contains('head-btn') || cls.contains('open-main')
            || cls.contains('progress-row') || cls.contains('progress'));
        });
        if (interactive) player.activateWidget(this._widgetId);
      };
      this.addEventListener('click', this._activateHandler, true);
    }
    this._initControlsAutoHide();
    if (typeof document !== 'undefined' && !this._visibilityHandler) {
      this._visibilityHandler = () => {
        if (document.hidden) {
          this._hideControls();
          return;
        }
        if (this._view?.playing) this._ensureLyricAnimation();
      };
      document.addEventListener('visibilitychange', this._visibilityHandler);
    }
    player.initPlayer(this.spCtx?.api).then(async () => {
      if (!this._widgetId) return;
      const cfg = await loadConfig(this.spCtx?.api, this._widgetId);
      this._cardConfig = cfg;
      this._syncDisplay(this.spCtx?.widgetInfo?.config, cfg);
      this.requestUpdate();
      // 有声书卡片默认展示「正在收听」的书籍，点播放即按服务端进度续播
      if (this._isAbs) this._loadAbsDefault();
      // 卡片初始化不抢占全局连接：只有用户点击播放/控制时才激活本卡片
    }).catch((error) => {
      console.warn('[zmusic] 初始化播放器失败', error);
    });
  }

  /** 有声书卡片无本槽位播放快照时，拉取服务端「继续收听」中的最近书籍用于展示 */
  async _loadAbsDefault() {
    const slot = this._activeSlot;
    if (player.getSlotView(slot, this._cardConfig)) return;
    try {
      const view = await player.fetchAbsContinueView(this._cardConfig);
      if (view && this._isAbs) {
        this._absDefaultView = view;
        this.requestUpdate();
      }
    } catch (error) {
      console.warn('[zmusic] 读取正在收听的书籍失败', error);
    }
  }

  onWidgetInfoChanged(newWidgetInfo) {
    this._widgetId = newWidgetInfo?.widgetId || this._widgetId || '';
    this._syncDisplay(newWidgetInfo?.config, this._cardConfig || this.playback?.config);
  }

  _syncDisplay(config, fallbackConfig = null) {
    // Sun-Panel 切换卡片尺寸时只带 widgetInfo.config 的空对象或旧值：
    // 必须以已保存的全局配置为底，只覆盖平台明确提供的字段，避免外观被重置为默认。
    const base = fallbackConfig && typeof fallbackConfig === 'object' ? fallbackConfig : null;
    const override = {};
    if (config && typeof config === 'object') {
      Object.keys(config).forEach((key) => {
        if (config[key] !== undefined && config[key] !== null) override[key] = config[key];
      });
    }
    if (!base && Object.keys(override).length === 0) return;
    const source = base ? { ...base, ...override } : override;
    const style = ['square', 'vinyl', 'disc'].includes(source.coverStyle)
      ? source.coverStyle
      : 'square';
    this.display = {
      showCover: source.showCover ?? true,
      // 显示选项已从设置页移除：播放控件始终可唤出，显隐交互动画固定为「悬停 / 点按让位」
      showControls: true,
      coverStyle: style,
      showLyrics: source.showLyrics ?? true,
      showFavorite: source.showFavorite ?? true,
      cardTone: source.cardTone === 'solid' ? 'solid' : 'cover',
      cardRadius: ['system', 'small', 'medium', 'large'].includes(source.cardRadius) ? source.cardRadius : 'system',
      controlsMode: 'hover',
      brandIcon: ['auto', 'zmusic', 'navidrome', 'audiobookshelf'].includes(source.brandIcon)
        ? source.brandIcon
        : 'auto',
      cardSolidColor: /^#[0-9a-fA-F]{6}$/.test(source.cardSolidColor || '') ? source.cardSolidColor : '#101827',
      cardSolidOpacity: Math.min(100, Math.max(10, Number(source.cardSolidOpacity) || 100)),
      activeLibrary: ['lib1', 'lib2', 'lib3'].includes(source.activeLibrary) ? source.activeLibrary : null,
    };
  }

  /** 当前卡片绑定的媒体库槽位：只由本卡片自身配置决定，不随其他卡片切换 */
  get _activeSlot() {
    return this.display.activeLibrary
      || this._cardConfig?.activeLibrary
      || 'lib1';
  }

  /** 本卡片自己的连接配置（不读取全局生效配置） */
  get _slotConfig() {
    const slot = this._activeSlot;
    return this._cardConfig?.libraries?.[slot] || this._cardConfig || null;
  }

  /** 当前媒体库是否开启歌词显示（音乐库 1 / 2 各自独立配置；有声书始终显示章节行） */
  get _showLyrics() {
    const lib = this._cardConfig?.libraries?.[this._activeSlot];
    if (lib && typeof lib.showLyrics === 'boolean') return lib.showLyrics;
    return this.display.showLyrics !== false;
  }

  /**
   * 本卡片的展示视图：
   * - 当前正由本卡片驱动播放时，显示实时播放状态；
   * - 其余卡片显示各自媒体库槽位的最近内容（有声书默认显示正在收听的书籍），
   *   因此点一张卡片的播放/切库不会改变其他卡片的外观与内容。
   */
  get _view() {
    const live = this.playback || {};
    // 本卡与当前生效播放配置等价（同媒体库连接与槽位）也视为活跃，
    // 避免多张同库卡片只有“最后一次点击”的那张显示播放态/音箱图标旋转
    const active = Boolean(this._widgetId) && (live.configWidgetId === this._widgetId
      || (live.config && this._cardConfig && player.samePlaybackConfig(this._cardConfig, live.config)));
    const cfg = this._slotConfig || live.config || null;
    const libraryType = isAbsConfig(cfg) ? 'audiobookshelf' : 'subsonic';
    const idleLyrics = { status: 'idle', lines: [], songId: '' };
    if (active) return live;
    const slotView = player.getSlotView(this._activeSlot, this._cardConfig);
    const view = slotView || this._absDefaultView;
    if (view) {
      return {
        ...live,
        ...view,
        config: cfg,
        libraryType,
        playing: false,
        lyrics: idleLyrics,
      };
    }
    return {
      ...live,
      queue: [],
      index: -1,
      currentTime: 0,
      duration: 0,
      source: null,
      playing: false,
      lyrics: idleLyrics,
      config: cfg,
      libraryType,
    };
  }

  /** 实际显示的卡片品牌图标键：auto 时跟随本卡片设置的媒体库，手动选择后固定 */
  get _effectiveBrandKey() {
    return this.display.brandIcon === 'auto'
      ? (SLOT_BRAND[this._activeSlot] || 'zmusic')
      : this.display.brandIcon;
  }

  get _brandIcon() {
    return BRAND_ICONS[this._effectiveBrandKey] || APP_ICON;
  }

  /** 纯黑胶碟片中心图标：与右上角入口同源，默认跟随媒体库设置 */
  get _libraryIcon() {
    return this._brandIcon;
  }

  get _configured() {
    return Boolean(this._slotConfig?.apiBase || this._view.config?.apiBase);
  }

  /** 当前媒体库是否为 Audiobookshelf 官方 API */
  get _isAbs() {
    return this._view.libraryType === 'audiobookshelf';
  }

  /** 随媒体库类型切换文案，未定义映射的键保持原文；有声书快进/快退填入当前步长 */
  _t(key) {
    const text = this.t(this._isAbs && ABS_TEXT_MAP[key] ? ABS_TEXT_MAP[key] : key);
    if (this._isAbs && text.includes('{n}')) {
      return text.replace('{n}', String(player.getAbsSkipSeconds()));
    }
    return text;
  }

  _timerUnit() {
    return this._t('TIMER_TRACK_UNIT');
  }

  /** 播放/暂停：有声书未装载章节队列时按服务端进度直接续播正在收听的书籍 */
  _playToggle(event) {
    event?.stopPropagation?.();
    if (this._isAbs && this._absDefaultView
      && !player.getSlotView(this._activeSlot, this._cardConfig)) {
      player.loadAbsBook(this._absDefaultView.source.id).catch((error) => {
        console.warn('[zmusic] 有声书续播失败', error);
      });
      return;
    }
    player.togglePlay();
  }

  get _song() {
    const view = this._view;
    return view.index >= 0 ? view.queue?.[view.index] : null;
  }

  /** 有声书：歌名区改为书名 + 作者 + 演播者；章节名放在原歌词区 */
  get _metaSong() {
    const song = this._song;
    if (!song || !this._isAbs || !song.abs) return song || {};
    const abs = song.abs;
    return {
      ...song,
      title: abs.bookTitle || song.title,
      artist: abs.author || '',
      album: abs.narrator ? `${this.t('ABS_NARRATOR')}${abs.narrator}` : '',
    };
  }

  get _size() {
    return this.spCtx?.widgetInfo?.gridSize || '2x2';
  }

  get _artStyle() {
    return this.display.coverStyle || 'square';
  }

  _openMain() {
    if (this._widgetId) player.activateWidget(this._widgetId);
    this.spCtx?.api?.window?.open({
      componentName: 'zmusic-main',
      title: this.t('WIDGET_OPEN'),
      customParam: { widgetId: this._widgetId },
    });
  }

  _openSettings() {
    if (this._widgetId) player.activateWidget(this._widgetId);
    this.spCtx?.api?.window?.open({
      componentName: 'zmusic-config',
      title: this.t('CFG_TITLE_EDIT'),
      customParam: { widgetId: this._widgetId },
    });
  }

  /** 卡片为 2×2 / 2×4 / 4×4 之外的不支持尺寸 */
  get _sizeSupported() {
    return SUPPORTED_SIZES.has(this._size);
  }

  /** 触屏/无 hover 设备：点按唤出控件并 4 秒无操作收起；桌面端走 hover 显隐 */
  get _isTouchUi() {
    return this._touchUi || !this.display || typeof this._touchUi !== 'boolean';
  }

  /** 控件被占用（拖动进度条 / 弹层 / 清单 / 投放连接 / 收藏提交 / 歌词拖动）时钉住不收起 */
  get _controlsPinned() {
    return Boolean(
      this.timerMenuOpen
      || this.tracklistOpen
      || this._progressDragging
      || this._speakerBusy
      || this._favPending
      || this._lyricDragging,
    );
  }

  _initControlsAutoHide() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (typeof window.matchMedia === 'function' && !this._coarseQuery) {
      const mq = window.matchMedia('(hover: none), (pointer: coarse)');
      this._coarseQuery = mq;
      this._touchUi = Boolean(mq.matches);
      this._onCoarseChange = (event) => {
        this._touchUi = Boolean(event.matches);
        if (!this._touchUi) this._hideControls();
        this.requestUpdate();
      };
      if (mq.addEventListener) mq.addEventListener('change', this._onCoarseChange);
      else if (mq.addListener) mq.addListener(this._onCoarseChange);
    }
    if (!this._docControlsHandler) {
      // 按最近一次指针类型判断交互模式：手指/触控笔 -> 点按显隐，鼠标 -> hover 显隐
      this._docControlsHandler = (event) => {
        const type = event.pointerType || '';
        if (type === 'touch' || type === 'pen') {
          if (!this._touchUi) {
            this._touchUi = true;
            this.requestUpdate();
          }
        } else if (type === 'mouse') {
          if (this._touchUi) {
            this._touchUi = false;
            this.controlsRevealed = false;
            this.requestUpdate();
          }
          return;
        }
        const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
        const inside = path.includes(this);
        if (!inside) {
          if (this.controlsRevealed) this._hideControls();
          return;
        }
        // 控件展示期间卡片内任意触摸/点按都重置 4 秒闲置计时
        if (this.controlsRevealed) this._refreshHideTimer();
      };
      document.addEventListener('pointerdown', this._docControlsHandler, true);
    }
    if (!this._guardHandler) {
      // 触屏隐藏态：第一下只唤出控件，吞掉本次点击（顶行按钮始终可直接操作）
      this._guardHandler = (event) => {
        if (!this._touchUi || this.controlsRevealed) return;
        if (!this._sizeSupported) return;
        const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
        if (path.some((node) => node?.classList && (
          node.classList.contains('head-actions')
          || node.classList.contains('open-main')
          || node.classList.contains('setup-btn')
          || node.classList.contains('progress-row')
        ))) return;
        event.stopPropagation();
        event.preventDefault();
        this._revealControls();
      };
      this.addEventListener('click', this._guardHandler, true);
    }
    if (!this._hoverHandler) {
      // 桌面鼠标：移入卡片即显控件并切换为 hover 模式，移出卡片立即收起（与触屏点按逻辑区分）；
      // 即使初始媒体查询误判为触屏，只要鼠标在卡片上移动就会自动纠回鼠标模式
      this._hoverHandler = (event) => {
        const type = event.pointerType || 'mouse';
        if (type !== 'mouse') return;
        if (event.type === 'pointerleave') {
          this._hoverInside = false;
          if (this._touchUi) return;
          if (this._controlsPinned) return;
          this._hideControls();
          return;
        }
        this._hoverInside = true;
        if (this._touchUi) {
          this._touchUi = false;
          this.requestUpdate();
        }
        if (!this.display?.showControls) return;
        if (!this.controlsRevealed) this._revealControls();
      };
      this.addEventListener('pointerenter', this._hoverHandler);
      this.addEventListener('pointermove', this._hoverHandler);
      this.addEventListener('pointerleave', this._hoverHandler);
    }
  }

  _teardownControlsAutoHide() {
    if (this._coarseQuery && this._onCoarseChange) {
      if (this._coarseQuery.removeEventListener) this._coarseQuery.removeEventListener('change', this._onCoarseChange);
      else if (this._coarseQuery.removeListener) this._coarseQuery.removeListener(this._onCoarseChange);
    }
    this._coarseQuery = null;
    this._onCoarseChange = null;
    if (this._docControlsHandler) {
      document.removeEventListener('pointerdown', this._docControlsHandler, true);
      this._docControlsHandler = null;
    }
    if (this._guardHandler) {
      this.removeEventListener('click', this._guardHandler, true);
      this._guardHandler = null;
    }
    if (this._hoverHandler) {
      this.removeEventListener('pointerenter', this._hoverHandler);
      this.removeEventListener('pointermove', this._hoverHandler);
      this.removeEventListener('pointerleave', this._hoverHandler);
      this._hoverHandler = null;
    }
    this._hoverInside = false;
    this._clearHideTimer();
    this._clearProgressDrag();
    this._clearLyricListeners();
  }

  _clearHideTimer() {
    if (this._hideTimer) {
      this.spCtx?.api?.timer?.clearTimeout?.(this._hideTimer);
      this._hideTimer = 0;
    }
  }

  _revealControls() {
    if (!this.display.showControls) return;
    if (!this.controlsRevealed) {
      this.controlsRevealed = true;
      this.requestUpdate();
    }
    this._refreshHideTimer();
  }

  _hideControls() {
    this._clearHideTimer();
    if (!this.controlsRevealed) return;
    this.controlsRevealed = false;
    this._finishLyricDrag();
    this.requestUpdate();
  }

  /** 重置 4 秒闲置计时；被钉住或非触屏/未展示时不启动 */
  _refreshHideTimer() {
    this._clearHideTimer();
    if (!this._touchUi || !this.controlsRevealed || !this.display.showControls) return;
    if (this._controlsPinned) return;
    const timer = this.spCtx?.api?.timer;
    if (!timer?.setTimeout) return;
    this._hideTimer = timer.setTimeout(() => {
      this._hideTimer = 0;
      if (this._controlsPinned) return;
      this._hideControls();
    }, CONTROLS_HIDE_DELAY);
  }

  /** 触屏：已展示控件时点击卡片空白收起（顶行按钮与内部控件不会触发） */
  _handleCardClick(event) {
    if (!this._touchUi || !this.controlsRevealed) return;
    const path = typeof event?.composedPath === 'function' ? event.composedPath() : [];
    const interactive = path.some((node) => node?.classList && (
      node.classList.contains('controls-layer')
      || node.classList.contains('head-actions')
      || node.classList.contains('track-panel')
      || node.classList.contains('track-toggle')
      || node.classList.contains('progress-row')
    ));
    if (!interactive) this._hideControls();
  }

  _toggleTrackList(event) {
    event?.stopPropagation?.();
    this.tracklistOpen = !this.tracklistOpen;
    if (this.tracklistOpen) this.trackPage = 0;
    this._refreshHideTimer();
  }

  /** 按实测卡片高度确定每页歌曲数：超过该数量才需要翻页，保证清单不出现滚动条 */
  _trackPageSize() {
    const sizes = {
      '2x2': 5,
      '2x4': 5,
      '4x4': 11,
    };
    return sizes[this._size] || 4;
  }

  _setTrackPage(page) {
    this.trackPage = Math.max(0, page);
  }

  _playFromList(event, index) {
    event?.stopPropagation?.();
    player.playTrackAt(index);
    this.tracklistOpen = false;
  }

  /** 点击封面：切换当前歌曲红心（Subsonic star / unstar），成功后同步极音乐曲库收藏状态 */
  async _toggleFavorite(event) {
    event?.stopPropagation?.();
    event?.preventDefault?.();
    if (!this.display.showFavorite || this._favPending) return;
    this._favPending = true;
    try {
      const result = await player.toggleCurrentStarred();
      if (result?.ok) {
        this._showFavToast(this.t(result.starred ? 'WIDGET_FAVORITE_DONE' : 'WIDGET_FAVORITE_UNDONE'));
      } else {
        const reason = result?.error ? `：${result.error}` : '';
        this._showFavToast(`${this._t('WIDGET_FAVORITE_FAIL')}${reason}`);
      }
    } finally {
      this._favPending = false;
      this._refreshHideTimer();
    }
  }

  _showFavToast(text) {
    this.favToast = text;
    const timer = this.spCtx?.api?.timer;
    if (!timer?.setTimeout) return;
    if (this._favToastTimer) timer.clearTimeout?.(this._favToastTimer);
    this._favToastTimer = timer.setTimeout(() => {
      this._favToastTimer = 0;
      this.favToast = '';
    }, 2200);
  }

  /** 封面加载成功：清掉上一次失败留下的隐藏状态，换歌后仍能正常显示封面 */
  _onCoverLoad(event) {
    const img = event.target;
    if (img.style.display) img.style.display = '';
    const next = img.nextElementSibling;
    if (next) next.classList.remove('show');
  }

  _onCoverError(event) {
    const img = event.target;
    const candidates = this._coverCandidates || [];
    const current = img.getAttribute('src');
    const idx = candidates.indexOf(current);
    // 主地址（播放地址）失败时自动尝试备选地址（服务地址），再降级为占位图
    if (idx >= 0 && idx + 1 < candidates.length) {
      img.src = candidates[idx + 1];
      return;
    }
    img.style.display = 'none';
    const next = img.nextElementSibling;
    if (next) next.classList.add('show');
  }

  /* ---------------------------- 封面 / 唱片 ---------------------------- */

  _artwork(size) {
    const style = this._artStyle;
    const list = this.display.showCover
      ? player.coverCandidatesForSong(this._song, size, this._slotConfig)
      : [];
    // 有声书缺封面时用枣红纯色 + 书名文字的通用封面；服务端自带封面则直接沿用
    const generic = this._isAbs && this.display.showCover && list.length === 0
      ? absGenericCover(this._song?.abs?.bookTitle || this._song?.title || '')
      : '';
    const candidates = generic ? [generic] : list;
    this._coverCandidates = candidates;
    const url = candidates[0] || '';
    const spin = this._view.playing ? 'playing' : '';

    const libraryLogo = this._brandIcon;
    const logoSuffix = `lib-${this._activeSlot}`;

    if (style === 'vinyl') {
      return html`<div class="artwork vinyl ${spin}">
        ${url
    ? html`<img
            class="vinyl-cover"
            src=${url}
            alt=""
            decoding="async"
            fetchpriority="high"
            @load=${this._onCoverLoad}
            @error=${this._onCoverError}
          />`
    : nothing}
        <div class="vinyl-fallback cover-placeholder ${url ? '' : 'show'}">
          <img class="placeholder-logo ${logoSuffix}" src=${libraryLogo} alt="" />
        </div>
      </div>`;
    }

    if (style === 'disc') {
      // 纯黑胶唱片：中心显示当前媒体库图标（默认跟随设置，手动选择则固定）；
      // 圆形 PNG 直接内切铺满，不留外圈白边
      const lib = this._activeSlot;
      return html`<div class="artwork disc ${spin}">
        <div class="disc-center lib-${lib}">
          <img class="disc-logo" src=${this._brandIcon} alt="" />
        </div>
      </div>`;
    }

    if (!url) {
      return html`<div class="artwork square">
        <div class="cover-placeholder">
          <img class="placeholder-logo ${logoSuffix}" src=${libraryLogo} alt="" />
        </div>
      </div>`;
    }
    return html`<div class="artwork square">
      <img
        class="cover"
        src=${url}
        alt=""
        decoding="async"
        fetchpriority="high"
        @load=${this._onCoverLoad}
        @error=${this._onCoverError}
      />
      <div class="cover-placeholder fallback">
        <img class="placeholder-logo ${logoSuffix}" src=${libraryLogo} alt="" />
      </div>
    </div>`;
  }

  /* ---------------------------- 控件 ---------------------------- */

  _openMainButton() {
    return html`<button
      class="open-main brand-${this._effectiveBrandKey}"
      title=${this.t('WIDGET_OPEN')}
      @click=${(event) => {
    event.stopPropagation();
    this._openMain();
  }}
    >
      <img src=${this._brandIcon} alt="" />
    </button>`;
  }

  /** 顶行操作区（右上角常显，不参与底部控件显隐）：定时 chip、红心、切库、MI 投放、音乐库入口 */
  _headActions() {
    return html`<div class="head-actions" @click=${(event) => event.stopPropagation()}>
      ${this._timerChip()}
      ${this._favoriteButton()}
      ${this._switchLibraryButton()}
      ${this._speakerButton()}
      ${this._openMainButton()}
    </div>`;
  }

  _favoriteButton() {
    if (!this.display.showFavorite) return nothing;
    const starred = Boolean(this._song?.starred);
    const title = this.t(starred ? 'WIDGET_FAVORITE_REMOVE' : 'WIDGET_FAVORITE_ADD');
    return html`<button
      class="head-btn fav ${starred ? 'active' : ''} ${this._favPending ? 'pending' : ''}"
      title=${title}
      aria-label=${title}
      ?disabled=${this._favPending}
      @click=${(event) => this._toggleFavorite(event)}
    >
      ${ICON_HEART}
    </button>`;
  }

  /** 已配置完成的媒体库槽位列表（一键切库只在这些槽位间循环） */
  get _librarySlots() {
    const libs = this._cardConfig?.libraries;
    if (!libs) return [];
    return ['lib1', 'lib2', 'lib3'].filter((slot) => isConfigured(libs[slot]));
  }

  _slotName(slot) {
    return `${this.t('CFG_LIBRARY_TITLE')} ${Number(String(slot).slice(3)) || 1}`;
  }

  _switchLibraryButton() {
    const slots = this._librarySlots;
    if (slots.length < 2 || !this._widgetId) return nothing;
    const index = slots.indexOf(this._activeSlot);
    const next = slots[(index + 1) % slots.length] || slots[0];
    const title = `${this.t('WIDGET_SWITCH_LIBRARY')} · ${this._slotName(next)}`;
    return html`<button
      class="head-btn switch-lib ${this._switchingLib ? 'pending' : ''}"
      title=${title}
      aria-label=${title}
      ?disabled=${this._switchingLib}
      @click=${(event) => this._switchLibrary(event)}
    >
      ${ICON_SWITCH_LIBRARY}
    </button>`;
  }

  _speakerButton() {
    // 小爱音箱桥接配置保存在完整配置顶层（非单个媒体库槽位），优先读卡片分片配置
    const speaker = this._cardConfig?.speaker || this._view.config?.speaker || this.playback?.config?.speaker;
    if (!speaker?.enabled) return nothing;
    const on = Boolean(this._view.speakerMode);
    // 已投放到小米音箱且歌曲正在播放时，图标持续旋转示意正在播放
    const casting = on && Boolean(this._view.playing);
    const title = this.t(on ? 'WIDGET_SPEAKER_OFF' : 'WIDGET_SPEAKER_ON');
    return html`<button
      class="head-btn mi ${on ? 'active' : ''} ${casting ? 'casting' : ''} ${this._speakerBusy ? 'pending' : ''}"
      title=${title}
      aria-label=${title}
      ?disabled=${this._speakerBusy}
      @click=${(event) => this._toggleSpeaker(event)}
    >
      ${ICON_MI}
    </button>`;
  }

  /** 一键切换媒体库：在已配置的库之间循环，沿用设置页切换语义（停播并清空旧队列） */
  async _switchLibrary(event) {
    event?.stopPropagation?.();
    if (this._switchingLib || this._pendingSwitch) return;
    const slots = this._librarySlots;
    if (slots.length < 2 || !this._widgetId) return;
    const index = slots.indexOf(this._activeSlot);
    const next = slots[(index + 1) % slots.length] || slots[0];
    // 正在播放或音箱投放中：先确认再切换，避免一键误触停掉播放/投放
    const live = player.getState();
    if (live.playing || live.speakerMode) {
      this._pendingSwitch = next;
      this.requestUpdate();
      return;
    }
    await this._applySwitchLibrary(next);
  }

  /** 切换确认条：播放/投放中切库前需明确确认 */
  _switchConfirm() {
    const next = this._pendingSwitch;
    if (!next) return nothing;
    return html`<div class="switch-confirm" @click=${(event) => event.stopPropagation()}>
      <span class="switch-confirm-text">${this.t('WIDGET_SWITCH_LIBRARY_CONFIRM')} · ${this._slotName(next)}</span>
      <button
        class="switch-confirm-btn"
        @click=${(event) => {
    event.stopPropagation();
    this._pendingSwitch = null;
    this.requestUpdate();
  }}
      >${this.t('WIDGET_CANCEL')}</button>
      <button
        class="switch-confirm-btn primary"
        @click=${(event) => {
    event.stopPropagation();
    const target = this._pendingSwitch;
    this._pendingSwitch = null;
    if (target) this._applySwitchLibrary(target);
  }}
      >${this.t('WIDGET_CONFIRM')}</button>
    </div>`;
  }

  async _applySwitchLibrary(next) {
    if (!this._widgetId) return;
    const api = this.spCtx?.api;
    this._switchingLib = true;
    this.requestUpdate();
    try {
      const base = this._cardConfig || (await loadConfig(api, this._widgetId)) || {};
      const nextConfig = { ...base, activeLibrary: next };
      await saveConfig(api, nextConfig, this._widgetId);
      this._cardConfig = nextConfig;
      const info = this.spCtx?.widgetInfo;
      if (info?.widgetId && api?.widget?.save) {
        try {
          await api.widget.save({
            ...info,
            config: { ...(info.config || {}), activeLibrary: next },
          });
        } catch {
          // 平台侧外观配置写入失败不影响本次切换，下次启动以卡片分片配置为准
        }
      }
      await player.refreshConfig(nextConfig, this._widgetId);
      this.requestUpdate();
    } catch (error) {
      console.warn('[zmusic] 切换媒体库失败', error);
    } finally {
      this._switchingLib = false;
      this.requestUpdate();
    }
  }

  /* ---------------------------- 卡片封面背景 ---------------------------- */

  _cardBackground() {
    return html`<div class="card-bg ${this.display.cardTone === 'solid' ? 'off' : ''}" aria-hidden="true">
      <div class="card-bg-layer"></div>
      <div class="card-bg-layer"></div>
    </div>`;
  }

  _bgCoverUrl() {
    if (this.display.cardTone === 'solid' || !this._song) return '';
    const list = player.coverCandidatesForSong(this._song, 300, this._slotConfig);
    return list[0] || '';
  }

  /** 把当前曲目封面同步到背景双层图层：优先使用取色后的模糊色块，取色失败时降级为高模糊封面色块 */
  _syncCardBackground() {
    const url = this._bgCoverUrl();
    if (url !== this._bgUrl) {
      this._bgPrevUrl = this._bgUrl;
      this._bgUrl = url;
      this._bgFlip = !this._bgFlip;
      this._bgPalette = null;
      this._bgTriedUrl = '';
    }
    if (url && this._bgTriedUrl !== url) {
      this._bgTriedUrl = url;
      extractCoverPalette(url).then((palette) => {
        if (this._bgUrl !== url) return;
        this._bgPalette = palette || null;
        this._syncCardBackground();
      });
    }
    const root = this.renderRoot || this.shadowRoot;
    const layers = root?.querySelectorAll('.card-bg-layer');
    if (!layers || layers.length < 2) return;
    const cur = this._bgFlip ? layers[1] : layers[0];
    const prev = this._bgFlip ? layers[0] : layers[1];
    const toUrl = (value) => (value ? `url("${value.replace(/["\\]/g, '\\$&')}")` : 'none');
    const paint = (layer, coverUrl, palette) => {
      if (palette) {
        layer.classList.add('gradient');
        layer.style.backgroundImage = coverPaletteGradient(palette);
      } else {
        layer.classList.remove('gradient');
        layer.style.backgroundImage = toUrl(coverUrl || '');
      }
      layer.dataset.url = coverUrl || '';
      layer.dataset.key = `${coverUrl || ''}|${palette ? 'p' : ''}`;
    };
    const curKey = `${url || ''}|${this._bgPalette ? 'p' : ''}`;
    if (cur.dataset.key !== curKey) paint(cur, url, this._bgPalette);
    const prevKey = `${this._bgPrevUrl || ''}|`;
    if (prev.dataset.key !== prevKey) paint(prev, this._bgPrevUrl || '', null);
    cur.style.zIndex = '1';
    prev.style.zIndex = '2';
    cur.classList.add('show');
    prev.classList.remove('show');
  }

  /** 歌单数据：优先来源列表，其次当前队列；单曲播放时也保证至少包含当前歌曲 */
  _trackList() {
    const view = this._view;
    const source = view.source;
    const list = source?.songs?.length
      ? { title: source.name || '', type: source.type || '', songs: source.songs }
      : player.getTrackList();
    const songs = list.songs && list.songs.length
      ? list.songs
      : (this._song ? [this._song] : []);
    return { title: list.title || '', type: list.type || '', songs };
  }

  _trackToggle(forceArm = false) {
    const list = this._trackList();
    if (!list.songs.length) return nothing;
    const isSquare = this._artStyle === 'square' && !forceArm;
    const title = this.tracklistOpen ? this._t('WIDGET_TRACKLIST_HIDE') : this._t('WIDGET_TRACKLIST_SHOW');
    if (isSquare) {
      // 方形封面：只要一枚固定圆形轴承座（中心圆点）作为曲目清单入口，尺寸与顶行红心白色心形一致
      return html`<button
        class="track-toggle tri ${this.tracklistOpen ? 'open' : ''}"
        title=${title}
        @click=${this._toggleTrackList}
      >
        <svg class="pivot-sq" viewBox="0 0 100 100" aria-hidden="true">
          <defs>
            <radialGradient id="zm-sq-pivot" cx="36%" cy="30%" r="80%">
              <stop offset="0" stop-color="#ffffff" />
              <stop offset="0.42" stop-color="#e8ecf3" />
              <stop offset="0.74" stop-color="#b6bfcd" />
              <stop offset="1" stop-color="#f4f6fa" />
            </radialGradient>
          </defs>
          <circle cx="50" cy="50" r="45" fill="url(#zm-sq-pivot)" stroke="rgba(0,0,0,0.34)" stroke-width="3" />
          <circle cx="50" cy="50" r="15.5" fill="#2a303e" />
        </svg>
      </button>`;
    }
    // 黑胶 / 纯碟片：支点固定在卡片左上角并与圆角圆弧相切，唱臂指向唱片圆心，
    // 针尖恰好贴住中心圆形封面 / Logo 的边缘；所有几何尺寸由 _syncTonearm() 按实测布局动态计算
    return html`<button
      class="track-toggle arm ${this.tracklistOpen ? 'open' : ''}"
      title=${title}
      @click=${this._toggleTrackList}
    >
      <svg class="tonearm" viewBox="0 0 200 200" aria-hidden="true">
        <defs>
          <linearGradient id="zm-arm" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#ffffff" />
            <stop offset="0.45" stop-color="#e9edf4" />
            <stop offset="0.62" stop-color="#b4bcc9" />
            <stop offset="1" stop-color="#f7f8fb" />
          </linearGradient>
          <linearGradient id="zm-head" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#ffffff" />
            <stop offset="0.5" stop-color="#dfe4ec" />
            <stop offset="0.68" stop-color="#9aa3b2" />
            <stop offset="1" stop-color="#eef1f6" />
          </linearGradient>
        </defs>
        <g class="arm-swing" transform="translate(0 0)">
          <!-- 透明加宽点击热区，沿整支唱臂 -->
          <path class="arm-hit" d="M0 0 L60 0" stroke="rgba(0,0,0,0)" stroke-width="24" stroke-linecap="round" fill="none" style="pointer-events:stroke" />
          <!-- 细长唱臂 -->
          <rect class="arm-bar" x="0" y="-2" width="40" height="4" rx="2" fill="url(#zm-arm)" stroke="rgba(0,0,0,0.28)" stroke-width="0.6" />
          <!-- 圆柱形磁头（横向胶囊，前端略圆） -->
          <rect class="arm-head" x="36" y="-6" width="18" height="12" rx="5.5" fill="url(#zm-head)" stroke="rgba(0,0,0,0.34)" stroke-width="0.7" />
          <rect class="arm-gloss" x="39" y="-3.6" width="11" height="2" rx="1" fill="rgba(255,255,255,0.7)" />
          <!-- 唱针尖端 -->
          <path class="arm-needle" d="M54 -1.2 L60 0 L54 1.2 Z" fill="#d8dde6" stroke="rgba(0,0,0,0.3)" stroke-width="0.4" stroke-linejoin="round" />
        </g>
        <!-- 支点轴承座 -->
        <g class="arm-pivot" transform="translate(0 0)">
          <circle class="arm-pivot-outer" cx="0" cy="0" r="8" fill="url(#zm-head)" stroke="rgba(0,0,0,0.32)" stroke-width="1" />
          <circle class="arm-pivot-dot" cx="0" cy="0" r="3" fill="#2a303e" />
        </g>
      </svg>
    </button>`;
  }

  /** 轴圆半径：对齐同尺寸卡片顶行收藏红心的白色心形（心形路径宽约占 SVG 的 20/24），随卡片尺寸变化；
   *  4×4 卡片空间大，轴圆再放大一档 */
  _pivotRadius() {
    const boost = this._size === '4x4' ? 1.6 : 1;
    const root = this.renderRoot || this.shadowRoot;
    const card = root?.querySelector('.card');
    const heart = card?.querySelector('.head-btn.fav svg');
    if (heart && card) {
      const rect = heart.getBoundingClientRect();
      const box = card.getBoundingClientRect();
      if (rect.width > 0 && box.width > 0 && card.offsetWidth) {
        const scale = box.width / card.offsetWidth;
        return ((rect.width / scale) * (20 / 24) * boost) / 2;
      }
    }
    // 红心按钮未渲染（设置里关闭收藏）时按卡片尺寸取红心 SVG 的规格换算
    const heartSize = { '4x4': 17, '2x4': 14, '2x2': 12 }[this._size] || 12;
    return (heartSize * (20 / 24) * boost) / 2;
  }

  /** 轴圆圆心：沿卡片左上对角线向内收安全间隙，避免卡片圆角切换（小 / 中 / 大 / 系统）时被裁切；
   *  2×2 与 4×4 再向内收一些 */
  _pivotCenter(rp, radius) {
    const gap = this._size === '4x4' ? 9 : this._size === '2x2' ? 8 : 3;
    const minEdge = rp + gap;
    if (!(radius > 0.5)) return minEdge;
    return Math.max(minEdge, radius - (radius - rp - gap) / Math.SQRT2);
  }

  /** 按实测布局同步唱针几何：支点贴卡片左上角（安全内收），针尖贴封面 / Logo 圆边缘，长臂自动伸缩 */
  _syncTonearm() {
    const root = this.renderRoot || this.shadowRoot;
    const card = root?.querySelector('.card');
    const button = card?.querySelector('.track-toggle');
    if (!card || !button) return;
    const cardRect = card.getBoundingClientRect();
    const W = card.offsetWidth;
    const H = card.offsetHeight;
    if (!W || !H || !cardRect.width) return;
    const scale = cardRect.width / W;
    const radius = Math.max(0, parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0);
    // 轴圆半径只由卡片尺寸决定：不随封面方形 / 圆形切换或封面缩放而改变
    const rp = this._pivotRadius();
    const p = this._pivotCenter(rp, radius);

    // 方形封面：圆形轴承座固定在卡片左上角并向内留出安全距离，尺寸与同尺寸红心白色心形一致
    if (button.classList.contains('tri')) {
      // SVG 内圆外缘占按钮的 93%，换算按钮盒尺寸让可见圆半径正好等于 rp
      const box = (rp / 0.93) * 2;
      button.style.left = `${(p - box / 2).toFixed(2)}px`;
      button.style.top = `${(p - box / 2).toFixed(2)}px`;
      button.style.width = `${box.toFixed(2)}px`;
      button.style.height = `${box.toFixed(2)}px`;
      return;
    }

    const disc = card.querySelector('.cd-disc, .artwork.vinyl, .artwork.disc');
    const svg = button.querySelector('svg.tonearm');
    const swing = svg?.querySelector('.arm-swing');
    const pivot = svg?.querySelector('.arm-pivot');
    if (!disc || !svg || !swing || !pivot) return;
    const discRect = disc.getBoundingClientRect();
    if (!discRect.width || !discRect.height) return;
    // 唱片播放时会绕中心旋转：其方盒旋转后 getBoundingClientRect 的宽高会随角度变化（最大 √2 倍），
    // 因此尺寸必须取不受 transform 影响的布局宽高；旋转中心不变，仍可用包围盒中心定位
    const layoutSize = (node) => {
      const style = getComputedStyle(node);
      const w = parseFloat(style.width);
      const h = parseFloat(style.height);
      return {
        w: Number.isFinite(w) && w > 0 ? w : node.offsetWidth,
        h: Number.isFinite(h) && h > 0 ? h : node.offsetHeight,
      };
    };
    const D = Math.min(layoutSize(disc).w, layoutSize(disc).h);
    if (D < 8) return;
    const ox = (discRect.left + discRect.width / 2 - cardRect.left) / scale;
    const oy = (discRect.top + discRect.height / 2 - cardRect.top) / scale;

    // 中心圆形封面 / Logo 圆的布局外径（隐藏的备用节点尺寸为 0，自动跳过；同样忽略旋转影响）
    let rInner = 0;
    disc.querySelectorAll('.cd-cover, .vinyl-cover, .vinyl-fallback, .disc-center').forEach((node) => {
      if (rInner) return;
      const size = layoutSize(node);
      if (size.w < 1 || size.h < 1) return;
      rInner = Math.min(size.w, size.h) / 2;
    });
    if (!rInner) rInner = D * (this._artStyle === 'disc' ? 0.17 : 0.31);

    // 唱臂粗细 / 磁头 / 针尖按唱片直径 k 计算，同时以轴圆直径（rp）为上限，
    // 避免轴圆缩小后仍保留粗大磁头导致不协调；小卡片保留最小可见尺寸
    const k = D / 200;
    // 4×4 卡片空间大，唱针长度 / 针尖按比例放大以适配卡片；2×4、2×2 保持原比例
    const big = this._size === '4x4' ? 1.36 : 1;
    // 4×4 轴圆更大，唱臂圆柱与磁头宽度单独收窄一档，避免看起来过于粗壮
    const thick = this._size === '4x4' ? 1.1 : 1;
    const strokeW = Math.max(0.55, rp * 0.09);
    const dotR = Math.max(1.35, rp * 0.36);

    const dx = ox - p;
    const dy = oy - p;
    const dist = Math.hypot(dx, dy);
    const margin = Math.max(0.35, 0.3 * k);
    const L = dist - rInner - margin;
    if (!(L > Math.max(2.5, rp * 0.6))) return;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;

    const armH = Math.max(1.9, Math.min(4.2 * k, rp * 0.64) * thick);
    const headLen = Math.max(7, Math.min(20 * k, rp * 1.9) * big);
    const headW = Math.max(4.2, Math.min(13.6 * k, rp * 1.55) * thick);
    const needleLen = Math.max(2, Math.min(5.5 * k, rp * 0.55) * big);
    const needleHalf = Math.max(0.65, Math.min(1.4 * k, rp * 0.2) * big);
    const needleBase = L - needleLen;
    const headEnd = L - needleLen * 0.55;
    const headStart = Math.max(0, headEnd - headLen);
    const armEnd = Math.max(armH, headStart + headLen * 0.25);

    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    swing.setAttribute('transform', `translate(${p.toFixed(2)} ${p.toFixed(2)}) rotate(${angle.toFixed(2)})`);
    pivot.setAttribute('transform', `translate(${p.toFixed(2)} ${p.toFixed(2)})`);
    const set = (sel, attrs) => {
      const el = svg.querySelector(sel);
      if (!el) return;
      Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, value));
    };
    set('.arm-hit', {
      d: `M0 0 L${L.toFixed(2)} 0`,
      'stroke-width': Math.max(20, 15 * k).toFixed(2),
    });
    set('.arm-bar', {
      x: '0',
      y: (-armH / 2).toFixed(2),
      width: armEnd.toFixed(2),
      height: armH.toFixed(2),
      rx: (armH / 2).toFixed(2),
    });
    set('.arm-head', {
      x: headStart.toFixed(2),
      y: (-headW / 2).toFixed(2),
      width: headLen.toFixed(2),
      height: headW.toFixed(2),
      rx: (headW * 0.46).toFixed(2),
    });
    set('.arm-gloss', {
      x: (headStart + headLen * 0.19).toFixed(2),
      y: (-headW / 2 + headW * 0.16).toFixed(2),
      width: (headLen * 0.62).toFixed(2),
      height: (headW * 0.16).toFixed(2),
      rx: (headW * 0.08).toFixed(2),
    });
    set('.arm-needle', {
      d: `M${needleBase.toFixed(2)} ${(-needleHalf).toFixed(2)} L${L.toFixed(2)} 0 L${needleBase.toFixed(2)} ${needleHalf.toFixed(2)} Z`,
    });
    set('.arm-pivot-outer', {
      r: Math.max(1, rp - strokeW / 2).toFixed(2),
      'stroke-width': strokeW.toFixed(2),
    });
    set('.arm-pivot-dot', { r: dotR.toFixed(2) });

    // 展开歌单时整支唱臂以该支点为轴旋转
    button.style.setProperty('--arm-px', `${p.toFixed(2)}px`);
    button.style.setProperty('--arm-py', `${p.toFixed(2)}px`);
  }

  /** 监听卡片与封面尺寸变化（控件让位过渡过程中逐帧跟随重新计算唱针） */
  _observeTonearm() {
    if (typeof ResizeObserver === 'undefined') return;
    const root = this.renderRoot || this.shadowRoot;
    const card = root?.querySelector('.card');
    const art = card?.querySelector('.cd-disc, .artwork.vinyl, .artwork.disc, .artwork.square');
    const targets = [card, art].filter(Boolean);
    if (!targets.length) return;
    if (!this._armObserver) {
      this._armObserver = new ResizeObserver(() => this._syncTonearm());
    }
    const same = this._armTargets
      && this._armTargets.length === targets.length
      && this._armTargets.every((node, i) => node === targets[i]);
    if (same) return;
    this._armObserver.disconnect();
    this._armTargets = targets;
    targets.forEach((node) => this._armObserver.observe(node));
  }

  _trackPager(page, totalPages, start, end, total) {
    const info = this.t('WIDGET_PAGE_INFO')
      .replace('{page}', String(page + 1))
      .replace('{total}', String(totalPages))
      .replace('{from}', String(start + 1))
      .replace('{to}', String(end))
      .replace('{count}', String(total));
    const first = page === 0;
    const last = page >= totalPages - 1;
    return html`<div class="track-pager" @click=${(event) => event.stopPropagation()}>
      <button
        class="tp-btn"
        title=${this.t('WIDGET_PAGE_FIRST')}
        ?disabled=${first}
        @click=${() => this._setTrackPage(0)}
      >«</button>
      <button
        class="tp-btn"
        title=${this.t('WIDGET_PAGE_PREV')}
        ?disabled=${first}
        @click=${() => this._setTrackPage(page - 1)}
      >‹</button>
      <span class="tp-info" title=${info}>${start + 1}-${end}/${total}</span>
      <button
        class="tp-btn"
        title=${this.t('WIDGET_PAGE_NEXT')}
        ?disabled=${last}
        @click=${() => this._setTrackPage(page + 1)}
      >›</button>
      <button
        class="tp-btn"
        title=${this.t('WIDGET_PAGE_LAST')}
        ?disabled=${last}
        @click=${() => this._setTrackPage(totalPages - 1)}
      >»</button>
    </div>`;
  }

  _trackPanel() {
    if (!this.tracklistOpen) return nothing;
    const list = this._trackList();
    const songs = list.songs || [];
    if (!songs.length) return nothing;
    const currentId = this._song?.id;
    // 音乐库与 Audiobookshelf（章节清单）统一按固定条数分页，超出时通过底部翻页器上下翻页
    const pageSize = this._trackPageSize();
    const totalPages = Math.max(1, Math.ceil(songs.length / pageSize));
    const page = Math.min(Math.max(0, this.trackPage || 0), totalPages - 1);
    const start = page * pageSize;
    const visible = songs.slice(start, start + pageSize);
    const pager = this._trackPager(page, totalPages, start, start + visible.length, songs.length);
    return html`<div class="track-panel" @click=${(event) => event.stopPropagation()}>
      <div class="track-panel-head">
        <span class="track-panel-title" title=${list.title || ''}>
          ${list.title || this._t('WIDGET_TRACKLIST')}
        </span>
        <button class="track-close" title=${this.t('WIDGET_CLOSE')} @click=${this._toggleTrackList}>
          ×
        </button>
      </div>
      <div class="track-items">
        ${visible.map(
    (song, localIndex) => html`<button
            class="track-item ${song.id === currentId ? 'current' : ''}"
            title=${song.title || ''}
            @click=${(event) => this._playFromList(event, start + localIndex)}
          >
            <span class="track-item-index">${song.id === currentId ? '♪' : start + localIndex + 1}</span>
            <span class="track-item-name">${song.title || song.path || '-'}</span>
          </button>`,
  )}
      </div>
      <div class="track-panel-foot">${pager}</div>
    </div>`;
  }

  /** 定时停止生效时，在卡片右上角（打开乐库图标左侧）显示剩余时间 / 剩余曲目数 */
  _timerChip() {
    const timer = this._view.timer;
    if (!timer || !timer.active) return nothing;
    let text = '';
    if (timer.type === 'tracks') {
      text = `${timer.tracksLeft} ${this._timerUnit()}`;
    } else {
      const seconds = Math.max(0, Math.ceil((timer.endsAt - Date.now()) / 1000));
      const h = Math.floor(seconds / 3600);
      const m = Math.floor((seconds % 3600) / 60);
      const s = seconds % 60;
      text = h > 0
        ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
        : `${m}:${String(s).padStart(2, '0')}`;
    }
    return html`<div
      class="timer-chip"
      title=${`${this.t('TIMER_TITLE')} · ${this.t('TIMER_REMAIN')} ${text}`}
    >
      ${ICON_TIMER}<span>${text}</span>
    </div>`;
  }

  /* ---------------------------- 定时停止（卡片内操作） ---------------------------- */

  _timerStatusText() {
    const timer = this._view.timer;
    if (!timer || !timer.active) return '';
    if (timer.type === 'tracks') {
      return `${this.t('TIMER_REMAIN')} ${timer.tracksLeft} ${this._timerUnit()}`;
    }
    const seconds = Math.max(0, Math.ceil((timer.endsAt - Date.now()) / 1000));
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    const left = h > 0
      ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      : `${m}:${String(s).padStart(2, '0')}`;
    if (timer.type === 'clock') {
      return `${this.t('TIMER_AT')} ${timer.clock} · ${this.t('TIMER_REMAIN')} ${left}`;
    }
    return `${this.t('TIMER_REMAIN')} ${left}`;
  }

  _toggleTimerMenu(event) {
    event?.stopPropagation?.();
    this.timerMenuOpen = !this.timerMenuOpen;
    this.timerError = '';
    this._refreshHideTimer();
  }

  _setTimerMinutes(minutes) {
    player.setTimerMinutes(minutes);
    this.timerMenuOpen = false;
    this.timerError = '';
    this._refreshHideTimer();
  }

  _setTimerCustomMinutes() {
    const value = Number(this.timerCustomMinutes);
    if (!Number.isFinite(value) || value < 1 || value > 600) {
      this.timerError = this.t('TIMER_ERROR_MINUTES');
      return;
    }
    this._setTimerMinutes(Math.round(value));
  }

  _setTimerTracks(count) {
    player.setTimerTracks(count);
    this.timerMenuOpen = false;
    this.timerError = '';
    this._refreshHideTimer();
  }

  _setTimerClock() {
    if (!/^\d{2}:\d{2}$/.test(this.timerClockValue || '')) {
      this.timerError = this.t('TIMER_ERROR_CLOCK');
      return;
    }
    player.setTimerClock(this.timerClockValue);
    this.timerMenuOpen = false;
    this.timerError = '';
    this._refreshHideTimer();
  }

  _timerMenu() {
    const timer = this._view.timer || {};
    const presets = [15, 30, 60];
    return html`
      <div class="timer-menu-title">${this.t('TIMER_MENU_TITLE')}</div>
      ${timer.active
    ? html`<div class="timer-status">
            <span>${this._timerStatusText()}</span>
            <button
              class="timer-cancel"
              @click=${() => {
    player.clearTimer();
    this.timerMenuOpen = false;
  }}
            >
              ${this.t('TIMER_CANCEL')}
            </button>
          </div>`
    : nothing}
      <div class="timer-group-label">${this.t('TIMER_GROUP_TIME')}</div>
      <div class="timer-options">
        ${presets.map(
    (m) => html`<button
            class="timer-option ${timer.active && timer.type === 'minutes' && timer.minutes === m ? 'active' : ''}"
            @click=${() => this._setTimerMinutes(m)}
          >
            ${m} ${this.t('TIMER_MINUTE_UNIT')}
          </button>`,
  )}
      </div>
      <div class="timer-custom">
        <input
          type="number"
          min="1"
          max="600"
          step="1"
          placeholder=${this.t('TIMER_CUSTOM_PLACEHOLDER')}
          .value=${this.timerCustomMinutes}
          @input=${(event) => {
    this.timerCustomMinutes = event.target.value;
  }}
          @keydown=${(event) => {
    if (event.key === 'Enter') this._setTimerCustomMinutes();
  }}
        />
        <button @click=${() => this._setTimerCustomMinutes()}>${this.t('TIMER_APPLY')}</button>
      </div>
      <div class="timer-group-label">${this._t('TIMER_GROUP_TRACKS')}</div>
      <div class="timer-options">
        <button
          class="timer-option ${timer.active && timer.type === 'tracks' && timer.tracksTotal === 1 ? 'active' : ''}"
          @click=${() => this._setTimerTracks(1)}
        >
          ${this._t('TIMER_TRACKS_CURRENT')}
        </button>
        <button
          class="timer-option ${timer.active && timer.type === 'tracks' && timer.tracksTotal === 3 ? 'active' : ''}"
          @click=${() => this._setTimerTracks(3)}
        >
          ${this._t('TIMER_TRACKS_3')}
        </button>
        <button
          class="timer-option ${timer.active && timer.type === 'tracks' && timer.tracksTotal === 5 ? 'active' : ''}"
          @click=${() => this._setTimerTracks(5)}
        >
          ${this._t('TIMER_TRACKS_5')}
        </button>
      </div>
      <div class="timer-group-label">${this.t('TIMER_GROUP_CLOCK')}</div>
      <div class="timer-custom">
        <input
          type="time"
          .value=${this.timerClockValue}
          @input=${(event) => {
    this.timerClockValue = event.target.value;
  }}
        />
        <button @click=${() => this._setTimerClock()}>${this.t('TIMER_APPLY')}</button>
      </div>
      ${this.timerError ? html`<div class="timer-error">${this.timerError}</div>` : nothing}
      <div class="timer-hint">${this.t('TIMER_HINT')}</div>
    `;
  }

  _timerPopover() {
    if (!this.timerMenuOpen) return nothing;
    return html`<div
      class="timer-popover"
      popover="manual"
      role="menu"
      @click=${(event) => event.stopPropagation()}
    >
      ${this._timerMenu()}
    </div>`;
  }

  _syncTimerPopover() {
    const root = this.renderRoot;
    const pop = root?.querySelector('.timer-popover');
    if (this.timerMenuOpen && pop) {
      if (!pop.matches(':popover-open')) {
        try {
          pop.showPopover();
        } catch {
          pop.setAttribute('open', '');
        }
      }
      this._positionTimerPopover(pop);
      this._bindTimerDismiss();
    } else {
      this._unbindTimerDismiss();
    }
  }

  _positionTimerPopover(pop) {
    const root = this.renderRoot;
    const btn = root?.querySelector('.ctrl.timer');
    if (!btn) return;
    const b = btn.getBoundingClientRect();
    const r = pop.getBoundingClientRect();
    const margin = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = b.left + b.width / 2 - r.width / 2;
    left = Math.min(Math.max(margin, left), Math.max(margin, vw - r.width - margin));
    let top = b.top - r.height - 10;
    if (top < margin) {
      top = b.bottom + 10;
      if (top + r.height > vh - margin) {
        top = Math.max(margin, vh - r.height - margin);
      }
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  _bindTimerDismiss() {
    if (this._docPointerHandler) return;
    this._docPointerHandler = (event) => {
      const root = this.renderRoot;
      const pop = root?.querySelector('.timer-popover');
      const btn = root?.querySelector('.ctrl.timer');
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      if (pop && path.includes(pop)) return;
      if (btn && path.includes(btn)) return;
      this.timerMenuOpen = false;
      this.timerError = '';
      this._refreshHideTimer();
    };
    this._docKeyHandler = (event) => {
      if (event.key === 'Escape') {
        this.timerMenuOpen = false;
        this.timerError = '';
        this._refreshHideTimer();
      }
    };
    this._docResizeHandler = () => {
      const pop = this.renderRoot?.querySelector('.timer-popover');
      if (pop) this._positionTimerPopover(pop);
    };
    this._docScrollHandler = (event) => {
      const root = this.renderRoot;
      const pop = root?.querySelector('.timer-popover');
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      if (pop && path.includes(pop)) return;
      this.timerMenuOpen = false;
      this.timerError = '';
      this._refreshHideTimer();
    };
    document.addEventListener('pointerdown', this._docPointerHandler, true);
    document.addEventListener('keydown', this._docKeyHandler, true);
    window.addEventListener('resize', this._docResizeHandler);
    window.addEventListener('scroll', this._docScrollHandler, true);
  }

  _unbindTimerDismiss() {
    if (this._docPointerHandler) {
      document.removeEventListener('pointerdown', this._docPointerHandler, true);
      this._docPointerHandler = null;
    }
    if (this._docKeyHandler) {
      document.removeEventListener('keydown', this._docKeyHandler, true);
      this._docKeyHandler = null;
    }
    if (this._docResizeHandler) {
      window.removeEventListener('resize', this._docResizeHandler);
      this._docResizeHandler = null;
    }
    if (this._docScrollHandler) {
      window.removeEventListener('scroll', this._docScrollHandler, true);
      this._docScrollHandler = null;
    }
  }

  async _playRandom(event) {
    event?.stopPropagation?.();
    if (this._randomPending) return;
    this._randomPending = true;
    try {
      await player.playRandomFromLibrary();
    } finally {
      this._randomPending = false;
    }
  }

  _controls() {
    const mode = this._view.mode || 'loop';
    const playing = this._view.playing;
    const abs = this._isAbs;
    return html`<div class="controls ${abs ? 'abs' : ''}">
      ${abs
    ? nothing
    : html`<button
          class="ctrl lucky"
          title=${this.t('WIDGET_RANDOM')}
          @click=${(event) => this._playRandom(event)}
        >
          ${ICON_RANDOM_LISTEN}
        </button>
        <button
          class="ctrl mode"
          title=${this.t(MODE_LABEL_KEY[mode] || 'MODE_SEQUENCE')}
          @click=${(event) => {
    event.stopPropagation();
    player.cycleMode();
  }}
        >
          ${modeButtonInner(mode)}
        </button>`}
      <button
        class="ctrl"
        title=${this._t('WIDGET_PREV')}
        @click=${(event) => {
    event.stopPropagation();
    this._skip(-1);
  }}
      >
        ${ICON_PREV}
      </button>
      <button
        class="ctrl primary"
        title=${playing ? this.t('WIDGET_PAUSE') : this.t('WIDGET_PLAY')}
        @click=${(event) => this._playToggle(event)}
      >
        ${playing ? ICON_PAUSE : ICON_PLAY}
      </button>
      <button
        class="ctrl"
        title=${this._t('WIDGET_NEXT')}
        @click=${(event) => {
    event.stopPropagation();
    this._skip(1);
  }}
      >
        ${ICON_NEXT}
      </button>
      <button
        class="ctrl timer ${this._view.timer?.active ? 'active' : ''}"
        title=${this.t('TIMER_TITLE')}
        @click=${(event) => this._toggleTimerMenu(event)}
      >
        ${ICON_TIMER}
      </button>
    </div>`;
  }

  /** 上一首/下一首：有声书按媒体库设置的步长快退/快进进度，音乐库切换曲目 */
  _skip(direction) {
    if (this._isAbs) player.skipSeconds(direction * player.getAbsSkipSeconds());
    else player.goTo(direction);
  }

  async _toggleSpeaker(event) {
    event?.stopPropagation?.();
    if (this._speakerBusy) return;
    this._speakerBusy = true;
    this.requestUpdate();
    this._refreshHideTimer();
    try {
      if (player.getSpeakerState().mode) await player.disableSpeakerOutput();
      else await player.enableSpeakerOutput();
    } finally {
      this._speakerBusy = false;
      this.requestUpdate();
      this._refreshHideTimer();
    }
  }

  /**
   * 投放到小爱音箱时进度条只读（音乐库）：音箱端无法精确跳转，只能切歌。
   * 有声书章节进度允许拖动（桥接按字节比例重投单章流）。
   */
  get _progressLocked() {
    return Boolean(this._view.speakerMode) && !this._isAbs;
  }

  /** 常显进度条（歌曲 / 章节播放进度，带起始与结束时间），位于各尺寸歌词区或画面下方 */
  _progressBar() {
    const duration = this._view.duration || 0;
    const current = Math.min(this._view.currentTime || 0, duration || this._view.currentTime || 0);
    const percent = duration > 0 ? Math.max(0, Math.min(100, (current / duration) * 100)) : 0;
    const locked = this._progressLocked;
    return html`<div
      class="progress-row card-progress ${locked ? 'locked' : ''}"
      title=${locked ? '投放到小爱音箱时音乐不支持拖动进度' : ''}
      @click=${(event) => event.stopPropagation()}
      @pointerdown=${(event) => this._onProgressDown(event)}
    >
      <span>${formatDuration(current)}</span>
      <input
        class="progress"
        type="range"
        min="0"
        max=${duration || 1}
        step="1"
        .value=${current}
        ?disabled=${locked}
        style=${`--p:${percent.toFixed(2)}%`}
        @input=${(event) => {
    if (locked) {
      event.target.value = String(current);
      return;
    }
    player.seek(Number(event.target.value));
  }}
      />
      <span>${formatDuration(duration)}</span>
    </div>`;
  }

  /** 拖动进度条期间钉住控件，松手后重新计时 4 秒 */
  _onProgressDown(event) {
    event.stopPropagation();
    // 只读进度条：不进入拖动状态，避免误触改变数值
    if (this._progressLocked) return;
    this._progressDragging = true;
    this._refreshHideTimer();
    this._clearProgressDrag();
    this._progressUpHandler = () => {
      this._progressDragging = false;
      this._clearProgressDrag();
      this._refreshHideTimer();
    };
    window.addEventListener('pointerup', this._progressUpHandler, true);
    window.addEventListener('pointercancel', this._progressUpHandler, true);
  }

  _clearProgressDrag() {
    if (this._progressUpHandler) {
      window.removeEventListener('pointerup', this._progressUpHandler, true);
      window.removeEventListener('pointercancel', this._progressUpHandler, true);
      this._progressUpHandler = null;
    }
    this._progressDragging = false;
  }

  _controlsLayer() {
    if (!this.display.showControls) return nothing;
    return html`<div class="controls-layer" @click=${(event) => event.stopPropagation()}>
      ${this._controls()}
    </div>`;
  }

  /* ---------------------------- 歌词 ---------------------------- */

  /** 歌词 / 章节窗口：固定单行高度 + 毛玻璃，仅显示当前正在播放的一句，不露出相邻句边缘 */
  _lyricBox(cls, windowMode, songId, inner) {
    return html`<div
      class="lyrics preview ${cls}"
      data-window=${windowMode}
      data-song=${songId || nothing}
    >
      ${inner}
    </div>`;
  }

  _lyricsBlock() {
    if (!this._showLyrics) return nothing;
    if (this._isAbs) return this._chaptersBlock();
    const lyr = this._view.lyrics;
    if (!lyr || lyr.status === 'idle') return nothing;
    // 切歌后旧曲歌词尚未被新请求覆盖时，不显示上一首的歌词
    const songId = String(this._song?.id || '');
    if (songId && lyr.songId && String(lyr.songId) !== songId) {
      return html`<div class="lyrics empty">${this.t('WIDGET_LYRICS_LOADING')}</div>`;
    }
    if (lyr.status === 'loading') {
      return html`<div class="lyrics empty">${this.t('WIDGET_LYRICS_LOADING')}</div>`;
    }
    if (!lyr.lines || lyr.lines.length === 0) {
      return html`<div class="lyrics empty">${this._t('WIDGET_NO_LYRICS')}</div>`;
    }
    const active = this._lyricIndex();
    const index = active >= 0 ? active : 0;
    const line = lyr.lines[index] || { text: '' };
    const isActive = active >= 0;
    const kp = isActive ? this._lineProgress(active) : 0;
    const inner = html`<div class="lyrics-inner">
      <div
        class="lyric-line ${isActive ? 'active' : ''} ${isActive && this._charCues(line) ? 'word-synced' : ''}"
        data-index=${index}
        style=${isActive ? `--kp:${kp.toFixed(3)}` : nothing}
      >${isActive ? this._charSpans(line) : line.text}</div>
    </div>`;
    return this._lyricBox('', '1', lyr.songId, inner);
  }

  /**
   * 有声书：原歌词区显示当前章节（单行，与歌词窗口同样式），
   * 点击可展开章节清单跳转；章节名称来自当前队列章节标题。
   */
  _chaptersBlock() {
    const list = this._view.source?.songs?.length
      ? this._view.source
      : { songs: this._view.queue || [] };
    const songs = list.songs || [];
    if (songs.length === 0) {
      return html`<div class="lyrics empty">${this._t('WIDGET_NO_LYRICS')}</div>`;
    }
    const active = this._song ? songs.findIndex((item) => item.id === this._song.id) : -1;
    const index = active >= 0 ? active : 0;
    const chapter = songs[index] || {};
    const inner = html`<div class="lyrics-inner">
      <div
        class="lyric-line ${active >= 0 ? 'active' : ''}"
        data-index=${index}
        title=${chapter.title || ''}
        @click=${(event) => this._toggleTrackList(event)}
      >${chapter.title || `第 ${index + 1} 节`}</div>
    </div>`;
    return this._lyricBox('chapters', '1', '', inner);
  }

  /* ---------------------------- 歌词窗口拖动浏览 ---------------------------- */

  _onLyricDown(event) {
    if (event.button != null && event.button !== 0 && event.pointerType === 'mouse') return;
    const box = event.currentTarget;
    if (!box) return;
    this._lyricDragging = true;
    this._lyricDragMoved = false;
    this._lyricDragStartY = event.clientY;
    this._lyricDragStartTop = box.scrollTop;
    if (box.setPointerCapture) {
      try { box.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    }
    this._clearLyricManualTimer();
    box.style.scrollBehavior = 'auto';
  }

  _onLyricMove(event) {
    if (!this._lyricDragging) return;
    const box = event.currentTarget;
    const delta = event.clientY - this._lyricDragStartY;
    if (!this._lyricDragMoved && Math.abs(delta) < 4) return;
    this._lyricDragMoved = true;
    box.scrollTop = this._lyricDragStartTop - delta;
  }

  _onLyricUp(event) {
    if (!this._lyricDragging) return;
    const box = event.currentTarget;
    if (box) box.style.scrollBehavior = '';
    this._finishLyricDrag();
  }

  /** 结束拖动：2 秒后自动回到当前行居中 */
  _finishLyricDrag() {
    const wasDragging = this._lyricDragging;
    this._lyricDragging = false;
    if (!wasDragging && !this._lyricManual) return;
    this._clearLyricManualTimer();
    this._lyricManual = true;
    const timer = this.spCtx?.api?.timer;
    if (!timer?.setTimeout) {
      this._lyricManual = false;
      this._lastLyricIndex = -2;
      return;
    }
    this._lyricManualTimer = timer.setTimeout(() => {
      this._lyricManualTimer = 0;
      this._lyricManual = false;
      this._lastLyricIndex = -2;
      this._refreshHideTimer();
    }, 2000);
  }

  _clearLyricManualTimer() {
    if (this._lyricManualTimer) {
      this.spCtx?.api?.timer?.clearTimeout?.(this._lyricManualTimer);
      this._lyricManualTimer = 0;
    }
  }

  _clearLyricListeners() {
    this._clearLyricManualTimer();
    this._lyricDragging = false;
    this._lyricManual = false;
  }

  /**
   * 真实词级 cue 展开为逐字符 { start, end }（增强 LRC / OpenSubsonic line.words）。
   * 没有真实词级时间戳时返回 null，渲染层改用整行平滑强调，不做假逐字动画。
   */
  _charCues(line) {
    const words = line?.words;
    if (!line?.wordSynced || !words || !words.length) return null;
    const text = splitChars(line.text);
    const plain = words.map((word) => word.text).join('');
    if (splitChars(plain).join('') !== text.join('')) return null;
    const cues = [];
    words.forEach((word) => {
      const count = splitChars(word.text).length;
      for (let i = 0; i < count; i += 1) {
        cues.push({ start: word.time, end: word.end ?? line.end });
      }
    });
    return cues.length === text.length ? cues : null;
  }

  /** 当前行逐字 span：仅在存在真实词级时间戳时拆分；否则返回整行纯文本 */
  _charSpans(line) {
    // 逐字拆分：换行后也严格按第一行 → 第二行的字符顺序填色，杜绝两行同时着色
    return splitChars(line.text).map((char, index) => html`<span class="lyric-char" data-i=${index}>${char}</span>`);
  }

  /** 当前行结束时刻：直接使用解析层规范化的 line.end（下一行起点 - 1ms） */
  _lineEnd(active) {
    const line = this._view.lyrics?.lines?.[active];
    if (!line) return 1;
    const start = line.time || 0;
    return line.end && line.end > start ? line.end : start + 0.5;
  }

  /**
   * 当前行已唱进度 0~1：严格以 audio.currentTime 为唯一时钟，
   * 在「本行开始 → 本行结束」之间线性插值；无提前量、无字数估算。
   */
  _lineProgress(active) {
    const lyr = this._view.lyrics;
    if (!lyr || !lyr.lines || !lyr.lines.length || active < 0) return 0;
    const time = player.getCurrentTime() + player.getLyricOffset();
    let start = 0;
    let end = 1;
    if (lyr.synced) {
      start = lyr.lines[active]?.time || 0;
      end = this._lineEnd(active);
    } else {
      const duration = this._view.duration || 0;
      const count = lyr.lines.length || 1;
      if (duration > 0) {
        start = (active / count) * duration;
        end = ((active + 1) / count) * duration;
      } else {
        start = active;
        end = active + 1;
      }
    }
    const span = end - start;
    if (!(span > 0.001)) return 1;
    return Math.max(0, Math.min(1, (time - start) / span));
  }

  /** 命中规则：audio.currentTime >= line.time，无任何硬编码提前量 */
  _lyricIndex() {
    const lyr = this._view.lyrics;
    if (!lyr || lyr.status !== 'ready' || !lyr.lines || lyr.lines.length === 0) return -1;
    const time = player.getCurrentTime() + player.getLyricOffset();
    if (lyr.synced) {
      let active = -1;
      for (let i = 0; i < lyr.lines.length; i += 1) {
        if (lyr.lines[i].time <= time) active = i;
        else break;
      }
      return active;
    }
    const duration = this._view.duration || 0;
    if (duration > 0) {
      const ratio = Math.max(0, Math.min(0.9999, time / duration));
      return Math.floor(ratio * lyr.lines.length);
    }
    return -1;
  }

  /**
   * 固定两行歌词窗口内，如当前行附近超宽则等比例缩小字号，避免长句在窄卡片里换行截断。
   */
  _fitLyrics() {
    const root = this.renderRoot || this.shadowRoot;
    const boxes = root?.querySelectorAll('.lyrics.preview[data-window]:not(.chapters)');
    if (!boxes || !boxes.length) return;
    boxes.forEach((box) => {
      // 章节清单保持与歌词一致的固定字号，不参与按行宽动态缩放
      if (box.classList.contains('chapters')) return;
      // 缩放作用在内部文本上，窗口高度保持恒定，避免长句时歌词窗口忽高忽低
      const inner = box.querySelector('.lyrics-inner');
      if (!inner) return;
      inner.style.fontSize = '';
      const style = window.getComputedStyle(box);
      const avail = box.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      if (!avail) return;
      const lines = [...inner.querySelectorAll('.lyric-line')];
      if (!lines.length) return;
      let maxWidth = 0;
      lines.forEach((line) => {
        if (line.scrollWidth > maxWidth) maxWidth = line.scrollWidth;
      });
      if (maxWidth > avail) {
        const base = parseFloat(style.fontSize) || 0;
        if (base > 0) {
          inner.style.fontSize = `${((base * avail) / maxWidth * 0.98).toFixed(2)}px`;
        }
      }
    });
  }

  _syncLyricScroll() {
    if (this._lyricDragging || this._lyricManual) return;
    const active = this._lyricIndex();
    const songId = this._view.lyrics?.songId || '';
    if (active === this._lastLyricIndex && songId === this._lastLyricSong) return;
    this._lastLyricIndex = active;
    this._lastLyricSong = songId;
    const root = this.renderRoot || this.shadowRoot;
    const box = root?.querySelector('.lyrics.preview:not(.chapters)');
    if (!box) return;
    const line = box.querySelector('.lyric-line.active');
    if (!line) {
      box.scrollTop = 0;
      return;
    }
    // 两行窗口：当前行贴顶、下一行紧随其后，不再上下各露半行
    const padTop = parseFloat(getComputedStyle(box).paddingTop) || 0;
    const target = Math.max(0, line.offsetTop - padTop);
    if (typeof box.scrollTo === 'function') {
      box.scrollTo({ top: target, behavior: 'smooth' });
    } else {
      box.scrollTop = target;
    }
  }

  /**
   * 有声书章节清单：直接按 DOM 中已高亮的章节行垂直居中，
   * 不依赖歌词索引（ABS 没有 LRC，歌词索引与章节序号并不等价）。
   */
  _syncChapterScroll() {
    if (this._lyricDragging || this._lyricManual) return;
    const root = this.renderRoot || this.shadowRoot;
    const box = root?.querySelector('.lyrics.preview.chapters');
    if (!box) return;
    const line = box.querySelector('.lyric-line.active');
    if (!line) {
      box.scrollTop = 0;
      return;
    }
    const padTop = parseFloat(getComputedStyle(box).paddingTop) || 0;
    const target = Math.max(0, line.offsetTop - padTop);
    if (Math.abs(box.scrollTop - target) < 1) return;
    // 章节切换不像逐行歌词那样频繁，直接定位即可；平滑滚动会被后续 updated() 反复重置
    box.scrollTop = target;
  }

  updated(changedProperties) {
    // 必须调用父类：SDK 在 updated 中对比 spCtx 并触发
    // onWidgetInfoChanged / onDarkModeChanged / onLanguageChanged
    super.updated(changedProperties);
    // 纯色卡片的自定义底色与不透明度（设置在 host 上，shadow DOM 内通过 CSS 变量继承）
    this.style.setProperty(
      '--zm-card-color',
      solidColorWithOpacity(this.display.cardSolidColor, this.display.cardSolidOpacity),
    );
    // 歌词文字色随卡片底色自适应（浅底用深色字、深底用浅色字）
    const themeVars = lyricThemeVars(this.display, Boolean(this.spCtx?.darkMode));
    Object.entries(themeVars).forEach(([key, value]) => this.style.setProperty(key, value));
    this._fitLyrics();
    this._syncTonearm();
    this._observeTonearm();
    this._syncTimerPopover();
    this._syncCardBackground();
    this._updateLyricChars();
    this._ensureLyricAnimation();
    // 桌面鼠标模式：弹层 / 歌单关闭后若鼠标已离开卡片，则立即收起控件
    if (!this._touchUi && this.controlsRevealed && !this._hoverInside && !this._controlsPinned) {
      this._hideControls();
    }
  }

  /** 以真实播放时钟逐字点亮当前行；换行后按字符顺序推进，第二行不会与第一行同时填色 */
  _updateLyricChars() {
    const root = this.renderRoot || this.shadowRoot;
    const lyr = this._view.lyrics;
    if (!root || !lyr || lyr.status !== 'ready' || !lyr.lines?.length) return;
    const active = this._lyricIndex();
    if (active < 0) return;
    const time = player.getCurrentTime() + player.getLyricOffset();
    const progress = this._lineProgress(active);
    const cues = this._charCues(lyr.lines[active]);
    root.querySelectorAll('.lyric-line.active, .ticker-line.active').forEach((el) => {
      if (Number(el.dataset.index) !== active) return;
      el.style.setProperty('--kp', progress.toFixed(3));
      const spans = el.querySelectorAll('.lyric-char');
      if (!spans.length) return;
      if (cues && spans.length === cues.length) {
        el.classList.add('word-synced');
        for (let i = 0; i < spans.length; i += 1) {
          const nextState = time >= cues[i].start ? 'lit' : '';
          if (spans[i].dataset.state !== nextState) spans[i].dataset.state = nextState;
        }
      } else {
        // 无词级时间戳：按本行真实起止时间 --kp 顺序点亮字符，换行也只推进第一行后再推进第二行
        const lit = Math.round(progress * spans.length);
        for (let i = 0; i < spans.length; i += 1) {
          const nextState = i < lit ? 'lit' : '';
          if (spans[i].dataset.state !== nextState) spans[i].dataset.state = nextState;
        }
      }
    });
  }

  _ensureLyricAnimation() {
    if (!this._view.playing || !LYRICS_SIZES.has(this._size)) return;
    if (this._tickerRaf) return;
    const step = () => {
      this._tickerRaf = 0;
      // 后台标签页停止帧动画，回到前台由 visibilitychange 重新拉起
      if (typeof document !== 'undefined' && document.hidden) return;
      this._updateLyricChars();
      if (this._view.playing) this._tickerRaf = requestAnimationFrame(step);
    };
    this._tickerRaf = requestAnimationFrame(step);
  }

  /* ---------------------------- 提示态 ---------------------------- */

  _setupHint() {
    return html`<div class="card plain" @click=${this._handleCardClick}>
      <div class="glass"></div>
      <div class="hint">
        <div class="hint-icon">${MUSIC_ICON}</div>
        <div class="hint-title">${this.t('WIDGET_NOT_CONFIGURED')}</div>
        <button
          class="setup-btn"
          @click=${(event) => {
    event.stopPropagation();
    this._openSettings();
  }}
        >
          ${this.t('WIDGET_BTN_SETUP')}
        </button>
      </div>
    </div>`;
  }

  _emptyHint() {
    return html`<div class="card plain" @click=${this._handleCardClick}>
      <div class="glass"></div>
      ${this._openMainButton()}
      <div class="hint">
        <div class="hint-icon">${MUSIC_ICON}</div>
        <span>${this.t('WIDGET_NO_SONG')}</span>
      </div>
    </div>`;
  }

  /* ---------------------------- 各尺寸布局 ---------------------------- */

  /** 封面区域：方形铺满可用空间；黑胶/碟片为居中的正方形舞台（唱针入口移到卡片层级，便于锚定卡片左上角） */
  _artZone(size) {
    const circular = this._artStyle !== 'square';
    return html`<div class="art-zone">
      <div class="art-stage ${circular ? 'circular' : 'square'}">
        ${this._artwork(size)}
      </div>
    </div>`;
  }

  _cardClass(size, extra = '') {
    const d = this.display;
    return `card size-${size} style-${this._artStyle} tone-${d.cardTone} radius-${d.cardRadius} controls-${d.controlsMode} ${this._touchUi ? 'touch-ui' : ''} ${this.controlsRevealed ? 'controls-revealed' : ''} ${this.tracklistOpen ? 'tracklist-open' : ''} ${this.timerMenuOpen ? 'timer-open' : ''} ${extra}`;
  }

  /** 歌名 + 歌手两行（压窄版）；有声书为书名 + 作者 */
  _meta() {
    const song = this._metaSong || {};
    return html`<div class="meta">
      <div class="title" title=${song.title || ''}>${song.title || '-'}</div>
      <div class="artist" title=${song.artist || ''}>${song.artist || '-'}</div>
    </div>`;
  }

  /** CD 正中显示的歌曲信息（无底色，仅用于黑胶唱片样式） */
  _cdMeta() {
    const song = this._metaSong || {};
    return html`<div class="cd-meta">
      <div class="title" title=${song.title || ''}>${song.title || '-'}</div>
      <div class="artist" title=${song.artist || ''}>${song.artist || '-'}</div>
    </div>`;
  }

  /** 随歌词区显示的单行歌曲信息（纯黑胶 / 方形封面等不叠加在画面中心时使用一次） */
  _lineMeta() {
    const song = this._metaSong || {};
    const text = [song.title || '-', song.artist].filter(Boolean).join(' · ');
    return html`<div class="lyric-meta" title=${text}>${text}</div>`;
  }

  _renderStandard() {
    const circular = this._artStyle !== 'square';
    const showCenterMeta = this._artStyle === 'vinyl';
    // 纯黑胶：歌名信息不放唱片中心，改为唱片下方一行（与 4×4 纯黑胶一致，按卡片比例缩小）
    const showLineMeta = this._artStyle === 'disc';
    return html`<div class="${this._cardClass('2x2')}" @click=${this._handleCardClick}>
      <div class="glass"></div>
      ${this._cardBackground()}
      ${this._headActions()}
      ${this._switchConfirm()}
      <div class="body standard-body ${circular ? 'circular' : 'square'}">
        ${circular
    ? html`<div class="cd-player standard-cd">
            <div class="cd-stage">
              ${this._cdDisc(320)}
              ${showCenterMeta ? this._cdMeta() : nothing}
            </div>
          </div>
          ${showLineMeta ? this._lineMeta() : nothing}`
    : html`${this._artZone(320)}${this._meta()}`}
        ${this._progressBar()}
      </div>
      ${this._trackToggle()}
      ${this._controlsLayer()}
      ${this._trackPanel()}
    </div>`;
  }

  _renderLarge(size) {
    // 2×4 横版：左侧封面，右侧歌名信息 + 单行歌词 + 进度条
    const showLyrics = this._showLyrics && LYRICS_SIZES.has(size);
    return html`<div class="${this._cardClass(size)}" @click=${this._handleCardClick}>
      <div class="glass"></div>
      ${this._cardBackground()}
      ${this._headActions()}
      ${this._switchConfirm()}
      <div class="body row-body">
        ${this._artZone(500)}
        <div class="side">
          ${this._meta()}
          <div class="side-bottom">
            ${showLyrics ? this._lyricsBlock() : nothing}
            ${this._progressBar()}
          </div>
        </div>
      </div>
      ${this._trackToggle()}
      ${this._controlsLayer()}
      ${this._trackPanel()}
    </div>`;
  }

  _renderFour() {
    // 4×4：方形封面按封面样式显示；黑胶/纯碟片样式为居中放大的 CD 播放器
    const size = '4x4';
    const style = this._artStyle;
    const showLyrics = this._showLyrics && LYRICS_SIZES.has(size);
    const showCenterMeta = style === 'vinyl';
    const showLineMeta = style !== 'vinyl';
    return html`<div class="${this._cardClass(size)}" @click=${this._handleCardClick}>
      <div class="glass"></div>
      ${this._cardBackground()}
      ${this._headActions()}
      ${this._switchConfirm()}
      <div class="body four-body">
        <div class="cd-player">
          <div class="cd-stage ${style === 'square' ? 'square-stage' : ''}">
            ${style === 'square'
    ? html`<div class="four-art">${this._artwork(600)}</div>`
    : html`${this._cdDisc(600)}`}
            ${showCenterMeta ? this._cdMeta() : nothing}
          </div>
        </div>
        ${showLineMeta ? this._lineMeta() : nothing}
        ${showLyrics ? this._lyricsBlock() : nothing}
        ${this._progressBar()}
      </div>
      ${this._trackToggle()}
      ${this._controlsLayer()}
      ${this._trackPanel()}
    </div>`;
  }

  /** CD 唱片：黑胶圆盘（中心为圆形封面；纯碟片模式或无封面时为媒体库图标） */
  _cdDisc(size = 600) {
    const showCover = this.display.showCover;
    const list = showCover ? player.coverCandidatesForSong(this._song, size, this._slotConfig) : [];
    const generic = this._isAbs && showCover && list.length === 0
      ? absGenericCover(this._song?.abs?.bookTitle || this._song?.title || '')
      : '';
    const candidates = generic ? [generic] : list;
    this._coverCandidates = candidates;
    const url = candidates[0] || '';
    const spin = this._view.playing ? 'playing' : '';
    const logoSuffix = `lib-${this._activeSlot}`;
    const useLogo = this._artStyle === 'disc' || !url;
    return html`<div class="cd-disc artwork disc ${spin}">
      ${useLogo
    ? html`<div class="disc-center ${logoSuffix}">
            <img class="disc-logo" src=${this._brandIcon} alt="" />
          </div>`
    : html`<img
            class="cd-cover"
            src=${url}
            alt=""
            decoding="async"
            fetchpriority="high"
            @load=${this._onCoverLoad}
            @error=${this._onCoverError}
          />
          <div class="cover-placeholder fallback">
            <img class="placeholder-logo ${logoSuffix}" src=${this._brandIcon} alt="" />
          </div>`}
    </div>`;
  }

  /** 1×2 / 2×1 / 1×full / 1×1 等旧尺寸不再支持：提示用户调整为 2×2 或更大 */
  _unsupportedSize() {
    return html`<div class="${this._cardClass(this._size, 'plain')}" @click=${this._handleCardClick}>
      <div class="glass"></div>
      <div class="hint">
        <div class="hint-icon">${MUSIC_ICON}</div>
        <span>${this.t('WIDGET_SIZE_UNSUPPORTED')}</span>
      </div>
    </div>`;
  }

  render() {
    const dark = this.spCtx?.darkMode ? 'dark' : '';
    const size = this._size;
    let content;
    if (!this._configured) content = this._setupHint();
    else if (!this._sizeSupported) content = this._unsupportedSize();
    else if (!this._song) content = this._emptyHint();
    else if (size === '2x4') content = this._renderLarge(size);
    else if (size === '4x4') content = this._renderFour();
    else content = this._renderStandard();

    const error = this._view.error || '';
    const warning = this._view.speakerWarning || '';
    return html`<div class="widget ${dark}">
      ${content}
      ${this.favToast ? html`<div class="fav-toast" role="status">${this.favToast}</div>` : nothing}
      ${error && error !== this.dismissedPlaybackError
    ? html`<div class="playback-error" role="alert" @click=${(event) => event.stopPropagation()}>
              <span>${error}</span>
              <button title="关闭" @click=${() => { this.dismissedPlaybackError = error; }}>✕</button>
            </div>`
    : (warning
      ? html`<div class="playback-error warning" role="status" @click=${(event) => event.stopPropagation()}>
              <span>${warning}</span>
            </div>`
      : nothing)}
      ${this._timerPopover()}
    </div>`;
  }

  onDisconnected() {
    if (this._activateHandler) {
      this.removeEventListener('click', this._activateHandler, true);
      this._activateHandler = null;
    }
    if (this._unsubscribe) {
      player.unsubscribe(this._unsubscribe);
      this._unsubscribe = null;
    }
    if (this._visibilityHandler) {
      document.removeEventListener('visibilitychange', this._visibilityHandler);
      this._visibilityHandler = null;
    }
    if (this._tickerRaf) {
      cancelAnimationFrame(this._tickerRaf);
      this._tickerRaf = 0;
    }
    this._unbindTimerDismiss();
    this._teardownControlsAutoHide();
    if (this._armObserver) {
      this._armObserver.disconnect();
      this._armObserver = null;
      this._armTargets = null;
    }
    if (this._favToastTimer) {
      this.spCtx?.api?.timer?.clearTimeout?.(this._favToastTimer);
      this._favToastTimer = 0;
    }
  }

  static styles = css`
    :host {
      display: block;
      width: 100%;
      height: 100%;
    }
    * {
      box-sizing: border-box;
    }
    .widget {
      width: 100%;
      height: 100%;
      overflow: hidden;
      color: #fff;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', sans-serif;
    }
    .card {
      position: relative;
      width: 100%;
      height: 100%;
      overflow: hidden;
      border-radius: var(--sp-widget-radius, 16px);
      padding: 10px;
    }
    .glass {
      position: absolute;
      inset: 0;
      z-index: 0;
      pointer-events: none;
      background: linear-gradient(160deg, #1c2740 0%, #2b2145 100%);
    }
    /* 纯色底：沿用配置卡片底色与不透明度 */
    .card.tone-solid .glass {
      background: var(--zm-card-color, #101827);
    }
    /* 封面整卡背景：当前曲目封面铺满 + 交叉淡入 + 暗色遮罩保证白字可读 */
    .card-bg {
      position: absolute;
      inset: 0;
      z-index: 0;
      overflow: hidden;
      pointer-events: none;
    }
    .card-bg.off { display: none; }
    /* 封面取色背景（网易云式模糊色块）：优先用提取的主色生成模糊色域，取色失败降级为高模糊封面色块；
       不直接展示清晰封面，确保文字与图标始终可读 */
    .card-bg::after {
      content: '';
      position: absolute;
      inset: 0;
      z-index: 3;
      background: linear-gradient(180deg, rgba(6, 10, 20, 0.38) 0%, rgba(6, 10, 20, 0.3) 45%, rgba(6, 10, 20, 0.6) 100%);
    }
    .card-bg-layer {
      position: absolute;
      inset: -25%;
      background-size: cover;
      background-position: center;
      opacity: 0;
      transition: opacity 0.45s ease;
      filter: blur(40px) saturate(1.35) brightness(0.68);
      transform: scale(1.15);
    }
    .card-bg-layer.gradient {
      inset: 0;
      transform: none;
      filter: none;
      background-size: cover;
    }
    .card-bg-layer.show { opacity: 1; }
    .card.radius-small { border-radius: 8px; }
    .card.radius-medium { border-radius: 16px; }
    .card.radius-large { border-radius: 24px; }
    .card.plain {
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .body {
      position: relative;
      z-index: 1;
      width: 100%;
      height: 100%;
      display: flex;
      min-width: 0;
      /* 作为尺寸容器，供标题 / 歌词字号按卡片实际空间自适应 */
      container-type: size;
      /* 控件显示时通过压缩内容区高度实现整体缩小并上移让位，内容始终留在画面内 */
      padding-bottom: 0;
      transition: padding-bottom 0.24s cubic-bezier(0.22, 0.61, 0.36, 1);
    }
    .standard-body {
      flex-direction: column;
      align-items: center;
      gap: 6px;
    }
    .row-body {
      flex-direction: row;
      align-items: center;
      gap: 14px;
    }
    /* 4×4：上排左侧封面 + 右侧歌曲信息（两个方块区域），下方整块为歌词区 */
    .four-body {
      flex-direction: column;
      align-items: stretch;
      gap: 6px;
    }
    .four-top {
      display: flex;
      flex-direction: row;
      align-items: center;
      gap: 12px;
      height: 46%;
      min-height: 0;
      flex-shrink: 0;
    }
    .four-top .art-zone {
      height: 100%;
      width: 46cqh;
      flex: 0 0 46cqh;
    }
    .four-side {
      flex: 1;
      min-width: 0;
      height: 100%;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      text-align: center;
      padding: 0 2px;
    }
    .four-body > .lyrics {
      flex: 1;
      min-height: 0;
      width: 100%;
    }
    /* 1×full：CSS Grid 固定两列，左列宽严格等于内容区高度（正方形唱片），
       右列承载歌曲信息 / 歌词带 / 控件感应区，三槽位与三媒体库布局完全一致 */
    .full-body {
      display: grid;
      /* 第一列由唱片自身高度 + 1:1 比例决定，不依赖 cqh（在 .body 上声明 cqh 会回退到视口） */
      grid-template-columns: auto minmax(0, 1fr);
      grid-template-rows: 100%;
      align-items: stretch;
      gap: 12px;
    }
    .full-body .art-zone {
      grid-column: 1;
      height: 100%;
      width: auto;
      aspect-ratio: 1 / 1;
    }
    .full-side {
      grid-column: 2;
      /* 不设 relative：内部歌词带以 .card 为基准，按卡片 25% 对齐昨天的位置 */
      min-width: 0;
      height: 100%;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
      gap: 0;
      padding: 0;
    }
    /* 歌词带与提示文案相对右侧列左缘定位，与各媒体库控件左缘完全一致 */
    .full-side .lyrics {
      margin: 0;
      flex: none;
      align-self: stretch;
    }
    .full-side .lyrics.empty {
      align-self: flex-start;
      min-height: 1.4em;
    }
    .compact-body {
      align-items: center;
      gap: 4px;
    }
    .compact-body.vertical {
      flex-direction: column;
      justify-content: flex-start;
      padding-top: 18px;
      text-align: center;
    }
    .compact-body.horizontal {
      flex-direction: row;
      padding: 0 2px;
    }
    .meta {
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
      transition: opacity 0.18s ease;
    }
    .standard-body .meta {
      flex-shrink: 0;
      flex-direction: row;
      align-items: baseline;
      justify-content: center;
      gap: 8px;
      width: 100%;
      padding: 0 2px;
      overflow: hidden;
    }
    /* 2×2：无歌词，歌名与歌手合并为一行显示 */
    .standard-body .meta .title {
      flex: 0 1 auto;
      min-width: 0;
      font-size: clamp(14px, 6cqh, 18px);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .standard-body .meta .artist {
      flex: 0 1 auto;
      min-width: 0;
      font-size: clamp(11px, 4.5cqh, 14px);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .row-body .side {
      flex: 1;
      min-width: 0;
      height: 100%;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 8px;
      gap: clamp(6px, 2.6cqh, 12px);
      padding: 14px 20px 12px 0;
    }
    /* 2×4：封面保持 42% 不变；右侧歌名信息与歌词延伸到卡片右缘，
       只有标题第一行通过首行占位避让右上角 logo（logo 与文字不重叠即可） */
    .size-2x4 .side {
      justify-content: flex-start;
      gap: clamp(6px, 3.6cqh, 18px);
      /* 借出卡片右侧内边距，让歌词区/文字贴到卡片右边 */
      margin-right: -10px;
      padding: 8px 0;
    }
    .size-4x4 .side {
      gap: 10px;
      gap: clamp(8px, 3cqh, 14px);
      padding: 16px 20px 16px 0;
    }
    .row-body .meta {
      gap: 4px;
    }
    .size-2x4 .meta {
      gap: 2px;
      padding-right: 0;
    }
    .four-side .meta {
      gap: 4px;
      padding: 0 2px;
      width: 100%;
      align-items: center;
    }
    .compact-body .meta {
      flex: 1;
    }
    .compact-body.vertical .meta {
      flex: 0 0 auto;
      width: 100%;
      align-items: center;
      text-align: center;
    }
    .title {
      font-size: 14px;
      font-weight: 600;
      line-height: 1.35;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.55);
    }
    .title.big {
      font-size: 20px;
      font-size: clamp(19px, 11.5cqh, 23px);
      white-space: normal;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      text-overflow: clip;
      text-wrap: balance;
    }
    /* 4×4：歌名在右侧空白区域居中显示，常规长度一行显示完，确实很长再换行（最多两行） */
    .size-4x4 .title.big {
      font-size: clamp(20px, 5cqh, 28px);
      line-height: 1.24;
      letter-spacing: -0.01em;
      overflow-wrap: anywhere;
      text-align: center;
      text-wrap: pretty;
    }
    /* 2×4：整体字号加大；标题最多两行，第一行右侧避让右上角 logo，第二行可用满整行宽度 */
    .size-2x4 .title.big {
      display: block;
      font-size: 25px;
      font-size: clamp(21px, 12.5cqh, 27px);
      line-height: 1.25;
      /* 覆盖 .title.big 的 balance：balance 会在避让区下把字提前挤到第二行（如“人”字），
         改为自然换行，第一行铺到 logo 左侧，第二行铺满整行 */
      text-wrap: wrap;
      max-height: 2.5em;
      overflow: hidden;
      overflow-wrap: anywhere;
    }
    .size-2x4 .title-avoid {
      float: right;
      /* 右侧 logo 按钮 30px + 右边距 7px = 37px，避让区取 38px：
         首行文字可贴到 logo 左侧 1px 外（字形自带边距，视觉约 2px，不重叠），
         避免恰好差 1px 把最后一个字挤到第二行（如“2002年的第一场雪”的“雪”） */
      width: 38px;
      height: 1.25em;
      pointer-events: none;
    }
    /* 1×full：右侧单行歌曲信息（大字号歌名 + 歌手 · 专辑），整行铺满 */
    .full-meta {
      flex-direction: row;
      align-items: baseline;
      gap: 12px;
      min-width: 0;
      padding: 0 34px 0 2px;
      flex-shrink: 0;
    }
    .full-meta .title {
      flex: 0 1 auto;
      max-width: 100%;
      min-width: 0;
      font-size: clamp(16px, 34cqh, 48px);
      font-weight: 700;
      line-height: 1.05;
      letter-spacing: -0.01em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .full-sub {
      flex: 0 1 auto;
      display: flex;
      align-items: baseline;
      gap: 8px;
      min-width: 0;
    }
    .full-meta .artist,
    .full-meta .album {
      flex: 0 1 auto;
      min-width: 0;
      font-size: clamp(11px, 16cqh, 22px);
      line-height: 1.15;
      color: rgba(255, 255, 255, 0.82);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .full-meta .album {
      font-size: clamp(10px, 14cqh, 20px);
      color: rgba(255, 255, 255, 0.6);
    }
    .full-meta .album::before {
      content: '·';
      margin-right: 7px;
      opacity: 0.7;
    }
    .compact-body .title {
      font-size: 12px;
    }
    .artist,
    .album {
      font-size: 12px;
      color: rgba(255, 255, 255, 0.74);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
    }
    .compact-body .artist {
      font-size: 11px;
    }
    /* 1×2 横版：歌曲信息字号加大 */
    .size-1x2 .compact-body.horizontal {
      gap: 8px;
      padding: 0 2px;
    }
    .size-1x2 .compact-body .title {
      font-size: clamp(13px, 17cqh, 17px);
    }
    .size-1x2 .compact-body .artist {
      font-size: clamp(11px, 12cqh, 13px);
    }
    /* 2×1 竖版：歌名允许换行并完整显示（不再省略），歌手名称右对齐 */
    .size-2x1 .compact-body.vertical .meta {
      align-items: stretch;
      gap: 4px;
    }
    .size-2x1 .compact-body .title {
      font-size: clamp(14px, 7.5cqh, 18px);
      line-height: 1.3;
      white-space: normal;
      overflow: visible;
      text-overflow: clip;
      overflow-wrap: anywhere;
      text-align: center;
      text-wrap: balance;
    }
    .size-2x1 .compact-body .artist {
      font-size: clamp(12px, 5.5cqh, 14px);
      text-align: right;
    }
    .row-body .artist,
    .row-body .album {
      font-size: 12px;
      font-size: clamp(12px, 4cqh, 15px);
    }
    .size-2x4 .artist,
    .size-2x4 .album {
      font-size: 15px;
      font-size: clamp(14px, 7.8cqh, 17px);
    }
    .four-side .artist,
    .four-side .album {
      font-size: 18px;
      font-size: clamp(15px, 4.6cqh, 21px);
      line-height: 1.32;
    }
    .four-side .album {
      color: rgba(255, 255, 255, 0.58);
    }
    /* 紧凑布局竖排时 .meta 为居中对齐，不设 max-width 会让 nowrap 文本按内容宽度溢出 */
    .compact-body .title,
    .compact-body .artist {
      max-width: 100%;
    }
    .art-zone {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      min-width: 0;
      min-height: 0;
      /* 作为尺寸容器，唱臂舞台可用 cqmin 取封面区域短边，始终为正方形 */
      container-type: size;
    }
    .art-stage {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      height: 100%;
      min-width: 0;
      min-height: 0;
    }
    /* 黑胶/碟片舞台取短边；2x4、4x4 左侧栏与通栏布局下方形封面也按短边居中 */
    .art-stage.circular,
    .row-body .art-stage {
      width: 100cqmin;
      height: 100cqmin;
      flex-shrink: 0;
    }
    .standard-body .art-zone {
      flex: 1;
      width: 100%;
      min-height: 0;
      overflow: hidden;
    }
    /* 2×2：封面按短边取正方形并尽量放大，完整显示不裁切 */
    .standard-body .art-stage {
      width: calc(100cqmin * 0.94);
      height: calc(100cqmin * 0.94);
      flex-shrink: 0;
    }
    .row-body .art-zone {
      width: 42%;
      max-width: 230px;
      height: 100%;
      flex-shrink: 0;
    }
    .compact-body .art-zone {
      flex-shrink: 0;
    }
    /* 2×1 竖版：封面靠上放大并贴近右上角极音乐按钮 */
    .size-2x1 .compact-body .art-zone {
      width: 92cqw;
      height: 92cqw;
    }
    /* 1×2 横版：左侧正方形封面铺满卡片内容高度，完整显示不裁切 */
    .size-1x2 .compact-body .art-zone {
      width: 100cqh;
      height: 100cqh;
      align-self: stretch;
    }
    @keyframes zm-fav-pulse {
      50% {
        transform: scale(1.18);
      }
    }
    .fav-toast {
      position: absolute;
      left: 50%;
      top: 8px;
      transform: translateX(-50%);
      z-index: 7;
      max-width: calc(100% - 16px);
      padding: 5px 10px;
      border-radius: 999px;
      background: rgba(9, 11, 18, 0.88);
      color: #fff;
      font-size: 11px;
      line-height: 1.3;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      pointer-events: none;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
      -webkit-backdrop-filter: blur(8px);
      backdrop-filter: blur(8px);
    }
    .playback-error {
      position: absolute;
      left: 8px;
      right: 8px;
      bottom: 8px;
      z-index: 20;
      display: flex;
      align-items: flex-start;
      gap: 6px;
      padding: 7px 9px;
      border-radius: 8px;
      background: rgba(153, 27, 27, 0.96);
      color: #fff;
      font-size: 11px;
      line-height: 1.4;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
      overflow-wrap: anywhere;
    }
    .playback-error.warning {
      background: rgba(146, 64, 14, 0.95);
    }
    .card-progress.locked .progress,
    .progress-row.locked .progress {
      opacity: 0.65;
      cursor: default;
    }
    .playback-error span {
      flex: 1;
    }
    .playback-error button {
      flex: none;
      border: 1px solid rgba(255, 255, 255, 0.55);
      background: transparent;
      color: #fff;
      border-radius: 4px;
      padding: 0 5px;
      cursor: pointer;
      font-size: 11px;
      line-height: 1.5;
    }
    .artwork {
      position: relative;
      flex-shrink: 0;
    }
    .artwork.square {
      width: 100%;
      height: 100%;
      overflow: hidden;
      border-radius: 2px;
      background: linear-gradient(135deg, #27324a, #3a2f55);
    }
    .row-body .artwork.square {
      width: 100%;
      height: 100%;
    }
    .artwork.square img {
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: block;
    }
    .cover-placeholder {
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      background: #1b1530;
      width: 100%;
      height: 100%;
    }
    .cover-placeholder svg {
      width: 42%;
      height: 42%;
      max-width: 44px;
      max-height: 44px;
    }
    .cover-placeholder img.placeholder-logo {
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: block;
    }
    /* 极音乐 logo 为圆角方形带透明留白，放大铺满避免出现「方块套方块」 */
    .cover-placeholder img.placeholder-logo.lib-lib1 {
      object-fit: cover;
      transform: scale(1.36);
    }
    .artwork.square .cover-placeholder.fallback {
      display: none;
    }
    .artwork.square .cover-placeholder.fallback.show {
      display: flex;
    }
    .artwork.vinyl,
    .artwork.disc {
      width: 100%;
      height: 100%;
      border-radius: 50%;
      overflow: hidden;
      background: repeating-radial-gradient(
        circle at 50% 50%,
        #0e0e11 0 2px,
        #1a1a1f 2px 3px,
        #0f0f12 3px 5px
      );
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45), inset 0 0 0 1px rgba(255, 255, 255, 0.07);
      display: flex;
      align-items: center;
      justify-content: center;
      animation: zm-spin 22s linear infinite;
      animation-play-state: paused;
    }
    .artwork.vinyl.playing,
    .artwork.disc.playing {
      animation-play-state: running;
    }
    .artwork.vinyl::after,
    .artwork.disc::after {
      content: '';
      position: absolute;
      inset: 0;
      border-radius: 50%;
      pointer-events: none;
      background: conic-gradient(
        from 30deg,
        rgba(255, 255, 255, 0.12),
        rgba(255, 255, 255, 0) 20%,
        rgba(255, 255, 255, 0.06) 46%,
        rgba(255, 255, 255, 0) 70%,
        rgba(255, 255, 255, 0.1)
      );
    }
    .artwork.vinyl .vinyl-cover {
      position: relative;
      z-index: 1;
      width: 64%;
      height: 64%;
      border-radius: 50%;
      object-fit: cover;
      border: 2px solid rgba(0, 0, 0, 0.45);
      box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.32);
    }
    .artwork.vinyl .vinyl-fallback {
      display: none;
      position: relative;
      z-index: 1;
      width: 64%;
      height: 64%;
      border-radius: 50%;
      overflow: hidden;
      background: #1b1530;
    }
    .artwork.vinyl .vinyl-fallback.show {
      display: flex;
    }
    .artwork.vinyl .vinyl-fallback img.placeholder-logo {
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: block;
    }
    .artwork.vinyl .vinyl-fallback img.placeholder-logo.lib-lib1 {
      object-fit: cover;
      transform: scale(1.36);
    }
    .artwork.disc .disc-center {
      position: relative;
      z-index: 1;
      width: 34%;
      height: 34%;
      border-radius: 50%;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
      /* 白色圆底仅作透明像素托底；圆形图标内切铺满后不可见，不会形成外圈白边 */
      background: #fff;
    }
    .artwork.disc .disc-center::after {
      content: '';
      position: absolute;
      inset: 0;
      border-radius: 50%;
      pointer-events: none;
      box-shadow: inset 0 1px 5px rgba(30, 10, 60, 0.18);
    }
    .artwork.disc .disc-logo {
      width: 100%;
      height: 100%;
      display: block;
      /* 圆形 PNG 内切于正方形，contain 恰好铺满中心圆，四周无留白 */
      object-fit: contain;
    }
    /* 极音乐图标是圆角方形带透明留白，放大铺满避免出现「圆里套方形」 */
    .artwork.disc .disc-center.lib-lib1 .disc-logo {
      object-fit: cover;
      transform: scale(1.36);
    }
    @keyframes zm-spin {
      to {
        transform: rotate(360deg);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .artwork.vinyl,
      .artwork.disc {
        animation: none;
      }
    }
    .track-toggle {
      position: absolute;
      left: 2px;
      top: 2px;
      z-index: 4;
      width: 28px;
      height: 28px;
      padding: 0;
      border: none;
      border-radius: 50%;
      background: rgba(12, 14, 22, 0.55);
      color: #fff;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      -webkit-backdrop-filter: blur(6px);
      backdrop-filter: blur(6px);
      transition: transform 0.35s ease, background 0.15s ease, filter 0.15s ease;
    }
    .track-toggle svg {
      width: 16px;
      height: 16px;
    }
    /* 方形封面：左上角一枚固定圆形轴承座（中心圆点）作为曲目清单入口，尺寸与顶行红心按钮一致 */
    .track-toggle.tri {
      left: 6px;
      top: 6px;
      width: 32px;
      height: 32px;
      padding: 0;
      border-radius: 50%;
      background: transparent;
      overflow: visible;
      pointer-events: auto;
      -webkit-backdrop-filter: none;
      backdrop-filter: none;
      filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.45));
      transition: filter 0.15s ease, transform 0.15s ease;
    }
    .track-toggle.tri svg {
      width: 100%;
      height: 100%;
      display: block;
      pointer-events: none;
    }
    .track-toggle.tri:hover {
      background: transparent;
      transform: scale(1.06);
      filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.55)) brightness(1.08);
    }
    .track-toggle.tri.open {
      filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.6)) brightness(1.16);
    }
    /* 黑胶/碟片：整支唱臂覆盖在唱片上方，针头搭在纹路上；按钮本身不拦截点击，只有唱臂可点 */
    .track-toggle.arm {
      left: 0;
      top: 0;
      width: 100%;
      height: 100%;
      border-radius: 0;
      background: transparent;
      display: block;
      pointer-events: none;
      -webkit-backdrop-filter: none;
      backdrop-filter: none;
      /* 唱臂层覆盖整张卡片（坐标即卡片坐标）；展开旋转轴由脚本按实际支点写入 */
      transform-origin: var(--arm-px, 8%) var(--arm-py, 8%);
      transition: transform 0.4s cubic-bezier(0.34, 1.2, 0.64, 1);
      filter: drop-shadow(0 3px 5px rgba(0, 0, 0, 0.45));
    }
    .track-toggle.arm svg,
    .track-toggle.arm .tonearm {
      width: 100%;
      height: 100%;
      display: block;
      overflow: visible;
    }
    .track-toggle.arm svg g,
    .track-toggle.arm svg circle,
    .track-toggle.arm svg rect,
    .track-toggle.arm svg path {
      pointer-events: visiblePainted;
    }
    .track-toggle.arm:hover {
      background: transparent;
      filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.5)) brightness(1.12);
    }
    .track-toggle.arm.open {
      transform: rotate(-42deg);
    }
    .size-1x2 .track-toggle.tri,
    .size-2x1 .track-toggle.tri,
    .size-1xfull .track-toggle.tri {
      width: 22px;
      height: 22px;
    }
    .size-1x2 .track-toggle.tri svg,
    .size-2x1 .track-toggle.tri svg,
    .size-1xfull .track-toggle.tri svg {
      width: 15px;
      height: 15px;
    }
    /* 1×full：唱针/三角入口提升到卡片层级并对齐左侧唱片舞台左上角，
       层级高于控件感应区；黑胶唱臂整块可点，避免小尺寸下热区过小点不到 */
    .size-1xfull .track-toggle {
      left: 10px;
      top: 10px;
      z-index: 9;
    }
    .size-1xfull .track-toggle.arm {
      bottom: 10px;
      width: auto;
      height: auto;
      aspect-ratio: 1 / 1;
      pointer-events: auto;
    }
    .timer-chip {
      flex: none;
      height: 22px;
      padding: 0 8px 0 6px;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      border-radius: 11px;
      background: rgba(12, 14, 22, 0.55);
      color: #fff;
      font-size: 11px;
      font-weight: 600;
      line-height: 1;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      pointer-events: none;
      -webkit-backdrop-filter: blur(6px);
      backdrop-filter: blur(6px);
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
    }
    .timer-chip svg {
      width: 13px;
      height: 13px;
      flex-shrink: 0;
    }
    /* 卡片内定时停止弹层（top-layer，避免被卡片圆角裁切） */
    .timer-popover {
      position: fixed;
      inset: auto;
      margin: 0;
      z-index: 9999;
      width: 248px;
      max-width: calc(100vw - 16px);
      max-height: calc(100vh - 16px);
      overflow-y: auto;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      border-radius: 12px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(15, 20, 32, 0.97);
      color: #fff;
      font-family: inherit;
      font-size: 12px;
      box-shadow: 0 12px 34px rgba(0, 0, 0, 0.5);
      -webkit-backdrop-filter: blur(16px);
      backdrop-filter: blur(16px);
      color-scheme: dark;
    }
    .timer-popover:not(:popover-open) {
      display: none;
    }
    .timer-popover .timer-menu-title {
      font-size: 13px;
      font-weight: 600;
    }
    .timer-popover .timer-status {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12px;
      font-weight: 600;
      color: #93c5fd;
      background: rgba(147, 197, 253, 0.14);
      border-radius: 6px;
      padding: 6px 8px;
    }
    .timer-popover .timer-cancel {
      border: none;
      background: transparent;
      color: inherit;
      font-size: 11px;
      padding: 2px 4px;
      cursor: pointer;
      text-decoration: underline;
      white-space: nowrap;
    }
    .timer-popover .timer-group-label {
      font-size: 11px;
      color: rgba(255, 255, 255, 0.56);
      margin-top: 2px;
    }
    .timer-popover .timer-options {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .timer-popover .timer-option {
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: transparent;
      color: #fff;
      font-size: 12px;
      padding: 5px 9px;
      border-radius: 14px;
      cursor: pointer;
      white-space: nowrap;
      font-family: inherit;
    }
    .timer-popover .timer-option:hover {
      background: rgba(255, 255, 255, 0.12);
    }
    .timer-popover .timer-option.active {
      border-color: #93c5fd;
      color: #93c5fd;
      background: rgba(147, 197, 253, 0.14);
      font-weight: 600;
    }
    .timer-popover .timer-custom {
      display: flex;
      gap: 6px;
      align-items: center;
    }
    .timer-popover .timer-custom input {
      flex: 1;
      min-width: 0;
      height: 28px;
      border: 1px solid rgba(255, 255, 255, 0.18);
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.07);
      color: #fff;
      font-size: 12px;
      padding: 0 8px;
      outline: none;
      font-family: inherit;
    }
    .timer-popover .timer-custom input::placeholder {
      color: rgba(255, 255, 255, 0.42);
    }
    .timer-popover .timer-custom input:focus {
      border-color: #60a5fa;
    }
    .timer-popover .timer-custom button {
      border: none;
      height: 28px;
      padding: 0 12px;
      border-radius: 6px;
      background: #3b82f6;
      color: #fff;
      font-size: 12px;
      cursor: pointer;
      flex-shrink: 0;
      font-family: inherit;
    }
    .timer-popover .timer-custom button:hover {
      background: #2563eb;
    }
    .timer-popover .timer-error {
      font-size: 11px;
      color: #fca5a5;
    }
    .timer-popover .timer-hint {
      font-size: 10px;
      color: rgba(255, 255, 255, 0.5);
      line-height: 1.5;
    }
    /* 顶行操作区：媒体库入口、MI 投放、切换媒体库、红心、定时 chip，常显且不参与控件显隐 */
    .head-actions {
      position: absolute;
      top: 8px;
      right: 8px;
      z-index: 5;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .head-btn {
      width: 32px;
      height: 32px;
      flex: none;
      padding: 0;
      border: none;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.10);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
      color: #fff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
      transition: background 0.15s ease, color 0.15s ease, transform 0.15s ease;
    }
    /* 切库确认条：播放/投放中点切库时弹出，确认后才停播切换 */
    .switch-confirm {
      position: absolute;
      top: 48px;
      right: 8px;
      left: 8px;
      z-index: 8;
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 8px;
      border-radius: 10px;
      background: rgba(0, 0, 0, 0.72);
      backdrop-filter: blur(8px);
      color: #fff;
      font-size: 12px;
      line-height: 1.3;
    }
    .switch-confirm-text {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .switch-confirm-btn {
      flex: none;
      height: 24px;
      padding: 0 9px;
      border: none;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.18);
      color: #fff;
      font-size: 12px;
      cursor: pointer;
    }
    .switch-confirm-btn.primary {
      background: #3b82f6;
    }
    .head-btn svg {
      width: 17px;
      height: 17px;
      display: block;
    }
    .head-btn img.switch-icon {
      width: 18px;
      height: 18px;
      display: block;
      object-fit: contain;
      pointer-events: none;
    }
    .head-btn img.mi-icon {
      width: 18px;
      height: 18px;
      display: block;
      object-fit: contain;
      border-radius: 50%;
      pointer-events: none;
      opacity: 0.86;
      transition: opacity 0.15s ease, transform 0.15s ease;
    }
    .head-btn:hover {
      background: rgba(255, 255, 255, 0.2);
    }
    .head-btn:active {
      transform: scale(0.94);
    }
    .head-btn.fav.active {
      color: #ff4d6d;
      background: rgba(255, 255, 255, 0.16);
    }
    .head-btn.mi.active {
      background: transparent;
      box-shadow: none;
    }
    .head-btn.mi.active img.mi-icon {
      opacity: 1;
      transform: scale(1.04);
    }
    .head-btn:disabled {
      opacity: 0.55;
      cursor: default;
    }
    .head-btn.pending {
      animation: zm-fav-pulse 0.6s ease infinite;
    }
    /* 打开极音乐：直接用 logo 自身形状作为按钮，不再加圆形底圈 */
    .open-main {
      flex: none;
      width: 32px;
      height: 32px;
      padding: 0;
      border: none;
      border-radius: 0;
      background: transparent;
      cursor: pointer;
      opacity: 0.95;
      -webkit-tap-highlight-color: transparent;
      filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.4));
      transition: opacity 0.15s ease, transform 0.15s ease, filter 0.15s ease;
    }
    .open-main img {
      width: 100%;
      height: 100%;
      padding: 2px;
      object-fit: contain;
      display: block;
      pointer-events: none;
    }
    /* ABS 图标带白色外圈且图案满版，视觉上比 Navidrome 更大，等比收缩到一致 */
    .open-main.brand-audiobookshelf img {
      transform: scale(0.84);
    }
    .open-main:hover {
      opacity: 1;
      transform: scale(1.06);
      filter: drop-shadow(0 3px 8px rgba(0, 0, 0, 0.5));
    }
    /* 2×2 顶行：图标随卡片缩小到 22px、间距 4px，定时 chip 缩为圆形图标以免挤出卡片 */
    .size-2x2 .head-actions {
      top: 5px;
      right: 5px;
      gap: 4px;
    }
    .size-2x2 .head-btn {
      width: 22px;
      height: 22px;
    }
    .size-2x2 .head-btn svg {
      width: 12px;
      height: 12px;
    }
    .size-2x2 .head-btn img.switch-icon {
      width: 12px;
      height: 12px;
    }
    .size-2x2 .head-btn img.mi-icon {
      width: 12px;
      height: 12px;
    }
    .size-2x2 .open-main {
      width: 22px;
      height: 22px;
    }
    .size-2x2 .timer-chip {
      height: 20px;
      width: 20px;
      padding: 0;
      justify-content: center;
    }
    .size-2x2 .timer-chip span {
      display: none;
    }
    .size-2x2 .timer-chip svg {
      width: 11px;
      height: 11px;
    }
    .size-2x2 .standard-body .art-stage {
      transform: translateX(-3px);
    }
    .controls-layer {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 3;
      padding: 8px 10px 6px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      /* 透明控件层：不再使用深色底与毛玻璃 */
      background: transparent;
      opacity: 0;
      transform: translateY(6px);
      pointer-events: none;
      container-type: inline-size;
      transition: opacity 0.2s ease, transform 0.22s cubic-bezier(0.22, 0.61, 0.36, 1);
    }
    /* 桌面：悬停 / 弹层 / 焦点时展示控件；触屏：点按唤出并在闲置后收起；始终显示：常显 */
    .card:not(.touch-ui):not(.controls-always):hover .controls-layer,
    .card:not(.touch-ui):not(.controls-always).controls-revealed .controls-layer,
    .card:not(.touch-ui):not(.controls-always).timer-open .controls-layer,
    .card:not(.touch-ui):not(.controls-always).tracklist-open .controls-layer,
    .card.touch-ui.controls-revealed .controls-layer,
    .card.controls-always .controls-layer,
    .controls-layer:focus-within {
      opacity: 1;
      transform: none;
      pointer-events: auto;
    }
    /* 让位：控件显示时封面 / CD / 歌名 / 歌词所在内容区高度收缩，整体缩小并上移，不超出画面 */
    .card:not(.touch-ui):not(.controls-always):hover .body,
    .card:not(.touch-ui):not(.controls-always).controls-revealed .body,
    .card:not(.touch-ui):not(.controls-always).timer-open .body,
    .card:not(.touch-ui):not(.controls-always).tracklist-open .body,
    .card.touch-ui.controls-revealed .body,
    .card.controls-always .body {
      padding-bottom: var(--zm-ctrl-reserve, 70px);
    }
    .card.size-2x2 { --zm-ctrl-reserve: 66px; }
    .card.size-2x4 { --zm-ctrl-reserve: 68px; }
    .card.size-4x4 { --zm-ctrl-reserve: 74px; }
    /* 2×2 触屏友好：保留上一首 / 播放 / 下一首 / 定时 + 随便听听（播放模式仍只在更大尺寸展示）；
       按钮随卡片宽度自适应，五键也能完整排开不挤压 */
    .size-2x2 .controls-layer {
      padding: 6px 4px 4px;
      container-type: inline-size;
    }
    .size-2x2 .controls-layer .controls {
      gap: 2px;
      padding: 0 2px;
      flex-wrap: nowrap;
      justify-content: space-between;
    }
    .size-2x2 .controls-layer .ctrl {
      width: clamp(24px, 15.5cqw, 31px);
      height: clamp(24px, 15.5cqw, 31px);
    }
    .size-2x2 .controls-layer .ctrl.primary {
      width: clamp(29px, 18.5cqw, 36px);
      height: clamp(29px, 18.5cqw, 36px);
    }
    .size-2x2 .controls-layer .ctrl svg {
      width: clamp(13px, 7.5cqw, 16px);
      height: clamp(13px, 7.5cqw, 16px);
    }
    .size-2x2 .controls-layer .ctrl.lucky {
      display: inline-flex;
    }
    .size-2x2 .controls-layer .ctrl.mode {
      display: none;
    }
    /* 2×4：控件条横跨卡片底部居中，宽度富余时自动拉开按钮间距 */
    .size-2x4 .controls-layer {
      left: 0;
      right: 0;
      bottom: 0;
      padding: 6px 8px;
      border-radius: 0 0 var(--sp-widget-radius, 16px) var(--sp-widget-radius, 16px);
    }
    .size-2x4 .controls-layer .controls {
      gap: clamp(8px, 5cqw, 22px);
    }
    .size-2x4 .controls-layer .ctrl {
      flex: 0 0 auto;
      width: 32px;
      height: 32px;
    }
    .size-2x4 .controls-layer .ctrl.primary {
      width: 36px;
      height: 36px;
    }
    .size-2x4 .controls-layer .ctrl svg {
      width: 17px;
      height: 17px;
    }
    .controls {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: clamp(12px, 4.5cqw, 26px);
    }
    /* 有声书取消随便听听 / 播放模式后，以等宽占位补齐 7 键，
       保证三槽位在 1×full 及各尺寸下控件条位置、间距、尺寸完全一致 */
    .controls.abs .ctrl { flex: 0 0 auto; }
    .controls.abs .ctrl.placeholder {
      visibility: hidden;
      pointer-events: none;
      background: transparent;
    }
    .controls.mini.abs { gap: 6px; }
    .ctrl {
      position: relative;
      width: 34px;
      height: 34px;
      padding: 0;
      border: none;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.10);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
      color: #fff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 0.15s ease, transform 0.15s ease;
    }
    .ctrl:hover {
      background: rgba(255, 255, 255, 0.24);
      transform: translateY(-1px);
    }
    .ctrl.primary {
      width: 40px;
      height: 40px;
      background: #3b82f6;
    }
    .ctrl.primary:hover {
      background: #2563eb;
    }
    .ctrl svg {
      width: 18px;
      height: 18px;
    }
    .ctrl.mode svg {
      width: 17px;
      height: 17px;
    }
    .ctrl.timer.active,
    .ctrl.speaker.active {
      background: rgba(59, 130, 246, 0.42);
      color: #dbeafe;
    }
    .ctrl.speaker svg {
      width: 16px;
      height: 16px;
    }
    .ctrl.lucky svg {
      width: 19px;
      height: 19px;
    }
    .mode-badge {
      position: absolute;
      right: 2px;
      bottom: 1px;
      font-size: 8px;
      line-height: 1;
      font-weight: 700;
      color: #fff;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8);
    }
    .controls.compact {
      gap: 3px;
      flex-wrap: wrap;
    }
    .controls.compact .ctrl {
      width: 22px;
      height: 22px;
      background: rgba(255, 255, 255, 0.14);
    }
    .controls.compact .ctrl svg {
      width: 12px;
      height: 12px;
    }
    .controls.compact .ctrl.primary {
      width: 26px;
      height: 26px;
    }
    .controls.compact .mode-badge {
      font-size: 7px;
      right: 0;
      bottom: 0;
    }
    .progress-row {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 10px;
      color: rgba(255, 255, 255, 0.75);
    }
    .progress-row span {
      flex-shrink: 0;
      font-variant-numeric: tabular-nums;
    }
    .progress {
      flex: 1;
      min-width: 0;
      height: 4px;
      accent-color: #60a5fa;
      cursor: pointer;
    }
    .lyrics {
      position: relative;
      flex: 1;
      min-height: 0;
      min-width: 0;
      overflow: hidden;
      scroll-behavior: smooth;
      transition: opacity 0.18s ease;
      -webkit-mask-image: linear-gradient(to bottom, transparent, #000 18%, #000 82%, transparent);
      mask-image: linear-gradient(to bottom, transparent, #000 18%, #000 82%, transparent);
    }
    /* 固定两行高度歌词窗口 + 毛玻璃背景：当前行居中滚动（可拖动浏览，松手回中） */
    .lyrics.preview {
      flex: none;
      overflow: hidden;
      scrollbar-width: none;
      border-radius: 10px;
      padding: 6px 10px;
      background: rgba(255, 255, 255, 0.08);
      -webkit-backdrop-filter: blur(10px) saturate(1.15);
      backdrop-filter: blur(10px) saturate(1.15);
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
      -webkit-mask-image: none;
      mask-image: none;
      touch-action: none;
      cursor: grab;
    }
    .lyrics.preview::-webkit-scrollbar {
      display: none;
    }
    /* 两行窗口：当前行贴顶、下一行紧随其后，窗口内始终完整显示 2 行；底部留白保证末行也能滚到顶部 */
    .lyrics.preview[data-window='2'] {
      height: calc(2 * 1.42em + 12px);
    }
    .lyrics.preview[data-window='2'] .lyrics-inner {
      gap: 0;
      padding: 0 0 1.42em;
    }
    /* 连续歌词带：所有歌词排成一行，当前句点亮，随播放进度连续向左滚动 */
    .ticker-track {
      position: relative;
      display: flex;
      align-items: baseline;
      width: max-content;
      white-space: nowrap;
      font-size: inherit;
      line-height: 1.18;
      font-weight: 700;
      text-shadow: var(--zm-ticker-shadow, 0 1px 3px rgba(0, 0, 0, 0.55));
      will-change: transform;
      transform: translate3d(0, 0, 0);
    }
    .ticker-line {
      position: relative;
      flex: none;
      white-space: nowrap;
      color: var(--zm-ticker-idle, rgba(255, 255, 255, 0.32));
      transition: color 0.22s ease, text-shadow 0.22s ease;
    }
    .ticker-line.active {
      color: var(--zm-ticker-active, rgba(255, 255, 255, 0.72));
      text-shadow: var(--zm-ticker-shadow, 0 1px 4px rgba(0, 0, 0, 0.6));
    }
    .ticker-gap {
      flex: none;
      width: 2em;
      height: 1px;
    }
    /* 2×4：字号恒定不随句子变化；超长句自动换行并逐字点亮 */
    .size-2x4 .lyrics {
      margin-top: auto;
      font-size: clamp(16px, 12cqh, 23px);
    }
    .size-2x4 .lyrics.preview.chapters {
      font-size: clamp(15px, 10.5cqh, 22px);
    }
    .size-2x4 .lyric-line {
      white-space: normal;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    /* 4×4：按歌词区宽度限定基准字号（16 个汉字可在同一行显示），并配合 _fitLyrics 兜底不换行 */
    .size-4x4 .lyrics {
      font-size: clamp(16px, calc(100cqw / 17), 31px);
    }
    .size-4x4 .lyric-line {
      text-align: center;
    }
    /* 1×full：歌词从右侧列左缘开始，与控件左缘完全对齐，左右两端淡入淡出 */
    .size-1xfull .lyrics {
      font-size: clamp(16px, 34cqh, 48px);
      line-height: 1.2;
    }
    .size-1xfull .full-side .lyrics.ticker {
      position: absolute;
      left: 25%;
      right: 28px;
      bottom: 0;
      top: auto;
      height: 1.3em;
      margin: 0;
      font-size: clamp(16px, 34cqh, 48px);
      line-height: 1.2;
      -webkit-mask-image: linear-gradient(90deg, transparent 0%, #000 6%, #000 92%, transparent 100%);
      mask-image: linear-gradient(90deg, transparent 0%, #000 6%, #000 92%, transparent 100%);
    }
    .size-1xfull .ticker-track {
      line-height: 1.2;
      font-weight: 700;
    }
    /* 切换句子时整句淡入淡出，配合两端遮罩实现歌词淡入淡出效果 */
    .size-1xfull .ticker-line {
      opacity: var(--zm-ticker-dim, 0.5);
      transition: color 0.35s ease, text-shadow 0.35s ease, opacity 0.45s ease;
    }
    .size-1xfull .ticker-line.active {
      opacity: 1;
    }
    .size-1xfull .full-side .lyrics.empty {
      position: absolute;
      left: 25%;
      bottom: 0;
      align-self: auto;
      min-height: 1.3em;
    }
    .lyrics.empty {
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      color: var(--zm-lyric-empty, rgba(255, 255, 255, 0.55));
      -webkit-mask-image: none;
      mask-image: none;
    }
    .lyrics-inner {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 38% 0;
    }
    .lyric-line {
      position: relative;
      font-size: inherit;
      line-height: 1.42;
      color: var(--zm-lyric-idle, rgba(255, 255, 255, 0.5));
      text-align: left;
      white-space: pre-wrap;
      text-shadow: var(--zm-lyric-shadow, 0 1px 2px rgba(0, 0, 0, 0.4));
      transition: color 0.2s ease, transform 0.2s ease;
      transform-origin: left center;
    }
    .lyric-line.past {
      color: var(--zm-lyric-past, rgba(255, 255, 255, 0.34));
    }
    .lyric-line.active {
      color: rgba(255, 255, 255, 0.82);
      font-weight: 600;
      transform: scale(1.04);
    }
    .lyrics.preview .lyric-line.active {
      transform: none;
    }
    /* 渐变着色：整行铺满渐变，由 .lyric-char[data-state='lit'] 按真实进度逐字透出；
       换行后仍按字符顺序先后填色，不会两行同时着色 */
    .lyric-line.active,
    .ticker-line.active {
      background-image: var(--zm-lyric-grad, linear-gradient(90deg, #67e8f9 0%, #818cf8 46%, #e879f9 100%));
      background-repeat: no-repeat;
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
      -webkit-text-fill-color: transparent;
    }
    /* 有声书：章节清单复用歌词窗口行数，当前章节加粗点亮，其余正常显示 */
    .lyrics.preview.chapters {
      scroll-behavior: auto;
      -webkit-mask-image: linear-gradient(to bottom, transparent, #000 14%, #000 86%, transparent);
      mask-image: linear-gradient(to bottom, transparent, #000 14%, #000 86%, transparent);
    }
    .lyrics.preview.chapters .lyric-line {
      cursor: pointer;
      pointer-events: auto;
      opacity: 0.72;
      transition: opacity 0.2s ease, color 0.2s ease;
    }
    .lyrics.preview.chapters .lyric-line:hover { opacity: 0.92; }
    .lyrics.preview.chapters .lyric-line.past { opacity: 0.55; }
    .lyrics.preview.chapters .lyric-line.active {
      background: none;
      -webkit-background-clip: border-box;
      background-clip: border-box;
      color: #fff;
      -webkit-text-fill-color: #fff;
      font-weight: 700;
      opacity: 1;
      text-shadow: 0 0 14px rgba(147, 197, 253, 0.55);
    }
    /* 两行章节窗口：与歌词窗口完全一致，当前节贴顶、下一节紧随其后 */
    .lyrics.preview.chapters[data-window='2'] {
      height: calc(2 * 1.42em + 12px);
      padding-top: 6px;
      padding-bottom: 6px;
      -webkit-mask-image: none;
      mask-image: none;
    }
    .lyrics.preview.chapters[data-window='2'] .lyrics-inner {
      padding: 0 0 1.42em;
    }
    /* 1×full：章节带与普通歌词带同锚定右侧列左缘，与控件左缘完全对齐 */
    .size-1xfull .full-side .lyrics.chapter-ticker {
      position: absolute;
      left: 25%;
      right: 28px;
      bottom: 0;
      top: auto;
      height: 1.3em;
      margin: 0;
      font-size: clamp(16px, 34cqh, 48px);
      line-height: 1.2;
      -webkit-mask-image: linear-gradient(90deg, transparent 0%, #000 6%, #000 94%, transparent 100%);
      mask-image: linear-gradient(90deg, transparent 0%, #000 6%, #000 94%, transparent 100%);
    }
    /* 1×full：章节单行带，轨道按当前节精确平移，使当前节位于整条显示区中点 */
    .chapter-ticker .chapters-ticker {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: flex-start;
      gap: 22px;
      height: 100%;
      width: max-content;
      min-width: 100%;
      white-space: nowrap;
      will-change: transform;
      -webkit-mask-image: none;
      mask-image: none;
    }
    .chapter-line {
      border: none;
      background: none;
      color: inherit;
      font: inherit;
      padding: 0;
      cursor: pointer;
      opacity: 0.5;
      white-space: nowrap;
      transition: opacity 0.25s ease, text-shadow 0.25s ease;
    }
    .chapter-line.active {
      opacity: 1;
      font-weight: 700;
      text-shadow: 0 0 14px rgba(147, 197, 253, 0.55);
    }
    .lyric-char {
      color: var(--zm-lyric-char, rgba(255, 255, 255, 0.72));
      -webkit-text-fill-color: var(--zm-lyric-char, rgba(255, 255, 255, 0.72));
      text-shadow: var(--zm-lyric-shadow, 0 1px 2px rgba(0, 0, 0, 0.4));
      transition: color 0.08s linear, -webkit-text-fill-color 0.08s linear;
    }
    .lyric-char[data-state='lit'] {
      color: transparent;
      -webkit-text-fill-color: transparent;
      text-shadow: none;
    }
    .size-1xfull .track-panel {
      z-index: 10;
    }
    .size-2x1 .track-panel {
      z-index: 8;
    }
    /* 2×1 竖版：唱针恢复后，曲目清单按 76px 高度紧凑展示 */
    .size-2x1 .track-panel {
      padding: 5px 6px;
      gap: 3px;
      min-width: min(96px, 88%);
      max-width: min(78%, 240px);
    }
    .size-2x1 .track-panel-head {
      gap: 4px;
    }
    .size-2x1 .track-panel-title {
      font-size: 10px;
    }
    .size-2x1 .track-close {
      width: 16px;
      height: 16px;
      font-size: 11px;
    }
    .size-2x1 .track-item {
      padding: 2px 4px;
      font-size: 10px;
      gap: 3px;
    }
    .size-2x1 .track-item-index {
      width: 12px;
      font-size: 9px;
    }
    .size-2x1 .track-item-name {
      max-width: 180px;
    }
    .track-panel {
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      z-index: 6;
      /* 宽度随曲目标题长度自适应收缩，不再强制占满大半张卡片 */
      width: fit-content;
      min-width: min(112px, 88%);
      max-width: min(88%, 300px);
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 10px;
      background: rgba(9, 11, 18, 0.94);
      -webkit-backdrop-filter: blur(14px);
      backdrop-filter: blur(14px);
      border-radius: 0 12px 12px 0;
      box-shadow: 8px 0 24px rgba(0, 0, 0, 0.4);
      animation: zm-slide-in 0.2s ease;
    }
    @keyframes zm-slide-in {
      from {
        transform: translateX(-8px);
        opacity: 0.4;
      }
      to {
        transform: none;
        opacity: 1;
      }
    }
    .track-panel-head {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .track-panel-title {
      flex: 1;
      font-size: 12px;
      font-weight: 600;
      color: #fff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .track-close {
      border: none;
      background: rgba(255, 255, 255, 0.12);
      color: #fff;
      width: 22px;
      height: 22px;
      border-radius: 50%;
      cursor: pointer;
      font-size: 13px;
      line-height: 1;
      padding: 0;
      flex-shrink: 0;
    }
    .track-items {
      flex: 1;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding-right: 2px;
      scrollbar-width: thin;
    }
    .track-item {
      display: flex;
      align-items: center;
      gap: 6px;
      border: none;
      background: transparent;
      color: rgba(255, 255, 255, 0.78);
      padding: 5px 6px;
      border-radius: 6px;
      cursor: pointer;
      text-align: left;
      font-size: 12px;
      line-height: 1.3;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .track-item:hover {
      background: rgba(255, 255, 255, 0.1);
      color: #fff;
    }
    .track-item.current {
      color: #93c5fd;
      font-weight: 600;
    }
    .track-item-index {
      width: 16px;
      text-align: center;
      font-size: 10px;
      color: rgba(255, 255, 255, 0.45);
      flex-shrink: 0;
    }
    .track-item.current .track-item-index {
      color: #93c5fd;
    }
    .track-item-name {
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 220px;
    }
    .track-panel-foot {
      flex-shrink: 0;
      border-top: 1px solid rgba(255, 255, 255, 0.12);
      padding-top: 4px;
    }
    .track-pager {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 3px;
    }
    .tp-btn {
      border: none;
      background: rgba(255, 255, 255, 0.1);
      color: #e5e7eb;
      width: 20px;
      height: 20px;
      border-radius: 5px;
      cursor: pointer;
      font-size: 13px;
      line-height: 1;
      padding: 0;
      flex-shrink: 0;
    }
    .tp-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.22);
      color: #fff;
    }
    .tp-btn:disabled {
      opacity: 0.32;
      cursor: default;
    }
    .tp-info {
      flex: 1;
      text-align: center;
      font-size: 10px;
      color: rgba(255, 255, 255, 0.72);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-variant-numeric: tabular-nums;
    }
    /* 76px 矮卡片：分页与标题合并到顶栏，留出两行歌曲空间 */
    .track-panel.compact-pager {
      gap: 2px;
      padding: 4px 6px;
      min-width: min(150px, 92%);
      max-width: min(92%, 260px);
    }
    .track-panel.compact-pager .track-panel-head {
      gap: 3px;
    }
    .track-panel.compact-pager .track-panel-title {
      display: none;
    }
    .track-panel.compact-pager .track-pager {
      flex: 1;
    }
    .track-panel.compact-pager .tp-btn {
      width: 17px;
      height: 18px;
      font-size: 12px;
    }
    .track-panel.compact-pager .tp-info {
      font-size: 9px;
    }
    .track-panel.compact-pager .track-close {
      width: 16px;
      height: 16px;
      font-size: 11px;
    }
    .track-panel.compact-pager .track-items {
      gap: 1px;
    }
    .track-panel.compact-pager .track-item {
      padding: 1px 4px;
      font-size: 10px;
      line-height: 1.25;
      gap: 4px;
    }
    .track-panel.compact-pager .track-item-index {
      width: 12px;
      font-size: 9px;
    }
    .size-2x2 .track-panel:not(.compact-pager) .track-item,
    .size-2x4 .track-panel:not(.compact-pager) .track-item {
      padding: 2px 6px;
      font-size: 11px;
      line-height: 1.2;
    }
    .size-2x1 .track-panel-foot {
      padding-top: 3px;
    }
    .size-2x1 .tp-btn {
      width: 18px;
      height: 18px;
      font-size: 11px;
    }
    .hint {
      position: relative;
      z-index: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      text-align: center;
      width: 100%;
      height: 100%;
      padding: 10px;
      font-size: 12px;
      color: rgba(255, 255, 255, 0.85);
    }
    .hint-icon {
      color: #93c5fd;
      opacity: 0.9;
    }
    .hint-icon svg {
      width: 34px;
      height: 34px;
      fill: currentColor;
    }
    .setup-btn {
      border: none;
      background: #3b82f6;
      color: #fff;
      border-radius: 6px;
      padding: 6px 14px;
      font-size: 12px;
      cursor: pointer;
    }
    .size-1x1 .art-zone {
      width: 78%;
      height: 78%;
    }

    /* ===== 新版样式覆盖：仅支持 2×2 / 2×4 / 4×4，压窄歌名歌手并固定歌词窗口 ===== */
    .meta {
      gap: 1px;
      transition: none;
    }
    .standard-body .meta {
      gap: 6px;
    }
    .standard-body .meta .title {
      font-size: clamp(13px, 5.6cqh, 16px);
    }
    .standard-body .meta .artist {
      font-size: clamp(10px, 4cqh, 12px);
    }
    .row-body .side {
      padding: 12px 14px 8px 0;
    }
    .size-2x4 .side {
      justify-content: space-between;
      gap: 4px;
      margin-right: -10px;
      /* 顶部留出顶行按钮高度，压缩让位时仍尽量不压住歌名 */
      padding: clamp(26px, 15cqh, 32px) 0 2px;
    }
    .size-2x4 .meta {
      gap: 1px;
      padding-right: 0;
    }
    .size-2x4 .meta .title {
      font-size: clamp(13px, 11.4cqh, 24px);
      line-height: 1.26;
      font-weight: 600;
    }
    .size-2x4 .meta .artist {
      font-size: clamp(11px, 7.4cqh, 16px);
      line-height: 1.3;
    }
    .size-2x4 .title-avoid {
      display: none;
    }
    .size-4x4 .four-body {
      gap: 8px;
    }
    .size-4x4 .four-top {
      height: 40%;
    }
    .size-4x4 .four-side {
      justify-content: center;
      gap: 2px;
      padding: 26px 2px 0;
    }
    .size-4x4 .four-side .meta {
      align-items: center;
      gap: 1px;
      width: 100%;
      padding: 0 2px;
      text-align: center;
    }
    .size-4x4 .four-side .title,
    .size-4x4 .four-side .title.big {
      width: 100%;
      font-size: clamp(18px, 4.4cqh, 24px);
      line-height: 1.24;
      font-weight: 600;
      text-align: center;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      display: block;
      max-height: none;
    }
    .size-4x4 .four-side .artist,
    .size-4x4 .four-side .album {
      width: 100%;
      font-size: clamp(12px, 3.2cqh, 15px);
      line-height: 1.3;
      color: rgba(255, 255, 255, 0.74);
      text-align: center;
    }
    /* 2×4：歌词贴卡片底两行显示（控件展示时随内容区一起上移让位） */
    .size-2x4 .lyrics {
      margin-top: auto;
      font-size: clamp(11px, 9.2cqh, 19px);
    }
    .size-2x4 .lyrics.preview {
      margin-top: auto;
    }
    .size-2x4 .lyrics.preview.chapters {
      font-size: clamp(10px, 8.6cqh, 18px);
    }
    .size-4x4 .lyrics {
      font-size: clamp(15px, calc(100cqw / 19), 26px);
    }
    .card.plain {
      display: flex;
      align-items: center;
      justify-content: center;
    }
    /* ===== 4×4：居中放大的 CD 唱片播放器（歌名 / 歌手叠在唱片画面内）+ 两行歌词 ===== */
    .size-4x4 .four-body {
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: clamp(6px, 2.2cqh, 12px);
      padding: 30px 4px 6px;
    }
    .cd-player {
      position: relative;
      flex: 1;
      min-height: 0;
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      container-type: size;
    }
    .cd-stage {
      position: relative;
      width: 100cqmin;
      height: 100cqmin;
      flex: none;
    }
    .cd-disc {
      box-shadow: 0 12px 34px rgba(0, 0, 0, 0.5), inset 0 0 0 1px rgba(255, 255, 255, 0.08);
    }
    .cd-cover {
      position: relative;
      z-index: 1;
      width: 62%;
      height: 62%;
      border-radius: 50%;
      object-fit: cover;
      border: 2px solid rgba(0, 0, 0, 0.45);
      box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.32);
    }
    .cd-disc .cover-placeholder.fallback {
      display: none;
      position: absolute;
      inset: 0;
      border-radius: 50%;
      background: transparent;
    }
    .cd-disc .cover-placeholder.fallback.show {
      display: flex;
    }
    .cd-disc .cover-placeholder.fallback img.placeholder-logo {
      width: 62%;
      height: 62%;
      border-radius: 50%;
      object-fit: contain;
      padding: 6%;
      background: rgba(15, 20, 34, 0.82);
    }
    .cd-disc .cover-placeholder.fallback img.placeholder-logo.lib-lib1 {
      object-fit: contain;
      transform: none;
    }
    /* 歌名 / 歌手直接叠在唱片正中心（封面圆内），无底色，字号较小，保证落在黑胶圈内 */
    .cd-meta {
      position: absolute;
      left: 50%;
      top: 50%;
      transform: translate(-50%, -50%);
      z-index: 5;
      width: 52%;
      padding: 0;
      border-radius: 0;
      background: none;
      -webkit-backdrop-filter: none;
      backdrop-filter: none;
      box-shadow: none;
      text-align: center;
      pointer-events: none;
    }
    .cd-meta .title {
      font-size: clamp(10px, 5.6cqh, 15px);
      font-weight: 650;
      line-height: 1.24;
      color: #fff;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      overflow-wrap: anywhere;
      text-shadow: 0 1px 5px rgba(0, 0, 0, 0.78), 0 0 12px rgba(0, 0, 0, 0.45);
    }
    .cd-meta .artist {
      margin-top: 1px;
      font-size: clamp(9px, 4.4cqh, 12px);
      line-height: 1.28;
      color: rgba(255, 255, 255, 0.86);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      text-shadow: 0 1px 4px rgba(0, 0, 0, 0.78);
    }
    .size-4x4 .four-body > .lyrics.preview {
      width: 100%;
      flex: none;
    }

    /* ===== 本轮覆盖：单行歌词 + 常显进度条 + 顶行图标满圆 + 2×2 CD 居中 ===== */
    /* 顶行图标：切换媒体库 / MI 投放大图占满圆形按钮，不留内边距；红心保持原样 */
    .head-btn.switch-lib,
    .head-btn.mi {
      background: transparent;
      box-shadow: none;
      padding: 0;
      overflow: hidden;
    }
    .head-btn.switch-lib img.switch-icon,
    .head-btn.mi img.mi-icon {
      width: 100%;
      height: 100%;
      border-radius: 50%;
      object-fit: contain;
      opacity: 1;
      transform: none;
    }
    .head-btn.switch-lib:hover,
    .head-btn.mi:hover {
      background: transparent;
      transform: scale(1.06);
    }
    .head-btn.mi.active {
      background: transparent;
      box-shadow: none;
    }
    .head-btn.mi.active img.mi-icon {
      transform: none;
    }
    /* 已投放小米音箱且正在播放：红色投放图标持续旋转 */
    .head-btn.mi.active.casting img.mi-icon {
      animation: zm-spin 2.6s linear infinite;
    }
    .open-main img {
      padding: 0;
    }
    .open-main.brand-audiobookshelf img {
      transform: none;
    }
    .size-2x2 .head-btn img.switch-icon,
    .size-2x2 .head-btn img.mi-icon {
      width: 100%;
      height: 100%;
    }
    /* 2×4 顶行：图标按卡片高度收小到 26px，与 2×2 / 4×4 形成三级尺度 */
    .size-2x4 .head-actions {
      top: 6px;
      right: 8px;
      gap: 6px;
    }
    .size-2x4 .head-btn,
    .size-2x4 .open-main {
      width: 26px;
      height: 26px;
    }
    .size-2x4 .head-btn svg {
      width: 14px;
      height: 14px;
    }
    .size-2x4 .timer-chip {
      height: 20px;
      padding: 0 7px 0 5px;
      gap: 3px;
      font-size: 10px;
    }
    .size-2x4 .timer-chip svg {
      width: 11px;
      height: 11px;
    }

    /* 常显歌曲 / 章节进度条（起始时间 + 进度 + 结束时间） */
    .card-progress,
    .progress-row.card-progress {
      flex: none;
      width: 100%;
      margin: 0;
      padding: 0 2px;
      gap: 6px;
      font-size: 10px;
      line-height: 1;
      color: rgba(255, 255, 255, 0.86);
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
    }
    .card-progress span {
      flex: none;
      min-width: 28px;
      font-variant-numeric: tabular-nums;
    }
    .card-progress span:last-child {
      text-align: right;
    }
    /* 进度条：无圆点、蓝色填充（参考限免版），填充比例由内联 --p 驱动；粗细按卡片尺寸分档 */
    .card-progress {
      --bar-h: 3px;
      --bar-hit: 16px;
    }
    .card.size-4x4 .card-progress {
      --bar-h: 4px;
      --bar-hit: 18px;
    }
    .card.size-2x2 .card-progress {
      --bar-h: 2.5px;
      --bar-hit: 14px;
    }
    .card-progress .progress {
      flex: 1;
      min-width: 0;
      height: var(--bar-hit);
      margin: 0;
      accent-color: #3b82f6;
      -webkit-appearance: none;
      appearance: none;
      background: transparent;
      cursor: pointer;
      touch-action: pan-y;
      --p: 0%;
    }
    .card-progress .progress::-webkit-slider-runnable-track {
      height: var(--bar-h);
      border-radius: 999px;
      background: linear-gradient(90deg, #60a5fa 0%, #3b82f6 var(--p), rgba(255, 255, 255, 0.26) var(--p), rgba(255, 255, 255, 0.26) 100%);
    }
    .card-progress .progress::-webkit-slider-thumb {
      -webkit-appearance: none;
      width: 12px;
      height: var(--bar-hit);
      margin-top: calc((var(--bar-h) - var(--bar-hit)) / 2);
      border: none;
      border-radius: 0;
      background: transparent;
      box-shadow: none;
      opacity: 0;
    }
    .card-progress .progress::-moz-range-track {
      height: var(--bar-h);
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.26);
    }
    .card-progress .progress::-moz-range-progress {
      height: var(--bar-h);
      border-radius: 999px;
      background: linear-gradient(90deg, #60a5fa, #3b82f6);
    }
    .card-progress .progress::-moz-range-thumb {
      width: 12px;
      height: var(--bar-hit);
      border: none;
      border-radius: 0;
      background: transparent;
      box-shadow: none;
      opacity: 0;
    }
    .size-2x2 .card-progress {
      font-size: 9px;
      gap: 4px;
      padding: 0;
    }
    .size-2x2 .card-progress span {
      min-width: 24px;
    }

    /* 歌词 / 章节窗口：单行高度，只显示当前播放的一句，不露出相邻歌词边缘 */
    .lyrics.preview {
      display: flex;
      align-items: center;
      touch-action: auto;
      cursor: default;
    }
    .lyrics.preview[data-window='1'] {
      height: calc(1.42em + 12px);
      padding: 6px 10px;
      overflow: hidden;
    }
    .lyrics.preview .lyrics-inner {
      display: flex;
      flex-direction: column;
      justify-content: center;
      width: 100%;
      padding: 0;
      gap: 0;
    }
    .lyrics.preview .lyric-line {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      transform: none;
    }
    .lyrics.preview.chapters[data-window='1'] {
      height: calc(1.42em + 12px);
      padding: 6px 10px;
      -webkit-mask-image: none;
      mask-image: none;
      scroll-behavior: auto;
    }

    /* 让位预留：仅等于控件条实际高度与卡片内边距的差，避免进度条与控件之间出现大空隙 */
    .card.size-2x2 { --zm-ctrl-reserve: 38px; }
    .card.size-2x4 { --zm-ctrl-reserve: 42px; }
    .card.size-4x4 { --zm-ctrl-reserve: 60px; }

    /* 2×2：CD 封面在顶行按钮与进度条之间居中放大；黑胶/纯碟片统一 CD 舞台 */
    .standard-body.circular {
      align-items: stretch;
      justify-content: flex-start;
      gap: 2px;
      padding-top: 20px;
    }
    .standard-body.circular .standard-cd {
      flex: 1;
      width: 100%;
      min-height: 0;
    }
    /* 2×2 纯黑胶：歌名信息显示在唱片下方一行（与 4×4 一致，按比例缩小） */
    .standard-body.circular > .lyric-meta {
      flex: none;
      width: 100%;
      padding: 0 4px;
      font-size: clamp(10px, 4cqh, 12px);
      line-height: 1.25;
    }
    .standard-body.square {
      gap: 4px;
    }
    .size-2x2 .cd-meta {
      width: 58%;
    }
    .size-2x2 .cd-meta .title {
      font-size: clamp(11px, 6.4cqh, 16px);
    }
    .size-2x2 .cd-meta .artist {
      font-size: clamp(9px, 4.6cqh, 12px);
    }
    /* 2×2 控件：五键自适应均分，保证「随便听听」完整显示且触屏友好 */
    .size-2x2 .controls-layer {
      padding: 6px 5px 4px;
    }
    .size-2x2 .controls-layer .controls {
      width: 100%;
      gap: clamp(2px, 2.4cqw, 10px);
      padding: 0;
      flex-wrap: nowrap;
      justify-content: space-between;
    }
    .size-2x2 .controls-layer .ctrl {
      flex: 1 1 0;
      width: auto;
      height: auto;
      min-width: 0;
      max-width: 32px;
      aspect-ratio: 1 / 1;
    }
    .size-2x2 .controls-layer .ctrl.primary {
      flex: 1.15 1 0;
      width: auto;
      height: auto;
      max-width: 36px;
    }
    .size-2x2 .controls-layer .ctrl svg {
      width: clamp(12px, 7.2cqw, 16px);
      height: clamp(12px, 7.2cqw, 16px);
      flex: none;
    }
    .size-2x2 .controls-layer .ctrl.lucky {
      display: inline-flex;
    }
    .size-2x2 .controls-layer .ctrl.mode {
      display: none;
    }

    /* 2×4：歌名歌手下移避开顶行按钮；歌词贴底，进度条紧随其下 */
    .size-2x4 .side {
      justify-content: flex-start;
      gap: 3px;
      padding: clamp(30px, 22cqh, 44px) 0 2px;
    }
    .side-bottom .lyrics.preview {
      margin-top: 0;
    }
    .side-bottom {
      margin-top: auto;
      display: flex;
      flex-direction: column;
      gap: 4px;
      width: 100%;
      min-width: 0;
    }
    .size-2x4 .card-progress {
      margin-top: 0;
    }
    .size-2x4 .lyrics {
      font-size: clamp(10px, 8.6cqh, 16px);
    }
    .size-2x4 .lyrics.preview.chapters {
      font-size: clamp(10px, 8.2cqh, 15px);
    }

    /* 4×4：CD / 方形封面 + 单行歌曲信息 + 单行歌词 + 进度条 */
    .four-body > .card-progress,
    .four-body > .lyric-meta {
      flex: none;
      width: 100%;
    }
    .lyric-meta {
      text-align: center;
      font-size: clamp(12px, 3.4cqh, 15px);
      line-height: 1.3;
      color: rgba(255, 255, 255, 0.88);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      padding: 0 6px;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.6);
    }
    .cd-stage.square-stage {
      display: block;
    }
    .four-art {
      width: 100%;
      height: 100%;
    }
    .four-art .artwork.square {
      border-radius: 14px;
      overflow: hidden;
      box-shadow: 0 12px 30px rgba(0, 0, 0, 0.48);
    }
    .size-4x4 .four-body > .lyrics,
    .size-4x4 .four-body > .lyrics.preview {
      width: 100%;
      flex: none;
    }
    .size-4x4 .lyrics {
      font-size: clamp(15px, calc(100cqw / 18), 24px);
    }

    /* 方形封面清单入口（圆形轴承座）：实际位置与大小由 _syncTonearm 按红心白色心形写入内联样式 */
    .size-2x2 .track-toggle.tri { width: 10px; height: 10px; }
    .size-2x4 .track-toggle.tri { width: 12px; height: 12px; }
    .size-4x4 .track-toggle.tri { width: 14px; height: 14px; }
    /* 视觉尺寸与红心白色心形一致，另加透明外扩热区方便手指点按 */
    .track-toggle.tri::after {
      content: '';
      position: absolute;
      inset: -8px;
      border-radius: 50%;
    }
    /* 封面舞台仍保留为尺寸容器，供小尺寸兜底样式使用 */
    .art-stage,
    .four-art {
      container-type: size;
    }

    /* 极音乐图标改为圆形：原图标为圆角方形（有效内容占 180/240），放大 1.333 倍并裁成内切圆，
       铺满与 Navidrome / Audiobookshelf 相同的圆形尺寸，切换媒体库时图标大小不变 */
    .open-main.brand-zmusic img,
    .cover-placeholder img.placeholder-logo.lib-lib1,
    .artwork.vinyl .vinyl-fallback img.placeholder-logo.lib-lib1,
    .artwork.disc .disc-center.lib-lib1 .disc-logo,
    .cd-disc .cover-placeholder.fallback img.placeholder-logo.lib-lib1 {
      object-fit: contain;
      transform: scale(1.3333);
      clip-path: circle(37.5% at 50% 50%);
      border-radius: 0;
      padding: 0;
    }
    .open-main.brand-zmusic {
      overflow: visible;
    }

    /* 单曲循环的 1 位于循环图标正中；播放模式按钮线性图标更精致 */
    .ctrl .mode-badge {
      left: 50%;
      top: 50%;
      right: auto;
      bottom: auto;
      transform: translate(-50%, -52%);
      font-size: 8px;
      line-height: 1;
      font-weight: 800;
      color: currentColor;
      text-shadow: none;
    }
    .ctrl.mode svg {
      width: 18px;
      height: 18px;
    }
    .size-2x4 .controls-layer .ctrl.mode svg {
      width: 17px;
      height: 17px;
    }
    .size-2x2 .controls-layer .ctrl.mode svg {
      width: 15px;
      height: 15px;
    }
  `;
}
