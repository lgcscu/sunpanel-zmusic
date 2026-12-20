import { SunPanelWidgetElement } from '@sun-panel/micro-app';
import { html, css, nothing } from 'lit';
import * as player from '../lib/player.js';
import { formatDuration } from '../lib/subsonic.js';

const MUSIC_ICON = html`
  <svg viewBox="0 0 24 24" width="48" height="48" aria-hidden="true">
    <path
      fill="currentColor"
      d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6zm2 14a2 2 0 1 1-2-2 2 2 0 0 1 2 2z"
    />
  </svg>
`;

export class Widget extends SunPanelWidgetElement {
  static properties = {
    spCtx: { type: Object, attribute: false },
    playback: { type: Object, attribute: false },
    display: { type: Object, attribute: false },
  };

  constructor() {
    super();
    this.playback = player.getState();
    this.display = { showCover: true, showControls: true, autoOpen: false };
    this._unsubscribe = null;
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
    this.display = {
      showCover: config.showCover ?? true,
      showControls: config.showControls ?? true,
      autoOpen: config.autoOpen ?? false,
    };
  }

  get _configured() {
    return Boolean(this.playback.config && this.playback.config.apiBase);
  }

  get _song() {
    return this.playback.index >= 0 ? this.playback.queue[this.playback.index] : null;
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

  _cover(size, extraClass = '') {
    const url = player.currentCoverUrl(size);
    if (!this.display.showCover || !url) {
      return html`<div class="cover-placeholder ${extraClass}">${MUSIC_ICON}</div>`;
    }
    return html`<img
      class="cover ${extraClass}"
      src=${url}
      alt=""
      loading="lazy"
      @error=${(event) => {
    event.target.style.display = 'none';
    event.target.nextElementSibling?.classList.remove('hidden');
  }}
    /><div class="cover-placeholder ${extraClass} hidden">${MUSIC_ICON}</div>`;
  }

  _controls(compact = false) {
    if (!this.display.showControls) return nothing;
    return html`
      <div class="controls ${compact ? 'compact' : ''}">
        <button class="ctrl" title=${this.t('WIDGET_PREV')} @click=${() => player.goTo(-1)}>
          <svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" /></svg>
        </button>
        <button
          class="ctrl primary"
          title=${this.playback.playing ? this.t('WIDGET_PAUSE') : this.t('WIDGET_PLAY')}
          @click=${() => player.togglePlay()}
        >
          ${this.playback.playing
    ? html`<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zm6 0h4v14h-4z" /></svg>`
    : html`<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>`}
        </button>
        <button class="ctrl" title=${this.t('WIDGET_NEXT')} @click=${() => player.goTo(1)}>
          <svg viewBox="0 0 24 24"><path d="M16 6h2v12h-2zM6 6l8.5 6L6 18z" /></svg>
        </button>
      </div>
    `;
  }

  _progress() {
    const duration = this.playback.duration || 0;
    const current = this.playback.currentTime || 0;
    return html`
      <div class="progress-row">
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
      </div>
    `;
  }

  _setupHint() {
    return html`
      <div class="setup">
        <div class="setup-icon">${MUSIC_ICON}</div>
        <div class="setup-title">${this.t('WIDGET_NOT_CONFIGURED')}</div>
        <button class="setup-btn" @click=${this._openSettings}>${this.t('WIDGET_BTN_SETUP')}</button>
      </div>
    `;
  }

  _emptyHint() {
    return html`
      <div class="empty">
        <div class="setup-icon">${MUSIC_ICON}</div>
        <span>${this.t('WIDGET_NO_SONG')}</span>
        <button class="text-btn" @click=${this._openMain}>${this.t('WIDGET_OPEN')}</button>
      </div>
    `;
  }

  render1x1() {
    if (!this._configured) return this._setupHint();
    if (!this._song) return this._emptyHint();
    return html`
      <div class="mini" @click=${this._handleCardClick}>
        <div class="mini-cover">${this._cover(160)}</div>
        <button
          class="mini-play"
          title=${this.playback.playing ? this.t('WIDGET_PAUSE') : this.t('WIDGET_PLAY')}
          @click=${(event) => {
    event.stopPropagation();
    player.togglePlay();
  }}
        >
          ${this.playback.playing
    ? html`<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zm6 0h4v14h-4z" /></svg>`
    : html`<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>`}
        </button>
      </div>
    `;
  }

  render1x2() {
    return this.renderCompact('vertical');
  }

  render2x1() {
    return this.renderCompact('horizontal');
  }

  renderCompact(layout) {
    if (!this._configured) return this._setupHint();
    if (!this._song) return this._emptyHint();
    const song = this._song;
    return html`
      <div class="compact-layout ${layout}" @click=${this._handleCardClick}>
        ${this._cover(200, 'small')}
        <div class="compact-info">
          <div class="title" title=${song.title || ''}>${song.title || '-'}</div>
          <div class="artist" title=${song.artist || ''}>${song.artist || '-'}</div>
          ${this._controls(true)}
        </div>
      </div>
    `;
  }

  render2x2() {
    if (!this._configured) return this._setupHint();
    if (!this._song) return this._emptyHint();
    const song = this._song;
    return html`
      <div class="standard" @click=${this._handleCardClick}>
        ${this._cover(320)}
        <div class="standard-info">
          <div class="title" title=${song.title || ''}>${song.title || '-'}</div>
          <div class="artist" title=${song.artist || ''}>${song.artist || '-'}</div>
          ${this._progress()} ${this._controls()}
        </div>
      </div>
    `;
  }

  render2x4() {
    return this.renderLarge();
  }

  render4x4() {
    return this.renderLarge();
  }

  render1xfull() {
    return this.renderCompact('horizontal');
  }

  renderLarge() {
    if (!this._configured) return this._setupHint();
    if (!this._song) return this._emptyHint();
    const song = this._song;
    return html`
      <div class="large" @click=${this._handleCardClick}>
        ${this._cover(500, 'large')}
        <div class="large-info">
          <div class="eyebrow">${this.t('APP_NAME')}</div>
          <div class="title big" title=${song.title || ''}>${song.title || '-'}</div>
          <div class="artist" title=${song.artist || ''}>${song.artist || '-'}</div>
          <div class="album" title=${song.album || ''}>${song.album || ''}</div>
          ${this._progress()}
          <div class="large-bottom">
            ${this._controls()}
            <button class="text-btn" @click=${(event) => {
    event.stopPropagation();
    this._openMain();
  }}>
              ${this.t('WIDGET_OPEN')}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  render() {
    const size = this.spCtx?.widgetInfo?.gridSize || '2x2';
    const dark = this.spCtx?.darkMode ? 'dark' : '';
    return html`
      <div class="widget ${dark}">
        ${size === '1x1' ? this.render1x1() : nothing}
        ${size === '1x2' ? this.render1x2() : nothing}
        ${size === '2x1' ? this.render2x1() : nothing}
        ${size === '2x2' ? this.render2x2() : nothing}
        ${size === '2x4' ? this.render2x4() : nothing}
        ${size === '4x4' ? this.render4x4() : nothing}
        ${size === '1xfull' ? this.render1xfull() : nothing}
      </div>
    `;
  }

  onDisconnected() {
    if (this._unsubscribe) {
      player.unsubscribe(this._unsubscribe);
      this._unsubscribe = null;
    }
  }

  static styles = css`
    :host {
      display: block;
      width: 100%;
      height: 100%;
    }
    .widget {
      width: 100%;
      height: 100%;
      box-sizing: border-box;
      overflow: hidden;
      color: #1f2937;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', sans-serif;
    }
    .widget.dark {
      color: #e8eaed;
    }
    .cover,
    .cover-placeholder {
      object-fit: cover;
      border-radius: 10px;
      background: linear-gradient(135deg, #dbeafe, #ede9fe);
      flex-shrink: 0;
    }
    .dark .cover,
    .dark .cover-placeholder {
      background: linear-gradient(135deg, #2b3a55, #3b2f5e);
    }
    .cover-placeholder {
      display: flex;
      align-items: center;
      justify-content: center;
      color: rgba(59, 130, 246, 0.55);
    }
    .dark .cover-placeholder {
      color: rgba(147, 197, 253, 0.5);
    }
    .cover-placeholder.hidden {
      display: none;
    }
    .title {
      font-size: 14px;
      font-weight: 600;
      line-height: 1.35;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .title.big {
      font-size: 20px;
    }
    .artist,
    .album {
      font-size: 12px;
      opacity: 0.7;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .eyebrow {
      font-size: 11px;
      letter-spacing: 2px;
      opacity: 0.5;
      text-transform: uppercase;
    }
    .controls {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .ctrl {
      width: 32px;
      height: 32px;
      border: none;
      border-radius: 50%;
      background: rgba(59, 130, 246, 0.1);
      color: #2563eb;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      transition: background 0.15s ease, transform 0.15s ease;
    }
    .dark .ctrl {
      background: rgba(96, 165, 250, 0.15);
      color: #93c5fd;
    }
    .ctrl:hover {
      background: rgba(59, 130, 246, 0.22);
      transform: translateY(-1px);
    }
    .ctrl.primary {
      width: 38px;
      height: 38px;
      background: #2563eb;
      color: #fff;
    }
    .dark .ctrl.primary {
      background: #3b82f6;
    }
    .ctrl svg {
      width: 18px;
      height: 18px;
      fill: currentColor;
    }
    .ctrl.compact {
      width: 26px;
      height: 26px;
    }
    .ctrl.compact.primary {
      width: 30px;
      height: 30px;
    }
    .ctrl.compact svg {
      width: 14px;
      height: 14px;
    }
    .progress-row {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 10px;
      opacity: 0.75;
    }
    .progress {
      flex: 1;
      min-width: 0;
      height: 4px;
      accent-color: #2563eb;
      cursor: pointer;
    }
    .mini,
    .compact-layout,
    .standard,
    .large {
      width: 100%;
      height: 100%;
      box-sizing: border-box;
      overflow: hidden;
    }
    .mini {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .mini-cover {
      width: 78%;
      aspect-ratio: 1;
      max-height: 78%;
    }
    .mini-cover .cover,
    .mini-cover .cover-placeholder {
      width: 100%;
      height: 100%;
    }
    .mini-play {
      position: absolute;
      right: 8px;
      bottom: 8px;
      width: 34px;
      height: 34px;
      border: none;
      border-radius: 50%;
      background: rgba(37, 99, 235, 0.92);
      color: #fff;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
    }
    .mini-play svg {
      width: 18px;
      height: 18px;
      fill: currentColor;
    }
    .compact-layout {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px;
    }
    .compact-layout.vertical {
      flex-direction: column;
      justify-content: center;
      text-align: center;
    }
    .compact-layout.vertical .cover-placeholder.small,
    .compact-layout.vertical .cover.small {
      width: 72px;
      height: 72px;
    }
    .compact-layout.horizontal .cover-placeholder.small,
    .compact-layout.horizontal .cover.small {
      width: 62px;
      height: 62px;
    }
    .compact-info {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .compact-layout.vertical .controls {
      justify-content: center;
    }
    .standard {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px;
    }
    .standard > .cover,
    .standard > .cover-placeholder {
      width: 100%;
      flex: 1;
      min-height: 0;
    }
    .standard-info {
      display: flex;
      flex-direction: column;
      gap: 6px;
      flex-shrink: 0;
    }
    .large {
      display: flex;
      align-items: center;
      gap: 16px;
      padding: 14px;
    }
    .large > .cover,
    .large > .cover-placeholder {
      width: 42%;
      max-width: 220px;
      height: 80%;
    }
    .large-info {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .large-bottom {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .text-btn {
      border: none;
      background: transparent;
      color: #2563eb;
      font-size: 12px;
      cursor: pointer;
      padding: 4px;
    }
    .dark .text-btn {
      color: #93c5fd;
    }
    .setup,
    .empty {
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      text-align: center;
      padding: 10px;
      box-sizing: border-box;
      font-size: 12px;
    }
    .setup-icon {
      color: #60a5fa;
      opacity: 0.8;
    }
    .setup-icon svg {
      width: 36px;
      height: 36px;
      fill: currentColor;
    }
    .setup-title {
      font-weight: 600;
    }
    .setup-btn {
      border: none;
      background: #2563eb;
      color: #fff;
      border-radius: 6px;
      padding: 6px 14px;
      font-size: 12px;
      cursor: pointer;
    }
    @media (max-width: 520px) {
      .large {
        gap: 10px;
        padding: 10px;
      }
      .large > .cover,
      .large > .cover-placeholder {
        width: 34%;
      }
    }
  `;
}
