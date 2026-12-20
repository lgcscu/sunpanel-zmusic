import { SunPanelPageElement } from '@sun-panel/micro-app';
import { html, nothing } from 'lit';
import * as player from '../lib/player.js';
import { subsonicCall, getCoverUrl, asArray, formatDuration } from '../lib/subsonic.js';

const TABS = [
  { key: 'newest', label: 'MAIN_TAB_NEWEST' },
  { key: 'albums', label: 'MAIN_TAB_ALBUMS' },
  { key: 'artists', label: 'MAIN_TAB_ARTISTS' },
  { key: 'playlists', label: 'MAIN_TAB_PLAYLISTS' },
  { key: 'search', label: 'MAIN_TAB_SEARCH' },
];

export class MainPage extends SunPanelPageElement {
  static properties = {
    spCtx: { type: Object, attribute: false },
    playback: { type: Object, attribute: false },
    tab: { type: String, attribute: false },
    view: { type: String, attribute: false },
    albums: { type: Array, attribute: false },
    artists: { type: Array, attribute: false },
    playlists: { type: Array, attribute: false },
    songs: { type: Array, attribute: false },
    detail: { type: Object, attribute: false },
    searchResult: { type: Object, attribute: false },
    query: { type: String, attribute: false },
    loading: { type: Boolean, attribute: false },
    error: { type: String, attribute: false },
  };

  constructor() {
    super();
    this.playback = player.getState();
    this.tab = 'newest';
    this.view = 'browse';
    this.albums = [];
    this.artists = [];
    this.playlists = [];
    this.songs = [];
    this.detail = null;
    this.searchResult = null;
    this.query = '';
    this.loading = false;
    this.error = '';
    this._unsubscribe = null;
  }

  onInitialized() {
    this._unsubscribe = player.subscribe((snapshot) => {
      this.playback = snapshot;
    });
    player.initPlayer(this.spCtx?.api).then(() => {
      this.loadTab(this.tab);
    }).catch((error) => {
      this.error = error?.message || String(error);
    });
  }

  _config() {
    return this.playback.config;
  }

  async _call(method, params = {}) {
    const response = await subsonicCall(this.spCtx.api, this._config(), method, params);
    return response;
  }

  async loadTab(tab) {
    this.tab = tab;
    this.view = 'browse';
    this.detail = null;
    this.error = '';
    this.loading = true;
    this.requestUpdate();
    try {
      if (!this._config() || !this._config().apiBase) {
        this.error = this.t('MAIN_NOT_CONFIGURED');
        return;
      }
      if (tab === 'newest') {
        const result = await this._call('getAlbumList2', { type: 'newest', size: 40, offset: 0 });
        this.albums = asArray(result.albumList2?.album);
      } else if (tab === 'albums') {
        const result = await this._call('getAlbumList2', {
          type: 'alphabeticalByName',
          size: 200,
          offset: 0,
        });
        this.albums = asArray(result.albumList2?.album);
      } else if (tab === 'artists') {
        const result = await this._call('getArtists');
        this.artists = asArray(result.artists?.index).flatMap((index) => asArray(index.artist));
      } else if (tab === 'playlists') {
        const result = await this._call('getPlaylists');
        this.playlists = asArray(result.playlists?.playlist);
      } else if (tab === 'search') {
        await this._search();
      }
    } catch (error) {
      this.error = `${this.t('MAIN_ERROR_PREFIX')}${error?.message || String(error)}`;
    } finally {
      this.loading = false;
      this.requestUpdate();
    }
  }

  async _search() {
    if (!this.query.trim()) {
      this.searchResult = null;
      return;
    }
    const response = await this._call('search3', {
      query: this.query.trim(),
      artistCount: 30,
      albumCount: 40,
      songCount: 60,
    });
    this.searchResult = {
      songs: asArray(response.searchResult3?.song),
      albums: asArray(response.searchResult3?.album),
      artists: asArray(response.searchResult3?.artist),
    };
  }

  _cover(id, size = 200) {
    if (!id || !this._config()) return '';
    return getCoverUrl(this._config(), id, size);
  }

  async openAlbum(id) {
    this.loading = true;
    this.error = '';
    this.requestUpdate();
    try {
      const result = await this._call('getAlbum', { id });
      const album = result.album || {};
      this.detail = {
        title: album.name || this.t('MAIN_SECTION_ALBUMS'),
        subtitle: [album.artist, album.year].filter(Boolean).join(' · '),
        coverArt: album.coverArt,
        songs: asArray(album.song),
      };
      this.view = 'detail';
    } catch (error) {
      this.error = `${this.t('MAIN_ERROR_PREFIX')}${error?.message || String(error)}`;
    } finally {
      this.loading = false;
      this.requestUpdate();
    }
  }

  async openPlaylist(id) {
    this.loading = true;
    this.error = '';
    this.requestUpdate();
    try {
      const result = await this._call('getPlaylist', { id });
      const playlist = result.playlist || {};
      this.detail = {
        title: playlist.name || this.t('MAIN_SECTION_PLAYLISTS'),
        subtitle: `${playlist.songCount || 0} ${this.t('MAIN_TRACK_COUNT')}`,
        coverArt: null,
        songs: asArray(playlist.entry),
      };
      this.view = 'detail';
    } catch (error) {
      this.error = `${this.t('MAIN_ERROR_PREFIX')}${error?.message || String(error)}`;
    } finally {
      this.loading = false;
      this.requestUpdate();
    }
  }

  async openArtist(id, name) {
    this.loading = true;
    this.error = '';
    this.requestUpdate();
    try {
      const result = await this._call('getArtist', { id });
      this.detail = {
        title: result.artist?.name || name || this.t('MAIN_SECTION_ARTISTS'),
        subtitle: '',
        coverArt: null,
        songs: [],
      };
      this.albums = asArray(result.artist?.album);
      this.view = 'artist';
    } catch (error) {
      this.error = `${this.t('MAIN_ERROR_PREFIX')}${error?.message || String(error)}`;
    } finally {
      this.loading = false;
      this.requestUpdate();
    }
  }

  _listFor(_song) {
    if (this.view === 'detail' && this.detail) return this.detail.songs;
    if (this.tab === 'search' && this.searchResult) return this.searchResult.songs;
    return this.songs;
  }

  _playSong(song) {
    const list = this._listFor(song);
    const index = list.findIndex((item) => item.id === song.id);
    player.playQueue(list, Math.max(0, index));
  }

  _playAll() {
    const list = this.view === 'detail' && this.detail ? this.detail.songs : this.songs;
    if (list.length > 0) player.playQueue(list, 0);
  }

  _enqueueAll() {
    const list = this.view === 'detail' && this.detail ? this.detail.songs : this.songs;
    player.enqueue(list);
  }

  _openSettings() {
    this.spCtx?.api?.window?.open({
      componentName: 'zmusic-config',
      title: this.t('CFG_TITLE_EDIT'),
    });
  }

  _albumGrid(albums) {
    if (!albums || albums.length === 0) return html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`;
    return html`
      <div class="album-grid">
        ${albums.map((album) => {
    const cover = this._cover(album.coverArt, 240);
    return html`
            <button class="album-card" @click=${() => this.openAlbum(album.id)}>
              <div class="album-cover">
                ${cover
    ? html`<img src=${cover} alt="" loading="lazy" />`
    : html`<div class="no-cover">♫</div>`}
              </div>
              <div class="album-name" title=${album.name || ''}>${album.name || '-'}</div>
              <div class="album-meta" title=${album.artist || ''}>
                ${album.artist || '-'}${album.year ? ` · ${album.year}` : ''}
              </div>
            </button>
          `;
  })}
      </div>
    `;
  }

  _artistGrid(artists) {
    if (!artists || artists.length === 0) return html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`;
    return html`
      <div class="artist-grid">
        ${artists.map(
    (artist) => html`
            <button class="artist-card" @click=${() => this.openArtist(artist.id, artist.name)}>
              <div class="artist-avatar">${(artist.name || '?').slice(0, 1)}</div>
              <div class="album-name" title=${artist.name || ''}>${artist.name || '-'}</div>
              <div class="album-meta">${artist.albumCount || 0} ${this.t('MAIN_SECTION_ALBUMS')}</div>
            </button>
          `,
  )}
      </div>
    `;
  }

  _trackList(songs, options = {}) {
    if (!songs || songs.length === 0) {
      return options.allowEmpty ? nothing : html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`;
    }
    return html`
      <div class="track-list">
        ${songs.map(
    (song, index) => html`
            <div class="track-row">
              <span class="track-index">${index + 1}</span>
              <button
                class="track-main"
                title=${song.title || ''}
                @click=${() => this._playSong(song)}
              >
                <span class="track-title">${song.title || song.path || '-'}</span>
                <span class="track-sub">${song.artist || '-'}${song.album ? ` · ${song.album}` : ''}</span>
              </button>
              <span class="track-duration">${formatDuration(song.duration)}</span>
              <button class="row-btn" title=${this.t('MAIN_ADD_QUEUE')} @click=${() => player.enqueue([song])}>
                +
              </button>
            </div>
          `,
  )}
      </div>
    `;
  }

  _renderContent() {
    if (this.error) {
      return html`
        <div class="error-box">
          <div>${this.error}</div>
          <button class="primary small" @click=${this._openSettings}>${this.t('MAIN_GO_SETTINGS')}</button>
        </div>
      `;
    }
    if (this.loading) return html`<div class="empty">${this.t('MAIN_LOADING')}</div>`;

    if (this.view === 'artist') {
      return html`
        <div class="detail-header">
          <button class="back" @click=${() => this.loadTab('artists')}>←</button>
          <h2>${this.detail?.title || ''}</h2>
        </div>
        ${this._albumGrid(this.albums)}
      `;
    }

    if (this.view === 'detail') {
      const detail = this.detail || {};
      return html`
        <div class="detail-header">
          <button class="back" @click=${() => this.loadTab(this.tab)}>←</button>
          <div class="detail-cover">
            ${detail.coverArt
    ? html`<img src=${this._cover(detail.coverArt, 240)} alt="" />`
    : html`<div class="no-cover">♫</div>`}
          </div>
          <div class="detail-title">
            <h2>${detail.title || ''}</h2>
            <div class="album-meta">${detail.subtitle || ''}</div>
          </div>
          <div class="detail-actions">
            <button class="primary small" @click=${this._playAll}>${this.t('MAIN_PLAY_ALL')}</button>
            <button class="small" @click=${this._enqueueAll}>${this.t('MAIN_ADD_QUEUE')}</button>
          </div>
        </div>
        ${this._trackList(detail.songs)}
      `;
    }

    if (this.tab === 'newest' || this.tab === 'albums') return this._albumGrid(this.albums);
    if (this.tab === 'artists') return this._artistGrid(this.artists);
    if (this.tab === 'playlists') {
      if (this.playlists.length === 0) return html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`;
      return html`
        <div class="playlist-grid">
          ${this.playlists.map(
    (playlist) => html`
              <button class="playlist-card" @click=${() => this.openPlaylist(playlist.id)}>
                <span class="playlist-icon">♫</span>
                <span class="playlist-name">${playlist.name || '-'}</span>
                <span class="album-meta">${playlist.songCount || 0} ${this.t('MAIN_TRACK_COUNT')}</span>
              </button>
            `,
  )}
        </div>
      `;
    }
    if (this.tab === 'search') {
      if (!this.searchResult) return html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`;
      return html`
        ${this.searchResult.albums.length
    ? html`<h3>${this.t('MAIN_SECTION_ALBUMS')}</h3>${this._albumGrid(this.searchResult.albums)}`
    : nothing}
        ${this.searchResult.artists.length
    ? html`<h3>${this.t('MAIN_SECTION_ARTISTS')}</h3>${this._artistGrid(this.searchResult.artists)}`
    : nothing}
        ${this.searchResult.songs.length
    ? html`<h3>${this.t('MAIN_SECTION_TRACKS')}</h3>${this._trackList(this.searchResult.songs)}`
    : nothing}
        ${this.searchResult.albums.length + this.searchResult.artists.length + this.searchResult.songs.length === 0
    ? html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`
    : nothing}
      `;
    }
    return nothing;
  }

  _playerBar() {
    const song = this.playback.index >= 0 ? this.playback.queue[this.playback.index] : null;
    const cover = player.currentCoverUrl(120);
    const duration = this.playback.duration || (song ? song.duration : 0) || 0;
    return html`
      <div class="player-bar">
        <div class="player-song">
          ${cover ? html`<img src=${cover} alt="" />` : html`<div class="no-cover small">♫</div>`}
          <div class="player-info">
            <div class="track-title">${song?.title || this.t('WIDGET_NO_SONG')}</div>
            <div class="track-sub">${song?.artist || ''}</div>
          </div>
        </div>
        <div class="player-center">
          <div class="player-controls">
            <button class="round" title=${this.t('SHUFFLE')} @click=${() => player.toggleShuffle()}>
              ${this.playback.shuffle ? '⇄' : '⇆'}
            </button>
            <button class="round" title=${this.t('WIDGET_PREV')} @click=${() => player.goTo(-1)}>⏮</button>
            <button class="round primary" title=${this.t('WIDGET_PLAY')} @click=${() => player.togglePlay()}>
              ${this.playback.playing ? '❚❚' : '▶'}
            </button>
            <button class="round" title=${this.t('WIDGET_NEXT')} @click=${() => player.goTo(1)}>⏭</button>
            <button class="round" title=${this.t('REPEAT_OFF')} @click=${() => player.toggleRepeat()}>
              ${this.playback.repeat === 'one' ? '🔂' : this.playback.repeat === 'all' ? '🔁' : '↻'}
            </button>
          </div>
          <div class="player-progress">
            <span>${formatDuration(this.playback.currentTime)}</span>
            <input
              type="range"
              min="0"
              max=${duration || 1}
              step="1"
              .value=${this.playback.currentTime || 0}
              @input=${(event) => player.seek(Number(event.target.value))}
            />
            <span>${formatDuration(duration)}</span>
          </div>
        </div>
        <div class="player-volume">
          <span>🔊</span>
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            .value=${this.playback.volume}
            @input=${(event) => player.setVolume(event.target.value)}
          />
        </div>
      </div>
    `;
  }

  render() {
    const dark = this.spCtx?.darkMode ? 'dark' : '';
    return html`
      <div class="page ${dark}">
        <style>
          .page {
            --fg: #1f2937;
            --muted: #6b7280;
            --line: rgba(0, 0, 0, 0.09);
            --panel: rgba(255, 255, 255, 0.78);
            --chip: rgba(255, 255, 255, 0.7);
            color: var(--fg);
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', sans-serif;
            height: 100%;
            box-sizing: border-box;
            display: flex;
            flex-direction: column;
            overflow: hidden;
          }
          .page.dark {
            --fg: #e8eaed;
            --muted: #9ca3af;
            --line: rgba(255, 255, 255, 0.12);
            --panel: rgba(38, 38, 38, 0.66);
            --chip: rgba(45, 45, 45, 0.8);
          }
          .topbar {
            display: flex;
            align-items: center;
            gap: 12px;
            padding: 12px 16px;
            flex-wrap: wrap;
            border-bottom: 1px solid var(--line);
          }
          .brand {
            font-size: 17px;
            font-weight: 700;
            color: #2563eb;
            white-space: nowrap;
          }
          .page.dark .brand {
            color: #93c5fd;
          }
          .tabs {
            display: flex;
            gap: 6px;
            flex: 1;
            flex-wrap: wrap;
          }
          .tab {
            border: none;
            background: transparent;
            color: var(--muted);
            border-radius: 16px;
            padding: 6px 12px;
            font-size: 13px;
            cursor: pointer;
            white-space: nowrap;
          }
          .tab.active {
            background: #2563eb;
            color: #fff;
          }
          .search-box {
            display: flex;
            gap: 6px;
          }
          input[type='text'] {
            border: 1px solid var(--line);
            border-radius: 6px;
            padding: 7px 10px;
            font-size: 13px;
            background: var(--chip);
            color: var(--fg);
            outline: none;
            min-width: 170px;
          }
          input[type='text']:focus {
            border-color: #2563eb;
          }
          button {
            border: 1px solid var(--line);
            border-radius: 6px;
            background: var(--chip);
            color: var(--fg);
            font-size: 13px;
            padding: 7px 12px;
            cursor: pointer;
          }
          button:hover {
            border-color: #2563eb;
          }
          button.primary {
            background: #2563eb;
            border-color: #2563eb;
            color: #fff;
          }
          button.small {
            padding: 5px 10px;
            font-size: 12px;
          }
          .content {
            flex: 1;
            overflow-y: auto;
            padding: 16px;
            box-sizing: border-box;
          }
          .album-grid,
          .artist-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
            gap: 14px;
          }
          .album-card,
          .artist-card,
          .playlist-card {
            border: none;
            background: var(--panel);
            border-radius: 10px;
            padding: 10px;
            text-align: left;
            display: flex;
            flex-direction: column;
            gap: 5px;
            min-width: 0;
          }
          .album-cover {
            width: 100%;
            aspect-ratio: 1;
            border-radius: 7px;
            overflow: hidden;
            background: linear-gradient(135deg, #dbeafe, #ede9fe);
          }
          .album-cover img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
          }
          .no-cover {
            width: 100%;
            height: 100%;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 28px;
            color: #60a5fa;
          }
          .no-cover.small {
            width: 44px;
            height: 44px;
            border-radius: 6px;
            font-size: 18px;
            flex-shrink: 0;
          }
          .album-name {
            font-size: 13px;
            font-weight: 600;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .album-meta {
            font-size: 11px;
            color: var(--muted);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .artist-avatar {
            width: 100%;
            aspect-ratio: 1;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            background: linear-gradient(135deg, #93c5fd, #c4b5fd);
            color: #fff;
            font-size: 34px;
            font-weight: 700;
          }
          .playlist-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
            gap: 12px;
          }
          .playlist-card {
            flex-direction: row;
            align-items: center;
            gap: 10px;
          }
          .playlist-icon {
            width: 34px;
            height: 34px;
            border-radius: 8px;
            background: rgba(37, 99, 235, 0.12);
            color: #2563eb;
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
          }
          .playlist-name {
            flex: 1;
            min-width: 0;
            font-size: 13px;
            font-weight: 600;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .detail-header {
            display: flex;
            align-items: center;
            gap: 14px;
            margin-bottom: 16px;
            flex-wrap: wrap;
          }
          .back {
            font-size: 18px;
            padding: 4px 10px;
          }
          .detail-cover {
            width: 86px;
            height: 86px;
            border-radius: 8px;
            overflow: hidden;
            flex-shrink: 0;
          }
          .detail-cover img {
            width: 100%;
            height: 100%;
            object-fit: cover;
          }
          .detail-title {
            flex: 1;
            min-width: 140px;
          }
          .detail-title h2,
          h3 {
            margin: 0 0 4px;
            font-size: 18px;
          }
          h3 {
            font-size: 14px;
            margin: 18px 0 10px;
          }
          .detail-actions {
            display: flex;
            gap: 8px;
          }
          .track-list {
            display: flex;
            flex-direction: column;
          }
          .track-row {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 7px 10px;
            border-radius: 7px;
          }
          .track-row:hover {
            background: var(--panel);
          }
          .track-index {
            width: 24px;
            text-align: right;
            font-size: 11px;
            color: var(--muted);
            flex-shrink: 0;
          }
          .track-main {
            flex: 1;
            min-width: 0;
            border: none;
            background: transparent;
            text-align: left;
            padding: 0;
            display: flex;
            flex-direction: column;
            gap: 2px;
          }
          .track-title {
            font-size: 13px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .track-sub {
            font-size: 11px;
            color: var(--muted);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .track-duration {
            font-size: 11px;
            color: var(--muted);
            flex-shrink: 0;
          }
          .row-btn {
            border: none;
            background: transparent;
            color: #2563eb;
            font-size: 17px;
            padding: 2px 6px;
          }
          .empty,
          .error-box {
            text-align: center;
            padding: 50px 16px;
            color: var(--muted);
            font-size: 13px;
          }
          .error-box {
            color: #dc2626;
          }
          .error-box button {
            margin-top: 12px;
          }
          .player-bar {
            display: flex;
            align-items: center;
            gap: 14px;
            padding: 10px 16px;
            border-top: 1px solid var(--line);
            background: var(--panel);
            flex-wrap: wrap;
          }
          .player-song {
            display: flex;
            align-items: center;
            gap: 9px;
            min-width: 180px;
            flex: 1;
          }
          .player-song img {
            width: 44px;
            height: 44px;
            border-radius: 6px;
            object-fit: cover;
          }
          .player-info {
            min-width: 0;
          }
          .player-center {
            flex: 2;
            min-width: 260px;
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 5px;
          }
          .player-controls {
            display: flex;
            align-items: center;
            gap: 8px;
          }
          .round {
            border: none;
            border-radius: 50%;
            width: 28px;
            height: 28px;
            padding: 0;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 13px;
            background: transparent;
          }
          .round.primary {
            background: #2563eb;
            color: #fff;
            width: 32px;
            height: 32px;
          }
          .player-progress,
          .player-volume {
            display: flex;
            align-items: center;
            gap: 6px;
            width: 100%;
            font-size: 10px;
            color: var(--muted);
          }
          .player-progress input,
          .player-volume input {
            flex: 1;
            min-width: 0;
            accent-color: #2563eb;
            height: 4px;
          }
          .player-volume {
            width: auto;
            min-width: 100px;
          }
          @media (max-width: 700px) {
            .player-center {
              order: 3;
              flex-basis: 100%;
            }
            .player-volume {
              display: none;
            }
            .album-grid,
            .artist-grid {
              grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
            }
          }
        </style>

        <div class="topbar">
          <div class="brand">${this.t('APP_NAME')}</div>
          <div class="tabs">
            ${TABS.map(
    (tab) => html`
                <button
                  class="tab ${this.tab === tab.key ? 'active' : ''}"
                  @click=${() => this.loadTab(tab.key)}
                >
                  ${this.t(tab.label)}
                </button>
              `,
  )}
          </div>
          <div class="search-box">
            <input
              type="text"
              .value=${this.query}
              placeholder=${this.t('MAIN_SEARCH_PLACEHOLDER')}
              @input=${(event) => {
    this.query = event.target.value;
  }}
              @keydown=${(event) => {
    if (event.key === 'Enter') this.loadTab('search');
  }}
            />
            <button @click=${() => this.loadTab('search')}>${this.t('MAIN_SEARCH_BTN')}</button>
          </div>
          <button class="small" title=${this.t('MAIN_SETTINGS')} @click=${this._openSettings}>⚙</button>
        </div>

        <div class="content">${this._renderContent()}</div>
        ${this._playerBar()}
      </div>
    `;
  }

  onDisconnected() {
    if (this._unsubscribe) {
      player.unsubscribe(this._unsubscribe);
      this._unsubscribe = null;
    }
  }
}
