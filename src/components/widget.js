import { SunPanelWidgetElement } from '@sun-panel/micro-app';
import { html, css, nothing } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import * as player from '../lib/player.js';
import { formatDuration } from '../lib/subsonic.js';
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

const LYRICS_SIZES = new Set(['2x4', '4x4', '1xfull']);

export class Widget extends SunPanelWidgetElement {
  static properties = {
    spCtx: { type: Object, attribute: false },
    playback: { type: Object, attribute: false },
    display: { type: Object, attribute: false },
    tracklistOpen: { type: Boolean, attribute: false },
    timerMenuOpen: { type: Boolean, attribute: false },
    timerCustomMinutes: { type: String, attribute: false },
    timerClockValue: { type: String, attribute: false },
    timerError: { type: String, attribute: false },
    favToast: { type: String, attribute: false },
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
    };
    this.tracklistOpen = false;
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
    this.favToast = '';
    this._favPending = false;
    this._favToastTimer = 0;
  }

  onInitialized() {
    this._syncDisplay(this.spCtx?.widgetInfo?.config);
    this._unsubscribe = player.subscribe((snapshot) => {
      this.playback = snapshot;
    });
    player.initPlayer(this.spCtx?.api).catch((error) => {
      console.warn('[zmusic] 初始化播放器失败', error);
    });
  }

  onWidgetInfoChanged(newWidgetInfo) {
    this._syncDisplay(newWidgetInfo?.config);
  }

  _syncDisplay(config) {
    if (!config) return;
    const style = ['square', 'vinyl', 'disc'].includes(config.coverStyle)
      ? config.coverStyle
      : 'square';
    this.display = {
      showCover: config.showCover ?? true,
      showControls: config.showControls ?? true,
      autoOpen: config.autoOpen ?? false,
      coverStyle: style,
      showLyrics: config.showLyrics ?? true,
    };
  }

  get _configured() {
    return Boolean(this.playback.config && this.playback.config.apiBase);
  }

  get _song() {
    return this.playback.index >= 0 ? this.playback.queue[this.playback.index] : null;
  }

  get _size() {
    return this.spCtx?.widgetInfo?.gridSize || '2x2';
  }

  get _artStyle() {
    return this.display.coverStyle || 'square';
  }

  _openMain() {
    this.spCtx?.api?.window?.open({
      componentName: 'zmusic-main',
      title: this.t('WIDGET_OPEN'),
    });
  }

  _openSettings() {
    this.spCtx?.api?.window?.open({
      componentName: 'zmusic-config',
      title: this.t('CFG_TITLE_EDIT'),
    });
  }

  _handleCardClick() {
    if (this.display.autoOpen) this._openMain();
  }

  _toggleTrackList(event) {
    event?.stopPropagation?.();
    this.tracklistOpen = !this.tracklistOpen;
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
    if (this._favPending) return;
    this._favPending = true;
    try {
      const result = await player.toggleCurrentStarred();
      if (result?.ok) {
        this._showFavToast(this.t(result.starred ? 'WIDGET_FAVORITE_DONE' : 'WIDGET_FAVORITE_UNDONE'));
      } else {
        const reason = result?.error ? `：${result.error}` : '';
        this._showFavToast(`${this.t('WIDGET_FAVORITE_FAIL')}${reason}`);
      }
    } finally {
      this._favPending = false;
    }
  }

  _showFavToast(text) {
    this.favToast = text;
    if (this._favToastTimer) clearTimeout(this._favToastTimer);
    this._favToastTimer = setTimeout(() => {
      this._favToastTimer = 0;
      this.favToast = '';
    }, 2200);
  }

  _onCoverError(event) {
    event.target.style.display = 'none';
    const next = event.target.nextElementSibling;
    if (next) next.classList.add('show');
  }

  /* ---------------------------- 封面 / 唱片 ---------------------------- */

  _artwork(size) {
    const style = this._artStyle;
    const url = this.display.showCover ? player.currentCoverUrl(size) : '';
    const spin = this.playback.playing ? 'playing' : '';

    if (style === 'vinyl') {
      return html`<div class="artwork vinyl ${spin}">
        ${url
    ? html`<img
            class="vinyl-cover"
            src=${url}
            alt=""
            decoding="async"
            @error=${this._onCoverError}
          />`
    : nothing}
        <div class="vinyl-fallback cover-placeholder ${url ? '' : 'show'}">${MUSIC_ICON}</div>
      </div>`;
    }

    if (style === 'disc') {
      // 纯黑胶唱片：中心固定显示极音乐应用图标（圆形裁切填充），不再显示歌曲文字
      return html`<div class="artwork disc ${spin}">
        <div class="disc-center">
          <img class="disc-logo" src=${APP_ICON} alt="" />
        </div>
      </div>`;
    }

    if (!url) {
      return html`<div class="artwork square">
        <div class="cover-placeholder">${MUSIC_ICON}</div>
      </div>`;
    }
    return html`<div class="artwork square">
      <img class="cover" src=${url} alt="" decoding="async" @error=${this._onCoverError} />
      <div class="cover-placeholder fallback">${MUSIC_ICON}</div>
    </div>`;
  }

  /* ---------------------------- 控件 ---------------------------- */

  _openMainButton() {
    return html`<button
      class="open-main"
      title=${this.t('WIDGET_OPEN')}
      @click=${(event) => {
    event.stopPropagation();
    this._openMain();
  }}
    >
      <img src=${APP_ICON} alt="" />
    </button>`;
  }

  _trackToggle() {
    const list = player.getTrackList();
    if (!this._song || !list.songs || list.songs.length === 0) return nothing;
    const isSquare = this._artStyle === 'square';
    const title = this.tracklistOpen ? this.t('WIDGET_TRACKLIST_HIDE') : this.t('WIDGET_TRACKLIST_SHOW');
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

  _trackPanel() {
    if (!this.tracklistOpen) return nothing;
    const list = player.getTrackList();
    const songs = list.songs || [];
    if (!songs.length) return nothing;
    const currentId = this._song?.id;
    return html`<div class="track-panel" @click=${(event) => event.stopPropagation()}>
      <div class="track-panel-head">
        <span class="track-panel-title" title=${list.title || ''}>
          ${list.title || this.t('WIDGET_TRACKLIST')}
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

  /** 定时停止生效时，在卡片右上角（打开乐库图标左侧）显示剩余时间 / 剩余曲目数 */
  _timerChip() {
    const timer = this.playback.timer;
    if (!timer || !timer.active) return nothing;
    let text = '';
    if (timer.type === 'tracks') {
      text = `${timer.tracksLeft} ${this.t('TIMER_TRACK_UNIT')}`;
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
    const timer = this.playback.timer;
    if (!timer || !timer.active) return '';
    if (timer.type === 'tracks') {
      return `${this.t('TIMER_REMAIN')} ${timer.tracksLeft} ${this.t('TIMER_TRACK_UNIT')}`;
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
    const timer = this.playback.timer || {};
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
      <div class="timer-group-label">${this.t('TIMER_GROUP_TRACKS')}</div>
      <div class="timer-options">
        <button
          class="timer-option ${timer.active && timer.type === 'tracks' && timer.tracksTotal === 1 ? 'active' : ''}"
          @click=${() => this._setTimerTracks(1)}
        >
          ${this.t('TIMER_TRACKS_CURRENT')}
        </button>
        <button
          class="timer-option ${timer.active && timer.type === 'tracks' && timer.tracksTotal === 3 ? 'active' : ''}"
          @click=${() => this._setTimerTracks(3)}
        >
          ${this.t('TIMER_TRACKS_3')}
        </button>
        <button
          class="timer-option ${timer.active && timer.type === 'tracks' && timer.tracksTotal === 5 ? 'active' : ''}"
          @click=${() => this._setTimerTracks(5)}
        >
          ${this.t('TIMER_TRACKS_5')}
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
    const mode = this.playback.mode || 'sequence';
    const playing = this.playback.playing;
    return html`<div class="controls ${compact ? 'compact' : ''}">
      <button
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
      </button>
      <button
        class="ctrl"
        title=${this.t('WIDGET_PREV')}
        @click=${(event) => {
    event.stopPropagation();
    player.goTo(-1);
  }}
      >
        ${ICON_PREV}
      </button>
      <button
        class="ctrl primary"
        title=${playing ? this.t('WIDGET_PAUSE') : this.t('WIDGET_PLAY')}
        @click=${(event) => {
    event.stopPropagation();
    player.togglePlay();
  }}
      >
        ${playing ? ICON_PAUSE : ICON_PLAY}
      </button>
      <button
        class="ctrl"
        title=${this.t('WIDGET_NEXT')}
        @click=${(event) => {
    event.stopPropagation();
    player.goTo(1);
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
        class="ctrl timer ${this.playback.timer?.active ? 'active' : ''}"
        title=${this.t('TIMER_TITLE')}
        @click=${(event) => this._toggleTimerMenu(event)}
      >
        ${ICON_TIMER}
      </button>
    </div>`;
  }

  _progress() {
    const duration = this.playback.duration || 0;
    const current = Math.min(this.playback.currentTime || 0, duration || this.playback.currentTime || 0);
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

  _controlsLayer(compact = false) {
    if (!this.display.showControls) return nothing;
    return html`<div class="controls-layer" @click=${(event) => event.stopPropagation()}>
      ${compact ? nothing : this._progress()} ${this._controls(compact)}
    </div>`;
  }

  /* ---------------------------- 歌词 ---------------------------- */

  _lyricsBlock() {
    if (!this.display.showLyrics) return nothing;
    const lyr = this.playback.lyrics;
    if (!lyr || lyr.status === 'idle') return nothing;
    if (lyr.status === 'loading') {
      return html`<div class="lyrics empty">${this.t('WIDGET_LYRICS_LOADING')}</div>`;
    }
    if (!lyr.lines || lyr.lines.length === 0) {
      return html`<div class="lyrics empty">${this.t('WIDGET_NO_LYRICS')}</div>`;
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
      }));
      return html`<div class="lyrics preview ticker" data-song=${lyr.songId} data-window="1">
        <div class="ticker-track">
          ${repeat(
    items,
    (item) => item.key,
    (item) => html`<span
              class="ticker-line ${item.index === idx ? 'active' : ''}"
              data-index=${item.index}
              data-text=${item.text}
              style=${item.index === idx ? `--kp:${kp.toFixed(3)}` : nothing}
            >${item.text}</span><span class="ticker-gap" aria-hidden="true"></span>`,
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
            class="lyric-line ${index === active ? 'active' : ''} ${index < active ? 'past' : ''}"
            data-text=${index === active ? line.text : nothing}
            style=${index === active ? `--kp:${kp.toFixed(3)}` : nothing}
          >
            ${line.text}
          </div>`,
  )}
      </div>
    </div>`;
  }

  /**
   * 当前行已唱进度 0~1：同步歌词按「本行开始 → 下一行开始」插值；
   * 未同步歌词按播放总进度均分到各行。用于歌词渐变填色与滚动带位移。
   */
  _lineProgress(active) {
    const lyr = this.playback.lyrics;
    if (!lyr || !lyr.lines || !lyr.lines.length || active < 0) return 0;
    const time = this.playback.currentTime || 0;
    const effective = lyr.synced ? time + 0.15 : time;
    let start = 0;
    let end = 1;
    if (lyr.synced) {
      start = lyr.lines[active]?.time || 0;
      const next = lyr.lines[active + 1];
      if (next) {
        end = next.time;
      } else {
        const duration = this.playback.duration || 0;
        end = duration > start ? duration : start + 1;
      }
    } else {
      const duration = this.playback.duration || 0;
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
    return Math.max(0, Math.min(1, (effective - start) / span));
  }

  _lyricIndex() {
    const lyr = this.playback.lyrics;
    if (!lyr || lyr.status !== 'ready' || !lyr.lines || lyr.lines.length === 0) return -1;
    const time = this.playback.currentTime || 0;
    if (lyr.synced) {
      let active = -1;
      for (let i = 0; i < lyr.lines.length; i += 1) {
        if (lyr.lines[i].time <= time + 0.15) active = i;
        else break;
      }
      return active;
    }
    const duration = this.playback.duration || 0;
    if (duration > 0) {
      const ratio = Math.max(0, Math.min(0.9999, time / duration));
      return Math.floor(ratio * lyr.lines.length);
    }
    return -1;
  }

  /**
   * 歌词逐句单行显示：若当前窗口内某一句超过歌词区宽度，等比缩小字号，保证整句在一行内显示完。
   * 只测量当前显示窗口内的行（2×4 为当前行 + 下一行；4×4 为当前行前后各两行），
   * 避免曲库里个别超长句把整首歌的歌词字号都拖小。
   */
  _fitLyrics() {
    const root = this.renderRoot || this.shadowRoot;
    const boxes = root?.querySelectorAll('.lyrics.preview:not(.ticker)');
    if (!boxes || !boxes.length) return;
    boxes.forEach((box) => {
      box.style.fontSize = '';
      const inner = box.querySelector('.lyrics-inner');
      const avail = box.clientWidth;
      if (!inner || !avail) return;
      const lines = [...inner.querySelectorAll('.lyric-line')];
      if (!lines.length) return;
      let scope = lines;
      const activeEl = inner.querySelector('.lyric-line.active');
      if (box.dataset.window === '2') {
        const idx = activeEl ? lines.indexOf(activeEl) : 0;
        scope = lines.slice(Math.max(0, idx), Math.max(0, idx) + 2);
      } else if (activeEl) {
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
    const songId = this.playback.lyrics?.songId || '';
    if (active === this._lastLyricIndex && songId === this._lastLyricSong) return;
    this._lastLyricIndex = active;
    this._lastLyricSong = songId;
    const root = this.renderRoot || this.shadowRoot;
    const box = root?.querySelector('.lyrics');
    if (!box) return;
    if (box.dataset.window === '1') return;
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

  updated(changedProperties) {
    // 必须调用父类：SDK 在 updated 中对比 spCtx 并触发
    // onWidgetInfoChanged / onDarkModeChanged / onLanguageChanged
    super.updated(changedProperties);
    this._fitLyrics();
    this._syncLyricScroll();
    this._syncTimerPopover();
    this._ensureTicker();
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
    const lyr = this.playback.lyrics;
    if (!box || !track || !lyr || lyr.status !== 'ready' || !lyr.lines || lyr.lines.length === 0) {
      return false;
    }
    if (!track.clientWidth) return false;
    const active = Math.max(0, this._lyricIndex());
    const line = track.querySelector(`.ticker-line[data-index="${active}"]`);
    if (!line) return false;
    const next = track.querySelector(`.ticker-line[data-index="${active + 1}"]`);
    const progress = this._lineProgress(active);
    // 当前句渐变填色随播放进度从左到右点亮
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

  _ensureTicker() {
    if (this._size !== '1xfull') return;
    if (!this._updateTicker()) return;
    if (this._tickerRaf || !this.playback.playing) return;
    const step = () => {
      this._tickerRaf = 0;
      if (!this._updateTicker()) return;
      if (this.playback.playing) this._tickerRaf = requestAnimationFrame(step);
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
  _artZone(size) {
    const circular = this._artStyle !== 'square';
    const starred = Boolean(this._song?.starred);
    const favTitle = this.t(starred ? 'WIDGET_FAVORITE_REMOVE' : 'WIDGET_FAVORITE_ADD');
    return html`<div class="art-zone">
      <div class="art-stage ${circular ? 'circular' : 'square'}">
        <div
          class="art-hit ${starred ? 'starred' : ''}"
          role="button"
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
          <span class="fav-badge ${starred ? 'starred' : ''} ${this._favPending ? 'pending' : ''}" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>
          </span>
        </div>
        ${this._trackToggle()}
      </div>
    </div>`;
  }

  _cardClass(size, extra = '') {
    return `card size-${size} style-${this._artStyle} ${this.tracklistOpen ? 'tracklist-open' : ''} ${this.timerMenuOpen ? 'timer-open' : ''} ${extra}`;
  }

  _meta(variant = '') {
    const song = this._song;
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
      <div class="title ${big ? 'big' : ''}" title=${song.title || ''}>
        ${song.title || '-'}
      </div>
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
    // 1×full 通栏：左侧独立正方形封面；右侧上方单行歌曲信息，下方单行自右向左滚动歌词
    const showLyrics = this.display.showLyrics && LYRICS_SIZES.has('1xfull');
    return html`<div class="${this._cardClass('1xfull')}" @click=${this._handleCardClick}>
      <div class="glass"></div>
      ${this._openMainButton()} ${this._timerChip()}
      <div class="body full-body">
        ${this._artZone(200)}
        <div class="full-side">
          ${this._meta('full')}
          ${showLyrics ? this._lyricsBlock() : nothing}
        </div>
      </div>
      ${this._controlsLayer()}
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
      ${this._controlsLayer(true)}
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

    return html`<div class="widget ${dark}">
      ${content}
      ${this.favToast ? html`<div class="fav-toast" role="status">${this.favToast}</div>` : nothing}
      ${this._timerPopover()}
    </div>`;
  }

  onDisconnected() {
    if (this._unsubscribe) {
      player.unsubscribe(this._unsubscribe);
      this._unsubscribe = null;
    }
    if (this._tickerRaf) {
      cancelAnimationFrame(this._tickerRaf);
      this._tickerRaf = 0;
    }
    this._unbindTimerDismiss();
    if (this._favToastTimer) {
      clearTimeout(this._favToastTimer);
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
    /* 1×full：左侧独立正方形封面，右侧歌曲信息行 + 歌词区上下居中 */
    .full-body {
      flex-direction: row;
      align-items: stretch;
      gap: 12px;
    }
    .full-body .art-zone {
      height: 100%;
      width: 100cqh;
      flex: 0 0 100cqh;
    }
    .full-side {
      flex: 1;
      min-width: 0;
      height: 100%;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 2px;
      padding: 0;
    }
    /* 歌曲信息占据右侧上半区、歌词带占据下半区并延伸到卡片右端 */
    .full-side .lyrics {
      margin: 0;
      flex: none;
      align-self: stretch;
    }
    .full-side .lyrics.ticker {
      margin-left: -12px;
      margin-right: -10px;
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
    /* 2×4：歌名信息靠上，歌词区靠下并与信息留出空隙（见 .size-2x4 .lyrics 的 margin-top:auto） */
    .size-2x4 .side {
      justify-content: flex-start;
      gap: clamp(12px, 5cqh, 26px);
      padding: 10px 18px 10px 0;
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
    /* 2×4：整体字号加大 */
    .size-2x4 .title.big {
      font-size: 25px;
      font-size: clamp(21px, 12.5cqh, 27px);
      line-height: 1.25;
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
    .fav-badge {
      position: absolute;
      right: 4px;
      bottom: 4px;
      z-index: 3;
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
      bottom: 2px;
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
      color: rgba(255, 255, 255, 0.62);
      width: 100%;
      height: 100%;
    }
    .cover-placeholder svg {
      width: 42%;
      height: 42%;
      max-width: 44px;
      max-height: 44px;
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
      background: linear-gradient(135deg, #3b4a6b, #5b4a86);
    }
    .artwork.vinyl .vinyl-fallback.show {
      display: flex;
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
      /* 底色取应用图标自身的渐变紫，与放大后的图标无缝衔接 */
      background: linear-gradient(135deg, #cc74fe 0%, #a46ef7 52%, #876cf2 100%);
    }
    .artwork.disc .disc-center::after {
      content: '';
      position: absolute;
      inset: 0;
      border-radius: 50%;
      pointer-events: none;
      box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.32), inset 0 1px 5px rgba(30, 10, 60, 0.28);
    }
    .artwork.disc .disc-logo {
      width: 100%;
      height: 100%;
      display: block;
      object-fit: cover;
      /* 应用图标四周有透明留白（圆角方形约占 184/240）：放大到 136% 让渐变紫完整铺满中心圆，
         透明圆角与白色边角都会被圆形裁切掉，避免出现“圆里套方形” */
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
    .card:hover .controls-layer,
    .card.timer-open .controls-layer,
    .controls-layer:focus-within {
      opacity: 1;
      transform: none;
      pointer-events: auto;
    }
    /* 桌面端悬停时：被控制条覆盖的标题/歌手与 2x4 歌词一并淡出，避免文字被渐变边缘截断 */
    @media (hover: hover) {
      .card:hover .standard-body .meta,
      .card:hover .compact-body .meta {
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
      .card .standard-body .meta,
      .card .compact-body .meta {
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
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.55);
      will-change: transform;
      transform: translate3d(0, 0, 0);
    }
    .ticker-line {
      position: relative;
      flex: none;
      white-space: nowrap;
      color: rgba(255, 255, 255, 0.32);
      transition: color 0.22s ease, text-shadow 0.22s ease;
    }
    .ticker-line.active {
      color: rgba(255, 255, 255, 0.72);
      text-shadow: 0 1px 4px rgba(0, 0, 0, 0.6);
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
    /* 2×4：歌词字号加大并贴底放置；超长句由 _fitLyrics 按当前显示的两行单独适配 */
    .size-2x4 .lyrics {
      margin-top: auto;
      font-size: clamp(22px, 14cqh, 32px);
    }
    /* 4×4：按歌词区宽度限定基准字号（16 个汉字可在同一行显示），并配合 _fitLyrics 兜底不换行 */
    .size-4x4 .lyrics {
      font-size: clamp(16px, calc(100cqw / 17), 31px);
    }
    .size-4x4 .lyric-line {
      text-align: center;
    }
    .size-1xfull .lyrics {
      font-size: clamp(14px, 28cqh, 40px);
      line-height: 1.18;
    }
    .size-1xfull .ticker-track {
      line-height: 1.18;
      font-weight: 700;
    }
    .lyrics.empty {
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      color: rgba(255, 255, 255, 0.55);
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
      color: rgba(255, 255, 255, 0.5);
      text-align: left;
      white-space: nowrap;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.4);
      transition: color 0.2s ease, transform 0.2s ease;
      transform-origin: left center;
    }
    .lyric-line.past {
      color: rgba(255, 255, 255, 0.34);
    }
    .lyric-line.active {
      color: rgba(255, 255, 255, 0.82);
      font-weight: 600;
      transform: scale(1.04);
    }
    .lyrics.preview .lyric-line.active {
      transform: none;
    }
    /* 当前行「卡拉 OK」变色填充：已唱部分按 --kp（0~1）从左到右显示渐变色，未唱部分保持半透明底色 */
    .lyric-line.active::after,
    .ticker-line.active::after {
      content: attr(data-text);
      position: absolute;
      left: 0;
      top: 0;
      width: 100%;
      pointer-events: none;
      white-space: inherit;
      font-weight: inherit;
      letter-spacing: inherit;
      text-align: inherit;
      line-height: inherit;
      background: linear-gradient(90deg, #67e8f9 0%, #818cf8 46%, #e879f9 100%);
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
      -webkit-text-fill-color: transparent;
      text-shadow: none;
      clip-path: inset(0 calc((1 - var(--kp, 1)) * 100%) 0 0);
      transition: clip-path 0.3s linear;
    }
    .ticker-line.active::after {
      transition: none;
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
