import { SunPanelWidgetElement } from '@sun-panel/micro-app';
import { html, css, nothing } from 'lit';
import * as player from '../lib/player.js';
import { formatDuration, loadConfig, isAbsConfig } from '../lib/subsonic.js';
import { absGenericCover } from '../lib/audiobookshelf.js';
import {
  MUSIC_ICON,
  ICON_PLAY,
  ICON_PAUSE,
  ICON_PREV,
  ICON_NEXT,
  ICON_REPLAY,
  ICON_TIMER,
  ICON_RANDOM_LISTEN,
  modeButtonInner,
  MODE_LABEL_KEY,
} from '../lib/playback-ui.js';
import { APP_ICON } from '../lib/icon-data.js';
import { BRAND_ICONS, SLOT_BRAND } from '../lib/brand-icons.js';

const LYRICS_SIZES = new Set(['2x4', '4x4', '1xfull']);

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
  };

  constructor() {
    super();
    this.playback = player.getState();
    this.display = {
      showCover: true,
      showControls: true,
      autoOpen: false,
      coverStyle: 'square',
      showLyrics: true,
      showFavorite: true,
      cardTone: 'system',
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
            || cls.contains('open-main'));
        });
        if (interactive) player.activateWidget(this._widgetId);
      };
      this.addEventListener('click', this._activateHandler, true);
    }
    if (typeof document !== 'undefined' && !this._visibilityHandler) {
      this._visibilityHandler = () => {
        if (!document.hidden && this._view?.playing) this._ensureLyricAnimation();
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
      showControls: source.showControls ?? true,
      autoOpen: source.autoOpen ?? false,
      coverStyle: style,
      showLyrics: source.showLyrics ?? true,
      showFavorite: source.showFavorite ?? true,
      cardTone: ['system', 'glass', 'solid'].includes(source.cardTone) ? source.cardTone : 'system',
      cardRadius: ['system', 'small', 'medium', 'large'].includes(source.cardRadius) ? source.cardRadius : 'system',
      controlsMode: ['hover', 'always'].includes(source.controlsMode) ? source.controlsMode : 'hover',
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

  /**
   * 本卡片的展示视图：
   * - 当前正由本卡片驱动播放时，显示实时播放状态；
   * - 其余卡片显示各自媒体库槽位的最近内容（有声书默认显示正在收听的书籍），
   *   因此点一张卡片的播放/切库不会改变其他卡片的外观与内容。
   */
  get _view() {
    const live = this.playback || {};
    const active = Boolean(this._widgetId) && live.configWidgetId === this._widgetId;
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

  /** 随媒体库类型切换文案，未定义映射的键保持原文 */
  _t(key) {
    return this.t(this._isAbs && ABS_TEXT_MAP[key] ? ABS_TEXT_MAP[key] : key);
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

  _handleCardClick() {
    if (this.display.autoOpen) this._openMain();
  }

  _toggleTrackList(event) {
    event?.stopPropagation?.();
    this.tracklistOpen = !this.tracklistOpen;
    if (this.tracklistOpen) this.trackPage = 0;
  }

  /** 按实测卡片高度确定每页歌曲数：超过该数量才需要翻页，保证清单不出现滚动条 */
  _trackPageSize() {
    const sizes = {
      '1x2': 3,
      '1xfull': 3,
      '2x1': 6,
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

  _trackToggle() {
    const list = this._trackList();
    if (!list.songs.length) return nothing;
    const isSquare = this._artStyle === 'square';
    const title = this.tracklistOpen ? this._t('WIDGET_TRACKLIST_HIDE') : this._t('WIDGET_TRACKLIST_SHOW');
    if (isSquare) {
      // 方形封面：唱针退化为一个简约小三角，尖端水平朝右（展开后旋转朝下）
      return html`<button
        class="track-toggle tri ${this.tracklistOpen ? 'open' : ''}"
        title=${title}
        @click=${this._toggleTrackList}
      >
        <svg class="arm-tri" viewBox="0 0 18 18" aria-hidden="true">
          <path
            d="M2 2.2 L16 9 L2 15.8 Z"
            fill="#f4f6fb"
            stroke="rgba(0,0,0,0.34)"
            stroke-width="1.2"
            stroke-linejoin="round"
          />
        </svg>
      </button>`;
    }
    // 黑胶 / 纯碟片：简约唱针覆盖在唱片上方（左上角支点 + 细长浅色唱臂 + 三角唱头），
    // 唱臂短于支点到圆心的距离，针头只落在支点同侧的纹路上，不越过唱片圆心
    return html`<button
      class="track-toggle arm ${this.tracklistOpen ? 'open' : ''}"
      title=${title}
      @click=${this._toggleTrackList}
    >
      <svg class="tonearm" viewBox="0 0 200 200" aria-hidden="true">
        <g transform="rotate(45 10 10)">
          <!-- 透明加宽点击热区，沿整支唱臂 -->
          <path
            d="M10 10 L84 10"
            stroke="rgba(0,0,0,0)"
            stroke-width="30"
            stroke-linecap="round"
            pointer-events="stroke"
          />
          <!-- 细长唱臂（支点 10 → 78） -->
          <rect x="10" y="8.1" width="68" height="3.8" rx="1.9" fill="#f4f6fb" stroke="rgba(0,0,0,0.28)" stroke-width="0.7" />
          <!-- 三角唱头 / 针头 -->
          <path d="M72 4.2 L90 10 L72 15.8 Z" fill="#f4f6fb" stroke="rgba(0,0,0,0.28)" stroke-width="0.8" stroke-linejoin="round" />
        </g>
        <!-- 支点轴承座 -->
        <circle cx="10" cy="10" r="9" fill="#f4f6fb" stroke="rgba(0,0,0,0.3)" stroke-width="1" />
        <circle cx="10" cy="10" r="3.4" fill="#2a303e" />
      </svg>
    </button>`;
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
    // Audiobookshelf 卡片保持原有曲目展示，不引入分页
    if (this._isAbs) {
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
          ${songs.map(
    (song, index) => html`<button
              class="track-item ${song.id === currentId ? 'current' : ''}"
              title=${song.title || ''}
              @click=${(event) => this._playFromList(event, index)}
            >
              <span class="track-item-index">${song.id === currentId ? '♪' : index + 1}</span>
              <span class="track-item-name">${song.title || song.path || '-'}</span>
            </button>`,
  )}
        </div>
      </div>`;
    }
    const pageSize = this._trackPageSize();
    const totalPages = Math.max(1, Math.ceil(songs.length / pageSize));
    const page = Math.min(Math.max(0, this.trackPage || 0), totalPages - 1);
    const start = page * pageSize;
    const visible = songs.slice(start, start + pageSize);
    const pager = this._trackPager(page, totalPages, start, start + visible.length, songs.length);
    const compact = this._size === '1x2' || this._size === '1xfull';
    return html`<div class="track-panel ${compact ? 'compact-pager' : ''}" @click=${(event) => event.stopPropagation()}>
      <div class="track-panel-head">
        <span class="track-panel-title" title=${list.title || ''}>
          ${list.title || this._t('WIDGET_TRACKLIST')}
        </span>
        ${compact ? pager : nothing}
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
      ${compact ? nothing : html`<div class="track-panel-foot">${pager}</div>`}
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
  }

  _setTimerMinutes(minutes) {
    player.setTimerMinutes(minutes);
    this.timerMenuOpen = false;
    this.timerError = '';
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
  }

  _setTimerClock() {
    if (!/^\d{2}:\d{2}$/.test(this.timerClockValue || '')) {
      this.timerError = this.t('TIMER_ERROR_CLOCK');
      return;
    }
    player.setTimerClock(this.timerClockValue);
    this.timerMenuOpen = false;
    this.timerError = '';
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
    };
    this._docKeyHandler = (event) => {
      if (event.key === 'Escape') {
        this.timerMenuOpen = false;
        this.timerError = '';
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

  _controls(compact = false) {
    const mode = this._view.mode || 'sequence';
    const playing = this._view.playing;
    const abs = this._isAbs;
    return html`<div class="controls ${compact ? 'compact' : ''} ${abs ? 'abs' : ''}">
      ${abs
    ? html`<span class="ctrl placeholder" aria-hidden="true"></span>`
    : html`<button
        class="ctrl lucky"
        title=${this.t('WIDGET_RANDOM')}
        @click=${(event) => this._playRandom(event)}
      >
        ${ICON_RANDOM_LISTEN}
      </button>`}
      ${abs
    ? html`<span class="ctrl placeholder" aria-hidden="true"></span>`
    : html`<button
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
    if (abs) player.skipSeconds(-15);
    else player.goTo(-1);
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
    if (abs) player.skipSeconds(15);
    else player.goTo(1);
  }}
      >
        ${ICON_NEXT}
      </button>
      <button
        class="ctrl"
        title=${this.t('WIDGET_REPLAY')}
        @click=${(event) => {
    event.stopPropagation();
    player.restart();
  }}
      >
        ${ICON_REPLAY}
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

  _progress() {
    const duration = this._view.duration || 0;
    const current = Math.min(this._view.currentTime || 0, duration || this._view.currentTime || 0);
    return html`<div class="progress-row" @click=${(event) => event.stopPropagation()}>
      <span>${formatDuration(current)}</span>
      <input
        class="progress"
        type="range"
        min="0"
        max=${duration || 1}
        step="1"
        .value=${current}
        @input=${(event) => player.seek(Number(event.target.value))}
      />
      <span>${formatDuration(duration)}</span>
    </div>`;
  }

  /** 1×2 / 2×1 简约降级：只保留上一首 / 播放暂停 / 下一首，无进度条与大遮罩 */
  _miniControls() {
    const playing = this._view.playing;
    const abs = this._isAbs;
    return html`<div class="controls mini ${abs ? 'abs' : ''}">
      <button
        class="ctrl"
        title=${this._t('WIDGET_PREV')}
        @click=${(event) => {
    event.stopPropagation();
    if (abs) player.skipSeconds(-15);
    else player.goTo(-1);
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
    if (abs) player.skipSeconds(15);
    else player.goTo(1);
  }}
      >
        ${ICON_NEXT}
      </button>
    </div>`;
  }

  _controlsLayer(variant = 'full') {
    if (!this.display.showControls) return nothing;
    const body = variant === 'mini'
      ? this._miniControls()
      : html`${variant === 'compact' ? nothing : this._progress()} ${this._controls(variant === 'compact')}`;
    return html`<div class="controls-layer ${variant}" @click=${(event) => event.stopPropagation()}>
      ${body}
    </div>`;
  }

  /* ---------------------------- 歌词 ---------------------------- */

  _lyricsBlock() {
    if (!this.display.showLyrics) return nothing;
    if (this._isAbs) return this._chaptersBlock();
    const lyr = this._view.lyrics;
    if (!lyr || lyr.status === 'idle') return nothing;
    if (lyr.status === 'loading') {
      return html`<div class="lyrics empty">${this.t('WIDGET_LYRICS_LOADING')}</div>`;
    }
    if (!lyr.lines || lyr.lines.length === 0) {
      return html`<div class="lyrics empty">${this._t('WIDGET_NO_LYRICS')}</div>`;
    }
    const active = this._lyricIndex();
    const kp = active >= 0 ? this._lineProgress(active) : 0;
    // 1×full：全部歌词按顺序排成一条连续滚动带，两句之间空 2 个字符，
    // 随播放进度自右向左连续滚动，正在唱的一句点亮显示
    if (this._size === '1xfull') {
      const idx = active >= 0 ? active : 0;
      const items = lyr.lines.map((line, index) => ({
        key: `${lyr.songId || ''}:${index}`,
        index,
        text: line.text,
        wordSynced: Boolean(this._charCues(line)),
      }));
      return html`<div class="lyrics preview ticker" data-song=${lyr.songId} data-window="1">
        <div class="ticker-track">
          ${items.map(
    (item) => html`<span
              class="ticker-line ${item.index === idx ? 'active' : ''} ${item.index === idx && item.wordSynced ? 'word-synced' : ''}"
              data-index=${item.index}
              style=${item.index === idx ? `--kp:${kp.toFixed(3)}` : nothing}
            >${item.index === idx ? this._charSpans(lyr.lines[item.index]) : item.text}</span><span class="ticker-gap" aria-hidden="true"></span>`,
  )}
        </div>
      </div>`;
    }
    // 歌词窗口：2x4 预览两行；4x4 下方整块区域按实际空间滚动
    const windowMode = this._size === '4x4' ? 'flow' : 2;
    return html`<div class="lyrics preview" data-song=${lyr.songId} data-window=${windowMode}>
      <div class="lyrics-inner">
        ${lyr.lines.map(
    (line, index) => html`<div
            class="lyric-line ${index === active ? 'active' : ''} ${index < active ? 'past' : ''} ${index === active && this._charCues(line) ? 'word-synced' : ''}"
            data-index=${index}
            style=${index === active ? `--kp:${kp.toFixed(3)}` : nothing}
          >${index === active ? this._charSpans(line) : line.text}</div>`,
  )}
      </div>
    </div>`;
  }

  /**
   * 有声书：原歌词区改显示章节清单。
   * 行数/窗口沿用歌词 CSS（2×4 两行、4×4 滚动区、1×full 单行带），
   * 正在播放的章节加粗点亮，其余正常显示；点击行可直接跳到该节。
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
    if (this._size === '1xfull') {
      const span = 4;
      const start = Math.max(0, Math.min((active < 0 ? 0 : active) - span, songs.length - span * 2 - 1));
      const shown = songs.slice(start, start + span * 2 + 1);
      return html`<div class="lyrics preview chapters chapter-ticker" data-window="1">
        <div class="chapters-ticker">
          ${shown.map((song, offset) => {
    const index = start + offset;
    return html`<button
              class="chapter-line ${index === active ? 'active' : ''}"
              title=${song.title || ''}
              @click=${(event) => this._playFromList(event, index)}
            >${song.title || `第 ${index + 1} 节`}</button>`;
  })}
        </div>
      </div>`;
    }
    // 2×4 用三行窗口，便于把「当前章节」稳定放在正中间一行
    const windowMode = this._size === '4x4' ? 'flow' : 3;
    return html`<div class="lyrics preview chapters" data-window=${windowMode}>
      <div class="lyrics-inner">
        ${songs.map(
    (song, index) => html`<div
              class="lyric-line ${index === active ? 'active' : ''} ${index < active ? 'past' : ''}"
              data-index=${index}
              title=${song.title || ''}
              @click=${(event) => this._playFromList(event, index)}
            >${song.title || `第 ${index + 1} 节`}</div>`,
  )}
      </div>
    </div>`;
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
   * 仅 4×4 保留按当前可见行等比适配，保证 16 字一行；
   * 2×4 字号恒定不变，超长句自动换行并逐字着色，不再随句子变化忽大忽小。
   */
  _fitLyrics() {
    const root = this.renderRoot || this.shadowRoot;
    const boxes = root?.querySelectorAll('.lyrics.preview[data-window="flow"]');
    if (!boxes || !boxes.length) return;
    boxes.forEach((box) => {
      // 章节清单保持与歌词一致的固定字号，不参与按行宽动态缩放
      if (box.classList.contains('chapters')) return;
      box.style.fontSize = '';
      const inner = box.querySelector('.lyrics-inner');
      const avail = box.clientWidth;
      if (!inner || !avail) return;
      const lines = [...inner.querySelectorAll('.lyric-line')];
      if (!lines.length) return;
      const activeEl = inner.querySelector('.lyric-line.active');
      let scope = lines;
      if (activeEl) {
        const idx = lines.indexOf(activeEl);
        scope = lines.slice(Math.max(0, idx - 2), idx + 3);
      }
      let maxWidth = 0;
      scope.forEach((line) => {
        if (line.scrollWidth > maxWidth) maxWidth = line.scrollWidth;
      });
      if (maxWidth > avail) {
        const base = parseFloat(window.getComputedStyle(box).fontSize) || 0;
        if (base > 0) {
          box.style.fontSize = `${((base * avail) / maxWidth * 0.98).toFixed(2)}px`;
        }
      }
    });
  }

  _syncLyricScroll() {
    const active = this._lyricIndex();
    const songId = this._view.lyrics?.songId || '';
    if (active === this._lastLyricIndex && songId === this._lastLyricSong) return;
    this._lastLyricIndex = active;
    this._lastLyricSong = songId;
    const root = this.renderRoot || this.shadowRoot;
    const box = root?.querySelector('.lyrics');
    if (!box) return;
    // 章节清单由 _syncChapterScroll 独立居中，不受歌词行索引影响
    if (box.classList.contains('chapters') || box.dataset.window === '1') return;
    const line = box.querySelector('.lyric-line.active');
    if (!line) {
      box.scrollTop = 0;
      return;
    }
    const top = box.dataset.window === '2'
      ? line.offsetTop
      : line.offsetTop - box.clientHeight / 2 + line.clientHeight / 2;
    const target = Math.max(0, top);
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
    const root = this.renderRoot || this.shadowRoot;
    const box = root?.querySelector('.lyrics.preview.chapters:not(.chapter-ticker)');
    if (!box) return;
    const line = box.querySelector('.lyric-line.active');
    if (!line) {
      box.scrollTop = 0;
      return;
    }
    const target = Math.max(0, line.offsetTop - box.clientHeight / 2 + line.clientHeight / 2);
    if (Math.abs(box.scrollTop - target) < 1) return;
    // 章节切换不像逐行歌词那样频繁，直接定位即可；平滑滚动会被后续 updated() 反复重置
    box.scrollTop = target;
  }

  /** 1×full 章节带：把当前章节平移到整条歌词显示区的水平中点 */
  _syncChapterTicker() {
    const root = this.renderRoot || this.shadowRoot;
    const box = root?.querySelector('.lyrics.chapter-ticker');
    const track = box?.querySelector('.chapters-ticker');
    const line = track?.querySelector('.chapter-line.active');
    if (!box || !track || !line || !box.clientWidth) return;
    const offset = box.clientWidth / 2 - (line.offsetLeft + line.offsetWidth / 2);
    track.style.transform = `translate3d(${offset.toFixed(2)}px, 0, 0)`;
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
    this._syncLyricScroll();
    this._syncChapterScroll();
    this._syncChapterTicker();
    this._syncTimerPopover();
    this._updateLyricChars();
    // 1×full 连续歌词带：静止（暂停/刚加载）时也按当前进度定位到固定锚点，
    // 保证当前句停在中间，前后句分别由左右淡入淡出
    this._updateTicker();
    this._ensureLyricAnimation();
  }

  /**
   * 1×full 连续歌词带：以当前行时间与下一行时间之间的进度做水平位移，
   * 行切换时位置连续且不重置；下一句紧跟当前句（间隔 2 字符）从右侧进入。
   */
  _updateTicker() {
    if (this._size !== '1xfull') return false;
    const root = this.renderRoot || this.shadowRoot;
    const box = root?.querySelector('.lyrics.ticker');
    const track = box?.querySelector('.ticker-track');
    const lyr = this._view.lyrics;
    if (!box || !track || !lyr || lyr.status !== 'ready' || !lyr.lines || lyr.lines.length === 0) {
      return false;
    }
    if (!track.clientWidth) return false;
    const active = Math.max(0, this._lyricIndex());
    const line = track.querySelector(`.ticker-line[data-index="${active}"]`);
    if (!line) return false;
    const next = track.querySelector(`.ticker-line[data-index="${active + 1}"]`);
    const progress = this._lineProgress(active);
    line.style.setProperty('--kp', progress.toFixed(3));
    const from = line.offsetLeft;
    const to = next ? next.offsetLeft : from;
    const lane = box.clientWidth;
    const delta = to - from;
    // 每句从右侧进入、随进度向左行进；固定起点可保证切句时轨道位置连续不跳动
    const anchor = lane * 0.42;
    const x = anchor - from - delta * progress;
    track.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0)`;
    return true;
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
      if (this._size === '1xfull') this._updateTicker();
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

  /** 封面区域：方形铺满可用空间；黑胶/碟片为居中的正方形舞台，唱臂覆盖在舞台上方 */
  _artZone(size, withToggle = true) {
    const circular = this._artStyle !== 'square';
    const starred = Boolean(this._song?.starred);
    const favTitle = this.t(starred ? 'WIDGET_FAVORITE_REMOVE' : 'WIDGET_FAVORITE_ADD');
    return html`<div class="art-zone">
      <div class="art-stage ${circular ? 'circular' : 'square'}">
        <div
          class="art-hit ${starred ? 'starred' : ''} ${this.display.showFavorite ? '' : 'not-interactive'}"
          role=${this.display.showFavorite ? 'button' : 'presentation'}
          tabindex="0"
          title=${favTitle}
          aria-label=${favTitle}
          @click=${this._toggleFavorite}
          @keydown=${(event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this._toggleFavorite(event);
    }
  }}
        >
          ${this._artwork(size)}
          ${this.display.showFavorite
    ? html`<span class="fav-badge ${starred ? 'starred' : ''} ${this._favPending ? 'pending' : ''}" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>
          </span>`
    : nothing}
        </div>
        ${withToggle ? this._trackToggle() : nothing}
      </div>
    </div>`;
  }

  _cardClass(size, extra = '') {
    const d = this.display;
    return `card size-${size} style-${this._artStyle} tone-${d.cardTone} radius-${d.cardRadius} controls-${d.controlsMode} ${this.tracklistOpen ? 'tracklist-open' : ''} ${this.timerMenuOpen ? 'timer-open' : ''} ${extra}`;
  }

  _meta(variant = '') {
    const song = this._metaSong || {};
    if (variant === 'full') {
      // 1×full：右侧单行歌曲信息（大字号歌名 + 歌手 · 专辑），下方为单行滚动歌词区
      return html`<div class="meta full-meta">
        <div class="title" title=${song.title || ''}>${song.title || '-'}</div>
        <div class="full-sub">
          <span class="artist" title=${song.artist || ''}>${song.artist || '-'}</span>
          ${song.album
    ? html`<span class="album" title=${song.album}>${song.album}</span>`
    : nothing}
        </div>
      </div>`;
    }
    const big = variant === 'big';
    return html`<div class="meta ${big ? 'big' : ''}">
      <div class="title ${big ? 'big' : ''}" title=${song.title || ''}>${big && this._size === '2x4'
  ? html`<span class="title-avoid" aria-hidden="true"></span>`
  : nothing}${song.title || '-'}</div>
      <div class="artist" title=${song.artist || ''}>${song.artist || '-'}</div>
      ${big ? html`<div class="album" title=${song.album || ''}>${song.album || ''}</div>` : nothing}
    </div>`;
  }

  _renderStandard() {
    return html`<div class="${this._cardClass('2x2')}" @click=${this._handleCardClick}>
      <div class="glass"></div>
      ${this._openMainButton()} ${this._timerChip()}
      <div class="body standard-body">
        ${this._artZone(320)}
        ${this._meta()}
      </div>
      ${this._controlsLayer()}
      ${this._trackPanel()}
    </div>`;
  }

  _renderLarge(size) {
    // 2×4 横版：左侧封面，右侧歌名信息 + 两行歌词预览
    const showLyrics = this.display.showLyrics && LYRICS_SIZES.has(size);
    return html`<div class="${this._cardClass(size)}" @click=${this._handleCardClick}>
      <div class="glass"></div>
      ${this._openMainButton()} ${this._timerChip()}
      <div class="body row-body">
        ${this._artZone(500)}
        <div class="side">
          ${this._meta('big')}
          ${showLyrics ? this._lyricsBlock() : nothing}
        </div>
      </div>
      ${this._controlsLayer()}
      ${this._trackPanel()}
    </div>`;
  }

  _renderFour() {
    // 4×4 竖版：上排左侧封面、右侧歌曲信息；下方整块为歌词滚动区
    const showLyrics = this.display.showLyrics && LYRICS_SIZES.has('4x4');
    return html`<div class="${this._cardClass('4x4')}" @click=${this._handleCardClick}>
      <div class="glass"></div>
      ${this._openMainButton()} ${this._timerChip()}
      <div class="body four-body">
        <div class="four-top">
          ${this._artZone(500)}
          <div class="four-side">${this._meta('big')}</div>
        </div>
        ${showLyrics ? this._lyricsBlock() : nothing}
      </div>
      ${this._controlsLayer()}
      ${this._trackPanel()}
    </div>`;
  }

  _renderFull() {
    // 1×full 通栏：CSS Grid 固定两列（左列 = 左侧正方形唱片，右列自适应）；
    // 歌单入口（唱针/三角）提升到卡片层级，避免被 .body（z-index:1）限制在控件感应区（z-index:3）之下
    const showLyrics = this.display.showLyrics && LYRICS_SIZES.has('1xfull');
    return html`<div class="${this._cardClass('1xfull')}" @click=${this._handleCardClick}>
      <div class="glass"></div>
      ${this._openMainButton()} ${this._timerChip()} ${this._trackToggle()}
      <div class="body full-body">
        ${this._artZone(200, false)}
        <div class="full-side">
          ${this._meta('full')}
          ${showLyrics ? this._lyricsBlock() : nothing}
        </div>
      </div>
      ${this.display.showControls
    ? html`<div class="controls-zone">${this._controlsLayer()}</div>`
    : nothing}
      ${this._trackPanel()}
    </div>`;
  }

  _renderCompact(size) {
    // Sun-Panel 尺寸定义为「行×列」：1x2 = 1 行 2 列（横版），2x1 = 2 行 1 列（竖版）
    const layout = size === '1x2' ? 'horizontal' : 'vertical';
    return html`<div class="${this._cardClass(size)}" @click=${this._handleCardClick}>
      <div class="glass"></div>
      ${this._openMainButton()} ${this._timerChip()}
      <div class="body compact-body ${layout}">
        ${this._artZone(160)}
        ${this._meta()}
      </div>
      ${this._controlsLayer('mini')}
      ${this._trackPanel()}
    </div>`;
  }

  _renderLegacyMini() {
    return html`<div class="${this._cardClass('1x1')}" @click=${() => this._openMain()}>
      <div class="glass"></div>
      <div class="body standard-body">
        <div class="art-zone">${this._artwork(160)}</div>
      </div>
    </div>`;
  }

  render() {
    const dark = this.spCtx?.darkMode ? 'dark' : '';
    const size = this._size;
    let content;
    if (!this._configured) content = this._setupHint();
    else if (!this._song) content = this._emptyHint();
    else if (size === '1x2') content = this._renderCompact('1x2');
    else if (size === '2x1') content = this._renderCompact('2x1');
    else if (size === '2x4') content = this._renderLarge(size);
    else if (size === '4x4') content = this._renderFour();
    else if (size === '1xfull') content = this._renderFull();
    else if (size === '1x1') content = this._renderLegacyMini();
    else content = this._renderStandard();

    const error = this._view.error || '';
    return html`<div class="widget ${dark}">
      ${content}
      ${this.favToast ? html`<div class="fav-toast" role="status">${this.favToast}</div>` : nothing}
      ${error && error !== this.dismissedPlaybackError
    ? html`<div class="playback-error" role="alert" @click=${(event) => event.stopPropagation()}>
              <span>${error}</span>
              <button title="关闭" @click=${() => { this.dismissedPlaybackError = error; }}>✕</button>
            </div>`
    : nothing}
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
      background: linear-gradient(150deg, rgba(15, 20, 32, 0.72), rgba(15, 20, 32, 0.52));
      -webkit-backdrop-filter: blur(14px) saturate(1.15);
      backdrop-filter: blur(14px) saturate(1.15);
    }
    /* 外观：卡片底色与圆角（跟随系统时不覆盖平台样式） */
    .card.tone-glass .glass {
      background: linear-gradient(150deg, rgba(15, 20, 32, 0.5), rgba(15, 20, 32, 0.3));
      -webkit-backdrop-filter: blur(18px) saturate(1.35);
      backdrop-filter: blur(18px) saturate(1.35);
    }
    .card.tone-solid .glass {
      background: var(--zm-card-color, #101827);
      -webkit-backdrop-filter: none;
      backdrop-filter: none;
    }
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
    /* 封面点击区：点击封面切换红心歌曲；左下角不遮挡唱针 / 曲目清单按钮 */
    .art-hit {
      position: relative;
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      outline: none;
      -webkit-tap-highlight-color: transparent;
    }
    .art-hit.not-interactive { cursor: default; }
    .fav-badge {
      position: absolute;
      right: 6px;
      top: 6px;
      z-index: 4;
      width: 20px;
      height: 20px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(10, 12, 20, 0.5);
      color: rgba(255, 255, 255, 0.82);
      opacity: 0.72;
      pointer-events: none;
      -webkit-backdrop-filter: blur(4px);
      backdrop-filter: blur(4px);
      transition: opacity 0.18s ease, transform 0.18s ease, color 0.18s ease, background 0.18s ease;
    }
    .fav-badge svg {
      width: 12px;
      height: 12px;
      fill: currentColor;
      display: block;
    }
    .fav-badge.starred {
      opacity: 1;
      color: #ff4d6d;
      background: rgba(10, 12, 20, 0.56);
    }
    .fav-badge.pending {
      animation: zm-fav-pulse 0.6s ease infinite;
    }
    .art-hit:hover .fav-badge,
    .art-hit:focus-visible .fav-badge {
      opacity: 1;
      transform: scale(1.08);
    }
    .art-hit:focus-visible .fav-badge {
      box-shadow: 0 0 0 2px rgba(147, 197, 253, 0.75);
    }
    .size-1x2 .fav-badge,
    .size-2x1 .fav-badge,
    .size-1xfull .fav-badge {
      width: 16px;
      height: 16px;
      right: 2px;
      top: 2px;
    }
    /* 2×2 / 2×4 红心固定封面右上角，彻底避开底部控件条与左上角曲目三角 */
    .size-2x2 .fav-badge,
    .size-2x4 .fav-badge {
      right: 4px;
      top: 4px;
    }
    /* 2×1 右上角紧贴极音乐 logo，红心改放封面右下角，与简约控件条也不重叠 */
    .size-2x1 .fav-badge {
      top: auto;
      bottom: 2px;
      right: 2px;
    }
    .size-1x2 .fav-badge svg,
    .size-2x1 .fav-badge svg,
    .size-1xfull .fav-badge svg {
      width: 10px;
      height: 10px;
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
    /* 方形封面：贴住封面左上角的小三角符号（透明热区 26px，三角视觉紧贴边角），尖端水平朝右，展开时旋转朝下 */
    .track-toggle.tri {
      left: 0;
      top: 0;
      width: 26px;
      height: 26px;
      padding: 0;
      border-radius: 0;
      background: transparent;
      overflow: visible;
      pointer-events: auto;
      align-items: flex-start;
      justify-content: flex-start;
      -webkit-backdrop-filter: none;
      backdrop-filter: none;
      transform-origin: 50% 50%;
      filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.5));
      transition: transform 0.3s cubic-bezier(0.34, 1.2, 0.64, 1), filter 0.15s ease;
    }
    .track-toggle.tri svg {
      width: 18px;
      height: 18px;
      display: block;
      overflow: visible;
    }
    .track-toggle.tri:hover {
      background: transparent;
      filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.55)) brightness(1.1);
    }
    .track-toggle.tri.open {
      transform: rotate(90deg);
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
      transform-origin: 5% 5%;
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
      position: absolute;
      top: 8px;
      right: 42px;
      z-index: 5;
      height: 22px;
      padding: 0 8px 0 6px;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      border-radius: 11px;
      background: rgba(12, 14, 22, 0.62);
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
    .size-1x2 .timer-chip,
    .size-2x1 .timer-chip,
    .size-1xfull .timer-chip {
      top: 6px;
      right: 34px;
      height: 19px;
      padding: 0 6px 0 4px;
      gap: 3px;
      font-size: 9px;
      border-radius: 10px;
    }
    .size-1x2 .timer-chip svg,
    .size-2x1 .timer-chip svg,
    .size-1xfull .timer-chip svg {
      width: 11px;
      height: 11px;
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
    /* 右上角打开极音乐：直接用 logo 自身形状作为按钮，不再加圆形底圈 */
    .open-main {
      position: absolute;
      top: 7px;
      right: 7px;
      z-index: 5;
      width: 30px;
      height: 30px;
      padding: 0;
      border: none;
      border-radius: 0;
      background: transparent;
      cursor: pointer;
      opacity: 0.9;
      -webkit-tap-highlight-color: transparent;
      filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.4));
      transition: opacity 0.15s ease, transform 0.15s ease, filter 0.15s ease;
    }
    .open-main img {
      width: 100%;
      height: 100%;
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
    .size-1x2 .open-main,
    .size-2x1 .open-main,
    .size-1xfull .open-main {
      width: 26px;
      height: 26px;
      top: 5px;
      right: 5px;
    }
    /* 1×2：音乐库图标继续贴到最右上角，与封面/信息区完全分离；
       该尺寸下 Navidrome / Audiobookshelf 两个图标与红心都再缩小一档 */
    .size-1x2 .open-main {
      top: 2px;
      right: 2px;
      width: 22px;
      height: 22px;
    }
    .size-1x2 .open-main.brand-navidrome img,
    .size-1x2 .open-main.brand-audiobookshelf img {
      transform: scale(0.88);
    }
    .size-1x2 .fav-badge {
      width: 14px;
      height: 14px;
    }
    .size-1x2 .fav-badge svg {
      width: 9px;
      height: 9px;
    }
    /* 2×2：logo 按钮贴到卡片最右上角，封面轻微左移，保证两者完全不接触 */
    .size-2x2 .open-main {
      width: 26px;
      height: 26px;
      top: 2px;
      right: 2px;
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
      /* 接近不透明的深色渐变 + 毛玻璃：悬停时盖住下方文字，避免歌词/标题透出造成杂乱 */
      background: linear-gradient(
        to top,
        rgba(6, 8, 14, 0.96) 0%,
        rgba(6, 8, 14, 0.93) 70%,
        rgba(6, 8, 14, 0.72) 88%,
        rgba(6, 8, 14, 0) 100%
      );
      -webkit-backdrop-filter: blur(10px);
      backdrop-filter: blur(10px);
      opacity: 0;
      transform: translateY(6px);
      pointer-events: none;
      transition: opacity 0.18s ease, transform 0.18s ease;
    }
    .card:not(.size-1xfull):hover .controls-layer,
    .card:not(.size-1xfull).timer-open .controls-layer,
    .controls-layer:focus-within {
      opacity: 1;
      transform: none;
      pointer-events: auto;
    }
    /* 外观：控件常显（1×full 仍遵守左右 1/6 无感应区） */
    .card.controls-always:not(.size-1xfull) .controls-layer {
      opacity: 1;
      transform: none;
      pointer-events: auto;
    }
    .card.controls-always.size-1xfull .controls-zone .controls-layer {
      opacity: 1;
      transform: none;
      pointer-events: auto;
    }
    .card.controls-always.size-2x1 .controls-layer.mini {
      transform: translateX(-50%);
    }
    /* 2×2 只有 182px 宽：控件按钮与间距按卡片内容宽收敛，避免整排按钮左右溢出卡片 */
    .size-2x2 .controls-layer {
      padding: 6px 6px 5px;
    }
    .size-2x2 .controls-layer .controls {
      gap: 3px;
      padding: 0;
      flex-wrap: nowrap;
    }
    .size-2x2 .controls-layer .ctrl {
      width: 21px;
      height: 21px;
    }
    .size-2x2 .controls-layer .ctrl.primary {
      width: 25px;
      height: 25px;
    }
    .size-2x2 .controls-layer .ctrl svg {
      width: 12px;
      height: 12px;
    }
    .size-2x2 .controls-layer .ctrl.lucky .clef-glyph {
      font-size: 13px;
    }
    /* 1×full：控件感应区恢复昨天的位置（卡片 1/4 之后，避开左侧唱片与歌名），
       宽度收敛到右侧 38px 前；歌单入口位于左侧唱片，层级更高不受影响 */
    .size-1xfull .controls-zone {
      position: absolute;
      left: calc(25% + 5px);
      right: 38px;
      top: 0;
      bottom: 0;
      z-index: 3;
      pointer-events: auto;
    }
    .size-1xfull .controls-zone .controls-layer {
      left: 0;
      right: 0;
      border-radius: 12px 12px 0 0;
    }
    .size-1xfull .controls-zone:hover .controls-layer,
    .size-1xfull .controls-zone:focus-within .controls-layer,
    .size-1xfull.card.timer-open .controls-zone .controls-layer {
      opacity: 1;
      transform: none;
      pointer-events: auto;
    }
    /* 2×4：控件条加长到「左贴封面右缘、右贴卡片右缘」，贴底边并与 4×4 一样用深色渐变；
       仅左下/右下角做圆弧，上方两角为直角；按钮等比缩小且禁止收缩，保证不变形 */
    .size-2x4 .controls-layer {
      left: calc(10px + min((100% - 20px) * 0.42, 230px) + 2px);
      right: 0;
      bottom: 0;
      padding: 10px 8px 8px;
      border-radius: 0 0 var(--sp-widget-radius, 16px) var(--sp-widget-radius, 16px);
    }
    .size-2x4 .controls-layer .controls {
      gap: 4px;
    }
    .size-2x4 .controls-layer .ctrl {
      flex: 0 0 auto;
      width: 25px;
      height: 25px;
    }
    .size-2x4 .controls-layer .ctrl.primary {
      width: 29px;
      height: 29px;
    }
    .size-2x4 .controls-layer .ctrl svg {
      width: 14px;
      height: 14px;
    }
    .size-2x4 .controls-layer .ctrl.lucky .clef-glyph {
      font-size: 16px;
    }
    /* 1×2 / 2×1：简约胶囊控件，只覆盖信息区，不遮挡封面与红心 */
    .size-1x2 .controls-layer.mini,
    .size-2x1 .controls-layer.mini {
      padding: 0;
      background: transparent;
      -webkit-backdrop-filter: none;
      backdrop-filter: none;
      display: flex;
      align-items: flex-end;
      justify-content: flex-end;
    }
    .size-1x2 .controls-layer.mini {
      left: 108px;
      right: 4px;
      bottom: 4px;
    }
    .size-2x1 .controls-layer.mini {
      left: 50%;
      right: auto;
      width: max-content;
      bottom: 6px;
      justify-content: center;
      transform: translateX(-50%) translateY(6px);
    }
    .card.size-2x1:hover .controls-layer.mini,
    .card.size-2x1.timer-open .controls-layer.mini,
    .size-2x1 .controls-layer.mini:focus-within {
      transform: translateX(-50%);
    }
    .controls.mini {
      gap: 4px;
      padding: 3px 5px;
      border-radius: 999px;
      background: rgba(6, 8, 14, 0.82);
      -webkit-backdrop-filter: blur(8px);
      backdrop-filter: blur(8px);
      box-shadow: 0 3px 10px rgba(0, 0, 0, 0.35);
    }
    .controls.mini .ctrl {
      width: 22px;
      height: 22px;
      background: rgba(255, 255, 255, 0.1);
    }
    .controls.mini .ctrl.primary {
      width: 26px;
      height: 26px;
    }
    .controls.mini .ctrl svg {
      width: 12px;
      height: 12px;
    }
    /* 2×1 竖版仅 76px 宽，胶囊控件进一步缩小 */
    .size-2x1 .controls.mini {
      gap: 2px;
      padding: 2px 3px;
    }
    .size-2x1 .controls.mini .ctrl {
      width: 17px;
      height: 17px;
    }
    .size-2x1 .controls.mini .ctrl.primary {
      width: 20px;
      height: 20px;
    }
    .size-2x1 .controls.mini .ctrl svg {
      width: 9px;
      height: 9px;
    }
    /* 桌面端悬停时：被控制条覆盖的标题/歌手与 2x4 歌词一并淡出；小卡不隐藏标题 */
    @media (hover: hover) {
      .card:not(.size-1x2):not(.size-2x1):hover .standard-body .meta {
        opacity: 0;
      }
      .size-2x4:hover .lyrics {
        opacity: 0;
      }
    }
    @media (hover: none) {
      .controls-layer {
        opacity: 1;
        transform: none;
        pointer-events: auto;
      }
      .size-2x1 .controls-layer.mini {
        transform: translateX(-50%);
      }
      .card:not(.size-1x2):not(.size-2x1) .standard-body .meta {
        opacity: 0;
      }
      .size-2x4 .lyrics {
        opacity: 0;
      }
    }
    .controls {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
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
      width: 30px;
      height: 30px;
      padding: 0;
      border: none;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.12);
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
      width: 34px;
      height: 34px;
      background: #3b82f6;
    }
    .ctrl.primary:hover {
      background: #2563eb;
    }
    .ctrl svg {
      width: 16px;
      height: 16px;
    }
    .ctrl.mode svg {
      width: 15px;
      height: 15px;
    }
    .ctrl.timer.active {
      background: rgba(59, 130, 246, 0.42);
      color: #dbeafe;
    }
    .ctrl.lucky .clef-glyph {
      font-family: 'Segoe UI Symbol', 'Noto Music', 'Apple Symbols', 'Arial Unicode MS', serif;
      font-size: 19px;
      font-weight: 400;
      line-height: 1;
      font-variant-emoji: text;
      transform: translateY(-1px);
    }
    .controls.compact .ctrl.lucky .clef-glyph {
      font-size: 14px;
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
    /* 歌词预览窗口：2x4 只显示当前行与下一行（两行）；4x4 下方整块区域滚动；
       1xfull 固定 data-window='1'，单行自右向左循环滚动 */
    .lyrics.preview {
      flex: none;
      -webkit-mask-image: none;
      mask-image: none;
    }
    .lyrics.preview[data-window='2'] {
      height: calc(2 * 1.42em);
    }
    .lyrics.preview[data-window='1'] {
      position: relative;
      height: 1.2em;
      overflow: hidden;
      white-space: nowrap;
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
    /* 4x4：下方整块区域为歌词区，不限制行数，居中滚动当前行 */
    .lyrics.preview[data-window='flow'] {
      flex: 1;
      min-height: 0;
      align-self: stretch;
      -webkit-mask-image: linear-gradient(to bottom, transparent, #000 16%, #000 84%, transparent);
      mask-image: linear-gradient(to bottom, transparent, #000 16%, #000 84%, transparent);
    }
    .lyrics.preview .lyrics-inner {
      gap: 0;
      padding: 0 0 30%;
    }
    .lyrics.preview[data-window='flow'] .lyrics-inner {
      padding: 26cqh 0 28cqh;
    }
    /* 2×4：字号恒定不随句子变化，收窄到约 10 字一行；超长句自动换行并逐字点亮 */
    .size-2x4 .lyrics {
      margin-top: auto;
      font-size: clamp(16px, 12cqh, 23px);
    }
    /* 有声书章节保留原字号，避免三行章节窗口在卡片底部被裁切 */
    .size-2x4 .lyrics.preview.chapters {
      font-size: clamp(15px, 10.5cqh, 22px);
    }
    .size-2x4 .lyrics.preview[data-window='2'] {
      height: calc(3 * 1.42em);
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
    /* 三行章节窗口：上下留白使首/末章节也能滚到正中；当前节由 _syncChapterScroll 居中 */
    .lyrics.preview.chapters[data-window='3'] {
      height: calc(3 * 1.42em);
    }
    .lyrics.preview.chapters:not([data-window='flow']) .lyrics-inner {
      padding: 2.4em 0;
    }
    .size-2x4 .lyrics.preview.chapters[data-window='3'] {
      height: calc(3 * 1.42em);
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
  `;
}
