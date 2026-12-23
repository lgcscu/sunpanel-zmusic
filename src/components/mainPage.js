import { SunPanelPageElement } from '@sun-panel/micro-app';
import { html, nothing } from 'lit';
import * as player from '../lib/player.js';
import { subsonicCall, getCoverUrl, asArray, formatDuration } from '../lib/subsonic.js';
import {
  absGetLibraries,
  absGetLibraryItems,
  absGetItemsInProgress,
  absGetAllProgress,
  absGetSeries,
  absGetAllBookmarks,
  absGetItem,
  absGetItemBasic,
  absGetBookmarks,
  absItemToAlbum,
  absItemToSongs,
  absBookMeta,
  absNormalizeProgress,
} from '../lib/audiobookshelf.js';
import {
  modeButtonInner,
  MODE_LABEL_KEY,
  MODE_ORDER,
  ICON_PLAY,
  ICON_PAUSE,
  ICON_PREV,
  ICON_NEXT,
  ICON_REPLAY,
  ICON_TIMER,
  ICON_RANDOM_LISTEN,
} from '../lib/playback-ui.js';

const TABS = [
  { key: 'newest', label: 'MAIN_TAB_NEWEST' },
  { key: 'albums', label: 'MAIN_TAB_ALBUMS' },
  { key: 'artists', label: 'MAIN_TAB_ARTISTS' },
  { key: 'playlists', label: 'MAIN_TAB_PLAYLISTS' },
  { key: 'search', label: 'MAIN_TAB_SEARCH' },
];

/** 有声书媒体库的乐库标签：继续收听 / 有声书库 / 系列 / 收藏 / 搜索 */
const ABS_TABS = [
  { key: 'newest', label: 'ABS_TAB_CONTINUE' },
  { key: 'albums', label: 'ABS_TAB_BOOKS' },
  { key: 'series', label: 'ABS_TAB_SERIES' },
  { key: 'favorites', label: 'ABS_TAB_FAVORITES' },
  { key: 'search', label: 'MAIN_TAB_SEARCH' },
];

const ABS_TEXT_MAP = {
  TIMER_TRACK_UNIT: 'ABS_UNIT_CHAPTER',
  TIMER_GROUP_TRACKS: 'ABS_TIMER_GROUP_CHAPTERS',
  TIMER_TRACKS_CURRENT: 'ABS_TIMER_CURRENT_CHAPTER',
  TIMER_TRACKS_3: 'ABS_TIMER_3_CHAPTERS',
  TIMER_TRACKS_5: 'ABS_TIMER_5_CHAPTERS',
  WIDGET_PREV: 'ABS_SEEK_BACK',
  WIDGET_NEXT: 'ABS_SEEK_FORWARD',
  MAIN_TRACK_COUNT: 'ABS_CHAPTER_COUNT_UNIT',
  MAIN_SECTION_TRACKS: 'ABS_SECTION_CHAPTERS',
  MAIN_SECTION_ALBUMS: 'ABS_SECTION_BOOKS',
  MAIN_PLAY_ALL: 'ABS_PLAY_ALL',
};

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
    seriesGroups: { type: Array, attribute: false },
    searchResult: { type: Object, attribute: false },
    query: { type: String, attribute: false },
    loading: { type: Boolean, attribute: false },
    error: { type: String, attribute: false },
    modeMenuOpen: { type: Boolean, attribute: false },
    timerMenuOpen: { type: Boolean, attribute: false },
    timerCustomMinutes: { type: String, attribute: false },
    timerClockValue: { type: String, attribute: false },
    timerError: { type: String, attribute: false },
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
    this.modeMenuOpen = false;
    this.timerMenuOpen = false;
    this.timerCustomMinutes = '';
    this.timerClockValue = '';
    this.timerError = '';
    this._unsubscribe = null;
    this._randomPending = false;
    this._absBooks = [];
    this._absProgress = new Map();
    this._absLibCache = null;
    this._absLibRevision = -1;
    this._absLibPromise = null;
    this.seriesGroups = [];
    this.expandedSeries = new Set();
  }

  get _isAbs() {
    return this.playback.libraryType === 'audiobookshelf';
  }

  _t(key) {
    return this.t(this._isAbs && ABS_TEXT_MAP[key] ? ABS_TEXT_MAP[key] : key);
  }

  _timerUnit() {
    return this._t('TIMER_TRACK_UNIT');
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
      if (this._isAbs) {
        await this._loadAbsTab(tab);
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

  /** 用 /api/me/progress 的真实进度映射书籍卡片 */
  _absAlbum(item) {
    return absItemToAlbum(this._config(), item, this._absProgress.get(item.id));
  }

  _setAbsProgress(list) {
    this._absProgress = new Map(
      asArray(list)
        .map((p) => [p.libraryItemId, absNormalizeProgress(p)])
        .filter(([, p]) => Boolean(p)),
    );
  }

  /** 媒体库列表在配置不变时复用（同一会话内切标签不重复请求） */
  _absLibraries(config) {
    const revision = this.playback.configRevision;
    if (this._absLibCache && this._absLibRevision === revision) {
      return Promise.resolve(this._absLibCache);
    }
    if (this._absLibPromise && this._absLibRevision === revision) return this._absLibPromise;
    this._absLibRevision = revision;
    const task = absGetLibraries(this.spCtx.api, config)
      .then((libraries) => {
        this._absLibCache = libraries;
        return libraries;
      });
    this._absLibPromise = task;
    task.then(
      () => {
        if (this._absLibPromise === task) this._absLibPromise = null;
      },
      () => {
        if (this._absLibPromise === task) this._absLibPromise = null;
      },
    );
    return task;
  }

  /** 有声书乐库：继续收听 / 有声书库 / 系列 / 收藏 / 本地搜索 */
  async _loadAbsTab(tab) {
    const config = this._config();
    const api = this.spCtx.api;
    this.seriesGroups = [];
    if (tab === 'search' && this._absBooks.length === 0) {
      await this._loadAbsTab('albums');
      await this._search();
      return;
    }
    // items-in-progress 不含 progress，真实进度统一从 /api/me/progress 获取；
    // 与当前标签的主请求并行发出，把两次串行往返压缩为一次。
    const progressTask = absGetAllProgress(api, config).catch(() => []);

    if (tab === 'newest') {
      const [progressList, items] = await Promise.all([
        progressTask,
        absGetItemsInProgress(api, config, 40),
      ]);
      this._setAbsProgress(progressList);
      items.sort((a, b) =>
        (this._absProgress.get(b.id)?.lastUpdate || Number(b.progressLastUpdate) || 0)
        - (this._absProgress.get(a.id)?.lastUpdate || Number(a.progressLastUpdate) || 0));
      this._absBooks = [];
      this.albums = items.map((item) => this._absAlbum(item));
    } else if (tab === 'albums') {
      const [progressList, libraries] = await Promise.all([progressTask, this._absLibraries(config)]);
      this._setAbsProgress(progressList);
      const bookLibs = libraries.filter((lib) => lib.mediaType === 'book');
      const pages = await Promise.all(bookLibs.map((lib) =>
        absGetLibraryItems(api, config, lib.id, {
          limit: 500,
          sort: 'media.metadata.title',
        })));
      const items = pages.flatMap((page) => (Array.isArray(page?.results) ? page.results : []));
      this._absBooks = items;
      this.albums = items.map((item) => this._absAlbum(item));
    } else if (tab === 'series') {
      // 保留 ABS 的 series 层级：一个系列折叠为一组，展开后显示该系列下的书籍明细
      const [progressList, libraries] = await Promise.all([progressTask, this._absLibraries(config)]);
      this._setAbsProgress(progressList);
      const bookLibs = libraries.filter((lib) => lib.mediaType === 'book');
      const seriesPages = await Promise.all(bookLibs.map((lib) =>
        absGetSeries(api, config, lib.id, 100).catch(() => [])));
      const groups = [];
      const seen = new Set();
      seriesPages.forEach((series, index) => {
        const lib = bookLibs[index];
        series.forEach((group) => {
          const key = group.id || `${lib.id}:${group.name || ''}`;
          const books = (Array.isArray(group.books) ? group.books : [])
            .filter((item) => item?.id && !seen.has(item.id))
            .map((item) => {
              seen.add(item.id);
              return item;
            })
            .sort((a, b) => {
              const sa = Number(a.media?.metadata?.sequence);
              const sb = Number(b.media?.metadata?.sequence);
              if (Number.isFinite(sa) && Number.isFinite(sb) && sa !== sb) return sa - sb;
              return String(a.media?.metadata?.title || '')
                .localeCompare(String(b.media?.metadata?.title || ''), 'zh');
            });
          if (books.length === 0) return;
          groups.push({
            id: key,
            name: group.name || this.t('ABS_TAB_SERIES'),
            coverArt: this._absAlbum(books[0]).coverArt,
            books,
            expanded: this.expandedSeries.has(key),
          });
        });
      });
      this.seriesGroups = groups;
      this._absBooks = groups.flatMap((g) => g.books);
    } else if (tab === 'favorites') {
      // 收藏：书签按书籍去重后拉详情（书签即有声书的「收藏」）
      const [progressList, bookmarks] = await Promise.all([
        progressTask,
        absGetAllBookmarks(api, config),
      ]);
      this._setAbsProgress(progressList);
      const ids = [...new Set(bookmarks.map((b) => b.libraryItemId).filter(Boolean))];
      // 收藏列表只需卡片元数据，使用不带 expanded 的基础接口，避免拉取整本书的章节/音轨
      const items = await Promise.all(ids.map((id) => absGetItemBasic(api, config, id).catch(() => null)));
      this._absBooks = items.filter(Boolean);
      this.albums = this._absBooks.map((item) => this._absAlbum(item));
    } else if (tab === 'search') {
      this._setAbsProgress(await progressTask);
      await this._search();
    }
  }

  _toggleSeries(id) {
    if (this.expandedSeries.has(id)) this.expandedSeries.delete(id);
    else this.expandedSeries.add(id);
    this.seriesGroups = this.seriesGroups.map((group) =>
      (group.id === id ? { ...group, expanded: this.expandedSeries.has(id) } : group));
    this.requestUpdate();
  }

  _seriesGroups() {
    if (!this.seriesGroups.length) return html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`;
    return html`
      <div class="series-groups">
        ${this.seriesGroups.map(
    (group) => html`
            <div class="series-group ${group.expanded ? 'open' : ''}">
              <button class="series-head" @click=${() => this._toggleSeries(group.id)}>
                <div class="series-cover">
                  ${group.coverArt
    ? html`<img src=${group.coverArt} alt="" loading="lazy" />`
    : html`<div class="no-cover">♫</div>`}
                </div>
                <div class="series-info">
                  <div class="series-name" title=${group.name}>${group.name}</div>
                  <div class="album-meta">${group.books.length} ${this.t('ABS_BOOK_UNIT')}</div>
                </div>
                <span class="series-arrow" aria-hidden="true">${group.expanded ? '▾' : '▸'}</span>
              </button>
              ${group.expanded
    ? html`<div class="series-books">${this._albumGrid(group.books.map((item) => this._absAlbum(item)))}</div>`
    : nothing}
            </div>
          `,
  )}
      </div>
    `;
  }

  async _search() {
    if (!this.query.trim()) {
      this.searchResult = null;
      return;
    }
    if (this._isAbs) {
      if (this._absBooks.length === 0) await this._loadAbsTab('albums');
      const q = this.query.trim().toLowerCase();
      const books = this._absBooks.filter((item) => {
        const meta = item.media?.metadata || {};
        return [meta.title, meta.authorName, meta.narratorName, meta.seriesName]
          .some((value) => String(value || '').toLowerCase().includes(q));
      });
      this.searchResult = {
        songs: [],
        albums: books.map((item) => this._absAlbum(item)),
        artists: [],
      };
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
    // 有声书封面已是直连 URL 或枣红通用封面 data URL
    if (this._isAbs) return id;
    return getCoverUrl(this._config(), id, size);
  }

  async openAlbum(id) {
    this.loading = true;
    this.error = '';
    this.requestUpdate();
    try {
      if (this._isAbs) {
        const config = this._config();
        const [item, bookmarks] = await Promise.all([
          absGetItem(this.spCtx.api, config, id),
          absGetBookmarks(this.spCtx.api, config, id).catch(() => []),
        ]);
        const meta = absBookMeta(item);
        const songs = absItemToSongs(config, item, bookmarks);
        this.detail = {
          kind: 'book',
          id,
          title: meta.title,
          subtitle: [meta.author, meta.narrator && `${this.t('ABS_NARRATOR')}${meta.narrator}`]
            .filter(Boolean)
            .join(' · '),
          coverArt: absItemToAlbum(config, item).coverArt,
          songs,
        };
        this.view = 'detail';
        return;
      }
      const result = await this._call('getAlbum', { id });
      const album = result.album || {};
      this.detail = {
        kind: 'album',
        id: album.id || id,
        title: album.name || this._t('MAIN_SECTION_ALBUMS'),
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
        kind: 'playlist',
        id: playlist.id || id,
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

  _detailMeta() {
    if (this.view !== 'detail' || !this.detail) return null;
    if (this.detail.kind !== 'album' && this.detail.kind !== 'playlist' && this.detail.kind !== 'book') return null;
    return {
      type: this.detail.kind,
      id: this.detail.id || '',
      name: this.detail.title || '',
    };
  }

  _playSong(song) {
    if (this.view === 'detail' && this.detail) {
      const list = this.detail.songs;
      const index = list.findIndex((item) => item.id === song.id);
      player.playQueue(list, Math.max(0, index), this._detailMeta());
      return;
    }
    const list = this.tab === 'search' && this.searchResult ? this.searchResult.songs : this.songs;
    const index = list.findIndex((item) => item.id === song.id);
    player.playQueue(list, Math.max(0, index));
  }

  _playAll() {
    const list = this.view === 'detail' && this.detail ? this.detail.songs : this.songs;
    if (list.length > 0) player.playQueue(list, 0, this._detailMeta());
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

  /** 有声书真实收听进度：百分比 + 剩余时长，来自 /api/me/progress */
  _bookProgress(album) {
    const p = album?.progress;
    if (!p || p.percent <= 0) return nothing;
    const pct = Math.min(100, Math.round(p.percent));
    const remainMin = Math.ceil(Math.max(0, (p.duration || 0) - (p.currentTime || 0)) / 60);
    const label = p.isFinished || pct >= 99
      ? this.t('ABS_PROGRESS_FINISHED')
      : `${this.t('ABS_PROGRESS_LISTENED')} ${pct}% · ${this.t('ABS_PROGRESS_LEFT')} ${remainMin} ${this.t('TIMER_MINUTE_UNIT')}`;
    return html`
      <div class="book-progress" title=${label}>
        <div class="book-progress-bar"><span style=${`width:${pct}%`}></span></div>
        <div class="book-progress-label">${label}</div>
      </div>
    `;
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
                ${this._isAbs
    ? html`${album.subtitle || album.artist || '-'}${album.songCount
      ? ` · ${album.songCount} ${this._t('MAIN_TRACK_COUNT')}`
      : ''}`
    : `${album.artist || '-'}${album.year ? ` · ${album.year}` : ''}`}
              </div>
              ${this._isAbs ? this._bookProgress(album) : nothing}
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
              <div class="album-meta">${artist.albumCount || 0} ${this._t('MAIN_SECTION_ALBUMS')}</div>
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
            <button class="primary small" @click=${this._playAll}>${this._t('MAIN_PLAY_ALL')}</button>
            <button class="small" @click=${this._enqueueAll}>${this.t('MAIN_ADD_QUEUE')}</button>
          </div>
        </div>
        ${this._trackList(detail.songs)}
      `;
    }

    if (this._isAbs && this.tab === 'series') return this._seriesGroups();
    if (['newest', 'albums', 'series', 'favorites'].includes(this.tab)) return this._albumGrid(this.albums);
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
    ? html`<h3>${this._t('MAIN_SECTION_ALBUMS')}</h3>${this._albumGrid(this.searchResult.albums)}`
    : nothing}
        ${this.searchResult.artists.length
    ? html`<h3>${this.t('MAIN_SECTION_ARTISTS')}</h3>${this._artistGrid(this.searchResult.artists)}`
    : nothing}
        ${this.searchResult.songs.length
    ? html`<h3>${this._t('MAIN_SECTION_TRACKS')}</h3>${this._trackList(this.searchResult.songs)}`
    : nothing}
        ${this.searchResult.albums.length + this.searchResult.artists.length + this.searchResult.songs.length === 0
    ? html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`
    : nothing}
      `;
    }
    return nothing;
  }

  _timerText() {
    const timer = this.playback.timer;
    if (!timer || !timer.active) return '';
    if (timer.type === 'tracks') return `${timer.tracksLeft} ${this._timerUnit()}`;
    const seconds = Math.max(0, Math.ceil((timer.endsAt - Date.now()) / 1000));
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  _timerStatusText() {
    const timer = this.playback.timer;
    if (!timer || !timer.active) return '';
    if (timer.type === 'clock') return `${this.t('TIMER_AT')} ${timer.clock} · ${this.t('TIMER_REMAIN')} ${this._timerText()}`;
    return `${this.t('TIMER_REMAIN')} ${this._timerText()}`;
  }

  async _playRandom() {
    if (this._randomPending) return;
    this._randomPending = true;
    try {
      await player.playRandomFromLibrary();
    } finally {
      this._randomPending = false;
    }
  }

  _toggleTimerMenu() {
    this.timerMenuOpen = !this.timerMenuOpen;
    this.modeMenuOpen = false;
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
      <div class="timer-menu" role="menu" @click=${(event) => event.stopPropagation()}>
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
      </div>
    `;
  }

  _playerBar() {
    const song = this.playback.index >= 0 ? this.playback.queue[this.playback.index] : null;
    const cover = player.currentCoverUrl(120);
    const duration = this.playback.duration || (song ? song.duration : 0) || 0;
    const mode = this.playback.mode || 'sequence';
    const abs = this._isAbs;
    return html`
      <div class="player-bar">
        <div class="player-song">
          ${cover ? html`<img src=${cover} alt="" />` : html`<div class="no-cover small">♫</div>`}
          <div class="player-info">
            <div class="track-title">${abs && song?.abs ? song.abs.bookTitle : song?.title || this.t('WIDGET_NO_SONG')}</div>
            <div class="track-sub">${abs && song?.abs
    ? [song.title, song.abs.author, song.abs.narrator && `${this.t('ABS_NARRATOR')}${song.abs.narrator}`]
      .filter(Boolean).join(' · ')
    : song?.artist || ''}</div>
          </div>
        </div>
        <div class="player-center">
          <div class="player-controls">
            ${abs
    ? nothing
    : html`<button class="round lucky" title=${this.t('WIDGET_RANDOM')} @click=${() => this._playRandom()}>
              ${ICON_RANDOM_LISTEN}
            </button>`}
            ${abs
    ? nothing
    : html`<div class="mode-wrap">
              <button
                class="round"
                title=${this.t(MODE_LABEL_KEY[mode] || 'MODE_SEQUENCE')}
                @click=${() => {
    this.modeMenuOpen = !this.modeMenuOpen;
  }}
              >
                ${modeButtonInner(mode)}
              </button>
              ${this.modeMenuOpen
    ? html`<div class="mode-menu" role="menu">
                    ${MODE_ORDER.map(
    (item) => html`<button
                        class="mode-item ${item === mode ? 'active' : ''}"
                        role="menuitem"
                        @click=${() => {
    player.setMode(item);
    this.modeMenuOpen = false;
  }}
                      >
                        ${this.t(MODE_LABEL_KEY[item])}
                      </button>`,
  )}
                  </div>`
    : nothing}
            </div>`}
            <button class="round" title=${this._t('WIDGET_PREV')} @click=${() => {
  if (abs) player.skipSeconds(-15);
  else player.goTo(-1);
}}>
              ${ICON_PREV}
            </button>
            <button
              class="round primary"
              title=${this.playback.playing ? this.t('WIDGET_PAUSE') : this.t('WIDGET_PLAY')}
              @click=${() => player.togglePlay()}
            >
              ${this.playback.playing ? ICON_PAUSE : ICON_PLAY}
            </button>
            <button class="round" title=${this._t('WIDGET_NEXT')} @click=${() => {
  if (abs) player.skipSeconds(15);
  else player.goTo(1);
}}>
              ${ICON_NEXT}
            </button>
            <button class="round" title=${this.t('WIDGET_REPLAY')} @click=${() => player.restart()}>
              ${ICON_REPLAY}
            </button>
            <div class="timer-wrap">
              <button
                class="round timer ${this.playback.timer?.active ? 'active' : ''}"
                title=${this.t('TIMER_TITLE')}
                @click=${() => this._toggleTimerMenu()}
              >
                ${ICON_TIMER}
              </button>
              ${this.playback.timer?.active
    ? html`<span class="timer-chip" title=${`${this.t('TIMER_TITLE')} · ${this._timerStatusText()}`}>
                    ${this._timerText()}
                  </span>`
    : nothing}
              ${this.timerMenuOpen ? this._timerMenu() : nothing}
            </div>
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
          <div class="vol-trigger" title="音量">
            <span class="vol-icon">🔊</span>
            <div class="vol-pop">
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
          <div class="vol-value">
            <input
              class="vol-number"
              type="number"
              min="0"
              max="100"
              step="1"
              title="音量百分比"
              .value=${Math.round((this.playback.volume || 0) * 100)}
              @change=${(event) => {
    const n = Math.max(0, Math.min(100, Number(event.target.value) || 0));
    player.setVolume(n / 100);
    event.target.value = String(n);
  }}
            />
            <span class="vol-unit">%</span>
          </div>
          <label class="fade-toggle" title="播放与切歌时平滑过渡音量">
            <input
              type="checkbox"
              .checked=${this.playback.fadeInOut !== false}
              @change=${(event) => player.setFadeInOut(event.target.checked)}
            />
            淡入淡出
          </label>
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
            min-width: 0;
            flex-wrap: nowrap;
            overflow-x: auto;
            scrollbar-width: none;
          }
          .tabs::-webkit-scrollbar {
            display: none;
          }
          .tab {
            flex: 0 0 auto;
            border: none;
            background: transparent;
            color: var(--muted);
            border-radius: 16px;
            padding: 6px 10px;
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
            border-radius: 10px;
            text-align: left;
            display: flex;
            flex-direction: column;
            gap: 5px;
            min-width: 0;
            color: var(--fg);
            cursor: pointer;
          }
          .album-card {
            background: transparent;
            padding: 2px;
          }
          .artist-card,
          .playlist-card {
            background: var(--panel);
            padding: 10px;
            -webkit-backdrop-filter: blur(10px);
            backdrop-filter: blur(10px);
          }
          .album-cover {
            width: 100%;
            aspect-ratio: 1;
            border-radius: 4px;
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
          /* 有声书真实收听进度条（来自 /api/me/progress） */
          .book-progress {
            display: flex;
            flex-direction: column;
            gap: 3px;
            margin-top: 1px;
          }
          .book-progress-bar {
            height: 4px;
            border-radius: 2px;
            overflow: hidden;
            background: var(--line);
          }
          .book-progress-bar span {
            display: block;
            height: 100%;
            border-radius: 2px;
            background: linear-gradient(90deg, #60a5fa, #818cf8);
          }
          .book-progress-label {
            font-size: 10px;
            color: var(--muted);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            font-variant-numeric: tabular-nums;
          }
          /* 系列书籍：按系列折叠成组，展开后显示明细 */
          .series-groups {
            display: flex;
            flex-direction: column;
            gap: 12px;
          }
          .series-group {
            border: 1px solid var(--line);
            border-radius: 12px;
            background: var(--panel);
            padding: 8px 10px;
          }
          .series-head {
            display: flex;
            align-items: center;
            gap: 10px;
            width: 100%;
            border: none;
            background: transparent;
            padding: 0;
            text-align: left;
          }
          .series-cover {
            width: 44px;
            height: 44px;
            border-radius: 6px;
            overflow: hidden;
            flex-shrink: 0;
            background: linear-gradient(135deg, #dbeafe, #ede9fe);
          }
          .series-cover img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
          }
          .series-info {
            flex: 1;
            min-width: 0;
          }
          .series-name {
            font-size: 14px;
            font-weight: 700;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .series-arrow {
            font-size: 16px;
            color: var(--muted);
            flex-shrink: 0;
          }
          .series-books {
            margin-top: 10px;
            padding-top: 10px;
            border-top: 1px solid var(--line);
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
            -webkit-backdrop-filter: blur(12px);
            backdrop-filter: blur(12px);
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
            position: relative;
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
            color: var(--fg);
            cursor: pointer;
          }
          .round svg {
            width: 15px;
            height: 15px;
          }
          .round:hover {
            background: rgba(127, 127, 127, 0.14);
          }
          .round .clef-glyph {
            font-family: 'Segoe UI Symbol', 'Noto Music', 'Apple Symbols', 'Arial Unicode MS', serif;
            font-size: 19px;
            font-weight: 400;
            line-height: 1;
            font-variant-emoji: text;
            transform: translateY(-1px);
          }
          .round.primary {
            background: #2563eb;
            color: #fff;
            width: 32px;
            height: 32px;
          }
          .round.primary:hover {
            background: #1d4ed8;
          }
          .mode-wrap {
            position: relative;
            display: flex;
          }
          .mode-menu {
            position: absolute;
            bottom: 36px;
            left: 50%;
            transform: translateX(-50%);
            background: var(--panel);
            border: 1px solid var(--line);
            border-radius: 8px;
            padding: 4px;
            display: flex;
            flex-direction: column;
            min-width: 108px;
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
            z-index: 20;
            -webkit-backdrop-filter: blur(14px);
            backdrop-filter: blur(14px);
          }
          .mode-item {
            border: none;
            background: transparent;
            color: var(--fg);
            font-size: 12px;
            padding: 6px 10px;
            border-radius: 5px;
            text-align: left;
            cursor: pointer;
            white-space: nowrap;
          }
          .mode-item:hover {
            background: rgba(127, 127, 127, 0.14);
          }
          .mode-item.active {
            color: #2563eb;
            font-weight: 600;
          }
          .page.dark .mode-item.active {
            color: #93c5fd;
          }
          .mode-badge {
            position: absolute;
            right: 4px;
            bottom: 3px;
            font-size: 8px;
            font-weight: 700;
            line-height: 1;
          }
          .timer-wrap {
            position: relative;
            display: inline-flex;
            align-items: center;
            gap: 4px;
          }
          .round.timer.active {
            color: #2563eb;
            background: rgba(37, 99, 235, 0.12);
          }
          .page.dark .round.timer.active {
            color: #93c5fd;
            background: rgba(147, 197, 253, 0.16);
          }
          .timer-chip {
            font-size: 11px;
            font-weight: 600;
            font-variant-numeric: tabular-nums;
            color: #2563eb;
            background: rgba(37, 99, 235, 0.1);
            border-radius: 10px;
            padding: 2px 8px;
            white-space: nowrap;
            line-height: 1.4;
          }
          .page.dark .timer-chip {
            color: #93c5fd;
            background: rgba(147, 197, 253, 0.14);
          }
          .timer-menu {
            position: absolute;
            bottom: 36px;
            left: 50%;
            transform: translateX(-50%);
            width: 248px;
            max-width: calc(100vw - 32px);
            background: var(--panel);
            border: 1px solid var(--line);
            border-radius: 10px;
            padding: 12px;
            display: flex;
            flex-direction: column;
            gap: 8px;
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
            z-index: 21;
            -webkit-backdrop-filter: blur(14px);
            backdrop-filter: blur(14px);
            color: var(--fg);
          }
          .timer-menu-title {
            font-size: 13px;
            font-weight: 600;
          }
          .timer-status {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            font-size: 12px;
            font-weight: 600;
            color: #2563eb;
            background: rgba(37, 99, 235, 0.1);
            border-radius: 6px;
            padding: 6px 8px;
          }
          .page.dark .timer-status {
            color: #93c5fd;
            background: rgba(147, 197, 253, 0.14);
          }
          .timer-cancel {
            border: none;
            background: transparent;
            color: inherit;
            font-size: 11px;
            padding: 2px 4px;
            cursor: pointer;
            text-decoration: underline;
            white-space: nowrap;
          }
          .timer-group-label {
            font-size: 11px;
            color: var(--muted);
            margin-top: 2px;
          }
          .timer-options {
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
          }
          .timer-option {
            border: 1px solid var(--line);
            background: transparent;
            color: var(--fg);
            font-size: 12px;
            padding: 5px 9px;
            border-radius: 14px;
            cursor: pointer;
            white-space: nowrap;
          }
          .timer-option:hover {
            background: rgba(127, 127, 127, 0.14);
          }
          .timer-option.active {
            border-color: #2563eb;
            color: #2563eb;
            background: rgba(37, 99, 235, 0.08);
            font-weight: 600;
          }
          .page.dark .timer-option.active {
            border-color: #93c5fd;
            color: #93c5fd;
            background: rgba(147, 197, 253, 0.12);
          }
          .timer-custom {
            display: flex;
            gap: 6px;
            align-items: center;
          }
          .timer-custom input {
            flex: 1;
            min-width: 0;
            height: 28px;
            box-sizing: border-box;
            border: 1px solid var(--line);
            border-radius: 6px;
            background: transparent;
            color: var(--fg);
            font-size: 12px;
            padding: 0 8px;
            outline: none;
          }
          .timer-custom input:focus {
            border-color: #2563eb;
          }
          .timer-custom button {
            border: none;
            height: 28px;
            padding: 0 12px;
            border-radius: 6px;
            background: #2563eb;
            color: #fff;
            font-size: 12px;
            cursor: pointer;
            flex-shrink: 0;
          }
          .timer-custom button:hover {
            background: #1d4ed8;
          }
          .timer-error {
            font-size: 11px;
            color: #dc2626;
          }
          .timer-hint {
            font-size: 10px;
            color: var(--muted);
            line-height: 1.5;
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
            min-width: 0;
            flex: none;
          }
          /* 音量条默认收起，鼠标移到声音图标上才展开 */
          .vol-trigger { position: relative; display: flex; align-items: center; flex: none; cursor: pointer; }
          .vol-icon { font-size: 12px; line-height: 1; }
          .vol-pop {
            position: absolute; left: 100%; top: 50%; transform: translateY(-50%);
            width: 0; opacity: 0; overflow: hidden; pointer-events: none;
            transition: width 0.18s ease, opacity 0.18s ease;
            background: var(--panel); border: 1px solid var(--line);
            border-radius: 999px; padding: 0; box-shadow: 0 4px 12px rgba(0,0,0,0.18);
          }
          .vol-trigger:hover .vol-pop, .vol-pop:hover { width: 104px; opacity: 1; pointer-events: auto; padding: 4px 7px; }
          .vol-pop input { flex: none; width: 90px; height: 4px; }
          .vol-value { display: inline-flex; align-items: center; gap: 2px; flex: none; }
          .vol-number {
            width: 38px;
            flex: none;
            padding: 2px 3px;
            border: 1px solid var(--line);
            border-radius: 4px;
            background: var(--input);
            color: var(--fg);
            font-size: 10px;
            text-align: right;
            font-variant-numeric: tabular-nums;
          }
          .vol-unit { flex: none; }
          .fade-toggle {
            display: inline-flex;
            align-items: center;
            gap: 3px;
            flex: none;
            white-space: nowrap;
            cursor: pointer;
          }
          .fade-toggle input { width: 12px; height: 12px; accent-color: #2563eb; }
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
            ${(this._isAbs ? ABS_TABS : TABS).map(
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
