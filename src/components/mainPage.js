import { SunPanelPageElement } from '@sun-panel/micro-app';
import { html, nothing } from 'lit';
import * as player from '../lib/player.js';
import {
  subsonicCall,
  subsonicCreatePlaylist,
  subsonicUpdatePlaylist,
  subsonicDeletePlaylist,
  coverUrlCandidates,
  asArray,
  formatDuration,
} from '../lib/subsonic.js';
import {
  absGetLibraries,
  absGetLibraryItems,
  absGetItemsInProgress,
  absGetAllProgress,
  absGetItemProgress,
  absGetSeries,
  absGetAuthor,
  absSearchLibrary,
  absGetAllBookmarks,
  absGetItem,
  absGetItemBasic,
  absGetBookmarks,
  absItemToAlbum,
  absItemToSongs,
  absBookMeta,
  absNormalizeProgress,
  absIsFinished,
} from '../lib/audiobookshelf.js';
import { BRAND_ICONS, SLOT_BRAND } from '../lib/brand-icons.js';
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

/** 主页面歌曲列表每页数量：按 900×820 弹窗内 48px 行高实测，10 首一页无需滚动即可完整显示 */
const MAIN_PAGE_SIZE = 10;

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
    selectedSongs: { type: Object, attribute: false },
    songPage: { type: Number, attribute: false },
    query: { type: String, attribute: false },
    tabFilter: { type: String, attribute: false },
    loading: { type: Boolean, attribute: false },
    error: { type: String, attribute: false },
    modeMenuOpen: { type: Boolean, attribute: false },
    timerMenuOpen: { type: Boolean, attribute: false },
    timerCustomMinutes: { type: String, attribute: false },
    timerClockValue: { type: String, attribute: false },
    timerError: { type: String, attribute: false },
    playlistDialog: { type: Object, attribute: false },
    playlistEditDialog: { type: Object, attribute: false },
    confirmDialog: { type: Object, attribute: false },
    toast: { type: String, attribute: false },
    dismissedPlaybackError: { type: String, attribute: false },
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
    this.selectedSongs = new Set();
    this.songPage = 0;
    this.query = '';
    this.tabFilter = '';
    this.loading = false;
    this.error = '';
    this.modeMenuOpen = false;
    this.timerMenuOpen = false;
    this.timerCustomMinutes = '';
    this.timerClockValue = '';
    this.timerError = '';
    this.playlistDialog = null;
    this.playlistEditDialog = null;
    this.confirmDialog = null;
    this.toast = '';
    this.dismissedPlaybackError = '';
    this._toastTimer = null;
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

  onInitialized({ customParam, widgetInfo } = {}) {
    this._widgetId = customParam?.widgetId || widgetInfo?.widgetId || '';
    this._unsubscribe = player.subscribe((snapshot) => {
      const prevSlot = this.playback?.config?.activeLibrary;
      const prevRevision = this.playback?.configRevision;
      const prevError = this.playback?.error || '';
      this.playback = snapshot;
      if (snapshot.error && snapshot.error !== prevError) {
        this.dismissedPlaybackError = '';
        this._toast(snapshot.error);
      }
      const nextSlot = snapshot?.config?.activeLibrary;
      const nextRevision = snapshot?.configRevision;
      // 切换音乐库或连接配置变化时，关闭所有弹窗并重新加载当前页，避免把歌曲写错库
      if (prevSlot && nextSlot && (prevSlot !== nextSlot || prevRevision !== nextRevision)) {
        this.playlistDialog = null;
        this.playlistEditDialog = null;
        this.confirmDialog = null;
        this.selectedSongs = new Set();
        this.songPage = 0;
        this.loadTab(this.tab);
      }
    });
    player.initPlayer(this.spCtx?.api).then(async () => {
      if (this._widgetId) await player.activateWidget(this._widgetId);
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
    this.tabFilter = '';
    this.view = 'browse';
    this.detail = null;
    this.selectedSongs = new Set();
    this.songPage = 0;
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
    const meta = item?.media?.metadata || {};
    const series = Array.isArray(meta.series)
      ? meta.series.map((s) => s?.name).filter(Boolean).join(' ')
      : (meta.seriesName || '');
    return {
      ...absItemToAlbum(this._config(), item, this._absProgress.get(item.id)),
      series,
      tags: Array.isArray(item?.media?.tags) ? item.media.tags.join(' ') : '',
    };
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
      // 已听完的书籍不再出现在「继续收听」
      const active = items.filter((item) => !absIsFinished(this._absProgress.get(item.id)));
      active.sort((a, b) =>
        (this._absProgress.get(b.id)?.lastUpdate || Number(b.progressLastUpdate) || 0)
        - (this._absProgress.get(a.id)?.lastUpdate || Number(a.progressLastUpdate) || 0));
      this._absBooks = [];
      this.albums = active.map((item) => this._absAlbum(item));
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
    const q = (this.tabFilter || '').trim().toLowerCase();
    const groups = q
      ? this.seriesGroups
        .map((group) => ({
          ...group,
          books: group.books.filter((item) => {
            const meta = item?.media?.metadata || {};
            return [meta.title, meta.authorName, meta.narratorName, meta.seriesName]
              .some((value) => String(value || '').toLowerCase().includes(q));
          }),
        }))
        .filter((group) => group.name.toLowerCase().includes(q) || group.books.length > 0)
      : this.seriesGroups;
    if (groups.length === 0) return html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`;
    return html`
      ${this.tabFilter ? this._filterBanner(this.seriesGroups.length, groups.length) : nothing}
      <div class="series-groups">
        ${groups.map(
    (group) => html`
            <div class="series-group ${group.expanded ? 'open' : ''}">
              <button class="series-head" @click=${() => this._toggleSeries(group.id)}>
                <div class="series-cover">
                  ${this._mainCover(group.coverArt)}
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
    this.selectedSongs = new Set();
    this.songPage = 0;
    if (!this.query.trim()) {
      this.searchResult = null;
      return;
    }
    if (this._isAbs) {
      // 走 ABS 官方库内搜索接口，返回书籍 / 作者 / 系列 / 标签四类结果
      const config = this._config();
      const [libraries, progressList] = await Promise.all([
        this._absLibraries(config),
        absGetAllProgress(this.spCtx.api, config).catch(() => []),
      ]);
      this._setAbsProgress(progressList);
      const bookLibs = libraries.filter((lib) => lib.mediaType === 'book');
      const responses = await Promise.all(bookLibs.map((lib) =>
        absSearchLibrary(this.spCtx.api, config, lib.id, this.query.trim()).catch(() => null)));
      const books = [];
      const authors = [];
      const series = [];
      const tags = [];
      const seenBooks = new Set();
      const seenAuthors = new Set();
      const seenSeries = new Set();
      const seenTags = new Set();
      responses.filter(Boolean).forEach((res) => {
        res.books.forEach((item) => {
          if (item?.id && !seenBooks.has(item.id)) { seenBooks.add(item.id); books.push(item); }
        });
        res.authors.forEach((item) => {
          if (item?.id && !seenAuthors.has(item.id)) { seenAuthors.add(item.id); authors.push(item); }
        });
        res.series.forEach((item) => {
          if (item?.id && !seenSeries.has(item.id)) { seenSeries.add(item.id); series.push(item); }
        });
        res.tags.forEach((tag) => {
          if (tag && !seenTags.has(tag)) { seenTags.add(tag); tags.push(tag); }
        });
      });
      this.searchResult = { books, authors, series, tags };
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

  /** 封面候选地址：优先浏览器可达的播放地址，失败时自动回退到服务地址（与卡片一致） */
  _cover(id, size = 200) {
    if (!id || !this._config()) return [];
    // 有声书封面已是直连 URL 或枣红通用封面 data URL
    if (this._isAbs) return [id];
    return coverUrlCandidates(this._config(), id, size);
  }

  /** 封面缺失时统一使用当前媒体库 logo 作为最终占位 */
  get _logoIcon() {
    const slot = this.playback.config?.activeLibrary || 'lib1';
    return BRAND_ICONS[SLOT_BRAND[slot] || 'zmusic'] || BRAND_ICONS.zmusic;
  }

  _logoPlaceholder(small = false, fallback = false) {
    const slot = this.playback.config?.activeLibrary || 'lib1';
    return html`<div class="no-cover lib-${slot} ${small ? 'small' : ''} ${fallback ? 'fallback' : ''}"><img src=${this._logoIcon} alt="" /></div>`;
  }

  /** 封面直链缺失或全部候选地址加载失败时，以当前音乐库 logo 兜底 */
  _mainCover(cover, small = false, alt = '') {
    const candidates = (Array.isArray(cover) ? cover : [cover]).filter(Boolean);
    const url = candidates[0] || '';
    return html`
      ${url
    ? html`<img src=${url} alt=${alt} @error=${(event) => this._onMainCoverError(event, candidates)} />`
    : nothing}
      ${this._logoPlaceholder(small, Boolean(url))}
    `;
  }

  _onMainCoverError(event, candidates = []) {
    const img = event.target;
    const current = img.getAttribute('src');
    const idx = candidates.indexOf(current);
    // 主地址失败时依次尝试备选地址，全部失败再降级为当前音乐库 logo
    if (idx >= 0 && idx + 1 < candidates.length) {
      img.src = candidates[idx + 1];
      return;
    }
    img.style.display = 'none';
    const next = img.nextElementSibling;
    if (next) next.classList.add('show');
  }

  /** 右侧搜索框提交：四个卡片页内做本页筛选，搜索页仍走 search3 */
  _submitSearch() {
    const q = this.query.trim();
    if (!q) {
      this.tabFilter = '';
      if (this.tab === 'search') this.loadTab('search');
      return;
    }
    if (this._isAbs && ['newest', 'albums', 'series', 'favorites'].includes(this.tab)) {
      this.tabFilter = q;
      this.selectedSongs = new Set();
      this.songPage = 0;
      return;
    }
    if (!this._isAbs && ['newest', 'albums', 'artists', 'playlists'].includes(this.tab)) {
      this.tabFilter = q;
      this.selectedSongs = new Set();
      this.songPage = 0;
      return;
    }
    this.tabFilter = '';
    this.loadTab('search');
  }

  _clearTabFilter() {
    this.tabFilter = '';
    this.query = '';
  }

  _filterByTabFilter(items, fields) {
    const q = (this.tabFilter || '').trim().toLowerCase();
    if (!q || !Array.isArray(items)) return { items: items || [], active: false };
    return {
      items: items.filter((item) => fields.some((field) =>
        String(item?.[field] || '').toLowerCase().includes(q))),
      active: true,
    };
  }

  _filterBanner(total, matched) {
    if (!this.tabFilter) return nothing;
    return html`<div class="filter-banner">
      <span>${this.t('MAIN_FILTER_INFO')
    .replace('{keyword}', this.tabFilter)
    .replace('{matched}', String(matched))
    .replace('{total}', String(total))}</span>
      <button class="small" @click=${this._clearTabFilter}>${this.t('MAIN_FILTER_CLEAR')}</button>
    </div>`;
  }

  async openAlbum(id) {
    this.selectedSongs = new Set();
    this.songPage = 0;
    this.loading = true;
    this.error = '';
    this.requestUpdate();
    try {
      if (this._isAbs) {
        const config = this._config();
        const [item, bookmarks, progress] = await Promise.all([
          absGetItem(this.spCtx.api, config, id),
          absGetBookmarks(this.spCtx.api, config, id).catch(() => []),
          absGetItemProgress(this.spCtx.api, config, id),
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
          description: meta.description || '',
          duration: meta.duration,
          songs,
          progress: absNormalizeProgress(progress),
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
    this.selectedSongs = new Set();
    this.songPage = 0;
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
        comment: playlist.comment || '',
        public: String(playlist.public) === 'true' || playlist.public === true,
        owner: playlist.owner || '',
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
    this.selectedSongs = new Set();
    this.songPage = 0;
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

  _currentSongList() {
    if (this.view === 'detail' && this.detail) return this.detail.songs || [];
    if (this.tab === 'search' && this.searchResult) return this.searchResult.songs || [];
    return this.songs || [];
  }

  _songKey(song) {
    return player.songKey(song);
  }

  _queuedSongKeys() {
    const keys = new Set();
    for (const song of this.playback.queue || []) keys.add(this._songKey(song));
    for (const song of this.playback.source?.songs || []) keys.add(this._songKey(song));
    return keys;
  }

  _selectAllSongs(songs) {
    this.selectedSongs = new Set((songs || []).map((song) => this._songKey(song)));
  }

  _clearSelection() {
    this.selectedSongs = new Set();
  }

  _toggleSongSelection(song) {
    const next = new Set(this.selectedSongs);
    const key = this._songKey(song);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    this.selectedSongs = next;
  }

  /** 全站统一：未加入时点击「+」加入，已加入时点击「✓ 已加入」取消加入 */
  _toggleQueueSong(song) {
    player.toggleQueue(song);
  }

  /** 批量操作先做交互确认，确认时基于最新勾选/队列状态再次核对，避免跨页误操作 */
  _askBatchConfirm(messageKey, count, action) {
    this.confirmDialog = {
      kind: 'batch',
      title: this.t('MAIN_BATCH_CONFIRM_TITLE'),
      message: this.t(messageKey).replace('{count}', String(count)),
      action,
      submitting: false,
      error: '',
    };
  }

  _addSelectedSongs(songs) {
    const list = songs || [];
    const queued = this._queuedSongKeys();
    const picked = list.filter(
      (song) => this.selectedSongs.has(this._songKey(song)) && !queued.has(this._songKey(song)),
    );
    if (picked.length === 0) return;
    this._askBatchConfirm('MAIN_BATCH_ADD_MSG', picked.length, () => {
      const current = this._queuedSongKeys();
      const fresh = list.filter(
        (song) => this.selectedSongs.has(this._songKey(song)) && !current.has(this._songKey(song)),
      );
      if (fresh.length) player.enqueue(fresh);
    });
  }

  _removeSelectedSongs(songs) {
    const list = songs || [];
    const queued = this._queuedSongKeys();
    const picked = list.filter(
      (song) => this.selectedSongs.has(this._songKey(song)) && queued.has(this._songKey(song)),
    );
    if (picked.length === 0) return;
    this._askBatchConfirm('MAIN_BATCH_REMOVE_MSG', picked.length, () => {
      const current = this._queuedSongKeys();
      const fresh = list.filter(
        (song) => this.selectedSongs.has(this._songKey(song)) && current.has(this._songKey(song)),
      );
      if (fresh.length) player.dequeue(fresh);
    });
  }

  _addAllSongs(songs) {
    const list = songs || [];
    const queued = this._queuedSongKeys();
    const pending = list.filter((song) => !queued.has(this._songKey(song)));
    if (pending.length === 0) return;
    this._askBatchConfirm('MAIN_ALL_ADD_MSG', pending.length, () => {
      const current = this._queuedSongKeys();
      const fresh = list.filter((song) => !current.has(this._songKey(song)));
      if (fresh.length) player.enqueue(fresh);
    });
  }

  _removeAllSongs(songs) {
    const list = songs || [];
    const queued = this._queuedSongKeys();
    const added = list.filter((song) => queued.has(this._songKey(song)));
    if (added.length === 0) return;
    this._askBatchConfirm('MAIN_ALL_REMOVE_MSG', added.length, () => {
      const current = this._queuedSongKeys();
      const fresh = list.filter((song) => current.has(this._songKey(song)));
      if (fresh.length) player.dequeue(fresh);
    });
  }

  get _isPlaylistDetail() {
    return this.view === 'detail' && this.detail?.kind === 'playlist';
  }

  _libraryLabel() {
    const slot = this.playback?.config?.activeLibrary || 'lib1';
    const num = slot === 'lib3' ? 3 : Number(slot.replace('lib', '')) || 1;
    return this.t('MAIN_LIBRARY_LABEL').replace('{slot}', String(num));
  }

  _toast(message) {
    this.toast = message;
    const timer = this.spCtx?.api?.timer;
    if (this._toastTimer && timer?.clearTimeout) timer.clearTimeout(this._toastTimer);
    if (timer?.setTimeout) {
      this._toastTimer = timer.setTimeout(() => {
        this.toast = '';
        this._toastTimer = null;
      }, 2800);
    }
  }

  _playlistPublicLabel(playlist) {
    const raw = playlist?.public !== undefined ? playlist.public : playlist?.isPublic;
    const isPublic = String(raw) === 'true' || raw === true;
    return this.t(isPublic ? 'MAIN_PLAYLIST_PUBLIC_SHORT' : 'MAIN_PLAYLIST_PRIVATE_SHORT');
  }

  async _refreshPlaylists() {
    try {
      const result = await this._call('getPlaylists');
      this.playlists = asArray(result.playlists?.playlist);
    } catch {
      // 刷新失败不覆盖当前页面内容，操作错误由调用方展示
    }
  }

  /* ---------------- 歌单管理：新建 / 编辑 / 删除 ---------------- */

  _openCreatePlaylist() {
    if (this._isAbs) return;
    this.playlistEditDialog = {
      mode: 'create',
      id: null,
      name: '',
      comment: '',
      isPublic: false,
      submitting: false,
      error: '',
    };
  }

  _openEditPlaylist(playlist) {
    if (this._isAbs) return;
    this.playlistEditDialog = {
      mode: 'edit',
      id: playlist.id,
      name: playlist.name || playlist.title || '',
      comment: playlist.comment || '',
      isPublic: String(playlist.public !== undefined ? playlist.public : playlist.isPublic) === 'true'
        || playlist.public === true || playlist.isPublic === true,
      submitting: false,
      error: '',
    };
  }

  async _submitPlaylistEdit() {
    const form = this.playlistEditDialog;
    if (!form || form.submitting) return;
    const name = (form.name || '').trim();
    if (!name) {
      this.playlistEditDialog = { ...form, error: this.t('MAIN_PLAYLIST_EMPTY_NAME') };
      return;
    }
    this.playlistEditDialog = { ...form, submitting: true, error: '' };
    try {
      const api = this.spCtx.api;
      const config = this._config();
      if (form.mode === 'create') {
        const res = await subsonicCreatePlaylist(api, config, { name });
        const createdId = res?.playlist?.id || null;
        // 官方 createPlaylist 仅支持 name / songId，备注与公开性用 updatePlaylist 补齐
        if (createdId && (form.comment.trim() || form.isPublic)) {
          await subsonicUpdatePlaylist(api, config, {
            playlistId: createdId,
            comment: form.comment.trim(),
            isPublic: form.isPublic,
          });
        }
        this.playlistEditDialog = null;
        await this._refreshPlaylists();
        this._toast(this.t('MAIN_PLAYLIST_CREATED'));
        if (createdId) await this.openPlaylist(createdId);
      } else {
        await subsonicUpdatePlaylist(api, config, {
          playlistId: form.id,
          name,
          comment: form.comment.trim(),
          isPublic: form.isPublic,
        });
        this.playlistEditDialog = null;
        await this._refreshPlaylists();
        if (this._isPlaylistDetail && this.detail.id === form.id) {
          this.detail = {
            ...this.detail,
            title: name,
            comment: form.comment.trim(),
            public: form.isPublic,
          };
        }
        this._toast(this.t('MAIN_PLAYLIST_UPDATED'));
      }
    } catch (error) {
      this.playlistEditDialog = {
        ...this.playlistEditDialog,
        submitting: false,
        error: `${this.t('MAIN_ERROR_PREFIX')}${error?.message || String(error)}`,
      };
    }
  }

  _confirmDeletePlaylist(playlist) {
    if (this._isAbs) return;
    this.confirmDialog = {
      kind: 'deletePlaylist',
      playlist,
      message: this.t('MAIN_PLAYLIST_DELETE_CONFIRM').replace('{name}', playlist.name || playlist.title || ''),
      submitting: false,
      error: '',
    };
  }

  async _submitConfirm() {
    const dlg = this.confirmDialog;
    if (!dlg || dlg.submitting) return;
    if (dlg.kind === 'batch') {
      this.confirmDialog = null;
      await dlg.action?.();
      return;
    }
    if (dlg.kind !== 'deletePlaylist') return;
    this.confirmDialog = { ...dlg, submitting: true, error: '' };
    try {
      await subsonicDeletePlaylist(this.spCtx.api, this._config(), dlg.playlist.id);
      this.confirmDialog = null;
      if (this._isPlaylistDetail && this.detail.id === dlg.playlist.id) {
        this.detail = null;
        this.view = 'browse';
        this.tab = 'playlists';
      }
      await this._refreshPlaylists();
      this._toast(this.t('MAIN_PLAYLIST_DELETED'));
    } catch (error) {
      this.confirmDialog = {
        ...this.confirmDialog,
        submitting: false,
        error: `${this.t('MAIN_ERROR_PREFIX')}${error?.message || String(error)}`,
      };
    }
  }

  /* ---------------- 任意页面：加入歌单 / 仅加入队列 ---------------- */

  _openAddToPlaylist(songs) {
    if (this._isAbs || !this._config()?.apiBase) return;
    const list = (songs || []).filter((song) => song && song.id);
    if (list.length === 0) return;
    this.playlistDialog = {
      songs: list,
      selectedIds: new Set(),
      newName: '',
      newComment: '',
      newPublic: false,
      submitting: false,
      error: '',
    };
    // 从搜索/专辑等页面直接打开时可能尚未加载歌单列表，按需拉取当前库的歌单
    if (this.playlists.length === 0) this._refreshPlaylists();
  }

  _toggleDialogPlaylist(id) {
    const dlg = this.playlistDialog;
    if (!dlg) return;
    const next = new Set(dlg.selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.playlistDialog = { ...dlg, selectedIds: next, error: '' };
  }

  /** 不加歌单，仅把歌曲加入当前播放队列 */
  _onlyQueueFromDialog() {
    const dlg = this.playlistDialog;
    if (!dlg || dlg.submitting) return;
    this.playlistDialog = null;
    const queued = this._queuedSongKeys();
    const pending = dlg.songs.filter((song) => !queued.has(this._songKey(song)));
    if (pending.length) player.enqueue(pending);
    this._toast(`${this.t('MAIN_ADD_QUEUE')} ${pending.length} ${this.t('MAIN_TRACK_COUNT')}`);
  }

  async _submitAddToPlaylist() {
    const dlg = this.playlistDialog;
    if (!dlg || dlg.submitting) return;
    const newName = (dlg.newName || '').trim();
    if (dlg.selectedIds.size === 0 && !newName) {
      this.playlistDialog = { ...dlg, error: this.t('MAIN_PLAYLIST_SELECT_HINT') };
      return;
    }
    const songIds = dlg.songs.map((song) => song.id).filter(Boolean);
    this.playlistDialog = { ...dlg, submitting: true, error: '' };
    try {
      const api = this.spCtx.api;
      const config = this._config();
      let addedTo = 0;
      let created = false;
      for (const id of dlg.selectedIds) {
        // 按官方 updatePlaylist 增量加歌；先核对已有条目，避免重复写入
        const detail = await this._call('getPlaylist', { id });
        const existing = new Set(asArray(detail.playlist?.entry).map((entry) => String(entry.id)));
        const toAdd = songIds.filter((songId) => !existing.has(String(songId)));
        if (toAdd.length) {
          await subsonicUpdatePlaylist(api, config, { playlistId: id, songIdsToAdd: toAdd });
        }
        addedTo += 1;
      }
      if (newName) {
        const res = await subsonicCreatePlaylist(api, config, { name: newName, songIds });
        const createdId = res?.playlist?.id || null;
        if (createdId && (dlg.newComment.trim() || dlg.newPublic)) {
          await subsonicUpdatePlaylist(api, config, {
            playlistId: createdId,
            comment: dlg.newComment.trim(),
            isPublic: dlg.newPublic,
          });
        }
        created = true;
      }
      this.playlistDialog = null;
      await this._refreshPlaylists();
      if (this._isPlaylistDetail) await this.openPlaylist(this.detail.id);
      const suffix = addedTo + (created ? 1 : 0);
      this._toast(`${this.t('MAIN_PLAYLIST_SAVED')} (${suffix})`);
    } catch (error) {
      this.playlistDialog = {
        ...this.playlistDialog,
        submitting: false,
        error: `${this.t('MAIN_ERROR_PREFIX')}${error?.message || String(error)}`,
      };
    }
  }

  /* ---------------- 歌单详情：从歌单移除歌曲 ---------------- */

  async _removeSongFromPlaylist(_song, index) {
    if (!this._isPlaylistDetail) return;
    try {
      await subsonicUpdatePlaylist(this.spCtx.api, this._config(), {
        playlistId: this.detail.id,
        songIndexesToRemove: [index],
      });
      this.selectedSongs = new Set();
      this.songPage = 0;
      await this.openPlaylist(this.detail.id);
      await this._refreshPlaylists();
      this._toast(this.t('MAIN_PLAYLIST_REMOVED'));
    } catch (error) {
      this._toast(`${this.t('MAIN_ERROR_PREFIX')}${error?.message || String(error)}`);
    }
  }

  _removeSelectedFromPlaylist() {
    if (!this._isPlaylistDetail) return;
    const indexes = [];
    (this.detail.songs || []).forEach((song, index) => {
      if (this.selectedSongs.has(this._songKey(song))) indexes.push(index);
    });
    if (indexes.length === 0) return;
    this._askBatchConfirm('MAIN_BATCH_PLAYLIST_REMOVE_MSG', indexes.length, async () => {
      try {
        const fresh = [];
        (this.detail.songs || []).forEach((song, index) => {
          if (this.selectedSongs.has(this._songKey(song))) fresh.push(index);
        });
        if (fresh.length === 0) return;
        await subsonicUpdatePlaylist(this.spCtx.api, this._config(), {
          playlistId: this.detail.id,
          songIndexesToRemove: fresh,
        });
        this.selectedSongs = new Set();
        this.songPage = 0;
        await this.openPlaylist(this.detail.id);
        await this._refreshPlaylists();
        this._toast(this.t('MAIN_PLAYLIST_REMOVED'));
      } catch (error) {
        this._toast(`${this.t('MAIN_ERROR_PREFIX')}${error?.message || String(error)}`);
      }
    });
  }

  _openSettings() {
    this.spCtx?.api?.window?.open({
      componentName: 'zmusic-config',
      title: this.t('CFG_TITLE_EDIT'),
      customParam: { widgetId: this._widgetId },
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

  /** 继续收听页点书：按 ABS 服务端进度直接续播对应章节与章节内偏移 */
  async _continueBook(id) {
    this.loading = true;
    this.requestUpdate();
    try {
      await player.loadAbsBook(id);
      this._toast(this.t('ABS_CONTINUE_STARTED'));
    } catch (error) {
      this._toast(`${this.t('MAIN_ERROR_PREFIX')}${error?.message || String(error)}`);
      await this.openAlbum(id);
      return;
    } finally {
      this.loading = false;
      this.requestUpdate();
    }
  }

  /** ABS 书籍详情：完全按书籍逻辑展示，不含歌单式批量选择与加入队列 */
  _absDetail() {
    const detail = this.detail || {};
    const list = detail.songs || [];
    const progress = detail.progress;
    const currentTime = Math.max(0, Number(progress?.currentTime) || 0);
    const resumeIndex = list.findIndex((s) =>
      currentTime >= (Number(s.abs?.startOffset) || 0) && currentTime < (Number(s.abs?.endOffset) || 0));
    const resumeLabel = resumeIndex >= 0
      ? this.t('ABS_RESUME_CHAPTER').replace('{chapter}', String(resumeIndex + 1))
      : this.t('ABS_RESUME_BOOK');
    return html`
      <div class="detail-header">
        <button class="back" @click=${() => this.loadTab(this.tab)}>←</button>
        <div class="detail-cover">
          ${this._mainCover(detail.coverArt ? this._cover(detail.coverArt, 240) : '')}
        </div>
        <div class="detail-title">
          <h2>${detail.title || ''}</h2>
          <div class="album-meta" title=${detail.subtitle || ''}>${detail.subtitle || ''}</div>
          ${detail.description
    ? html`<div class="abs-book-desc" title=${detail.description}>${detail.description}</div>`
    : nothing}
          ${progress ? this._bookProgress({ progress }) : nothing}
        </div>
        <div class="detail-actions">
          <button class="primary small" @click=${() => this._continueBook(detail.id)}>${resumeLabel}</button>
          <button class="small" @click=${() => this._playAbsFromStart(detail.id)}>${this.t('ABS_PLAY_FROM_START')}</button>
        </div>
      </div>
      ${this._absChapterList(list, currentTime)}
    `;
  }

  /** ABS 章节列表：按服务端进度标注已听完 / 正在听 / 未开始，显示书签 */
  _absChapterList(list, currentTime) {
    if (!list || list.length === 0) return html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`;
    const pageInfo = this._songPageInfo(list);
    return html`
      <div class="track-list abs-chapter-list">
        ${pageInfo.visible.map((song, localIndex) => {
    const index = pageInfo.start + localIndex;
    const start = Number(song.abs?.startOffset) || 0;
    const end = Number(song.abs?.endOffset) || start + (Number(song.duration) || 0);
    const finished = end > 0 && currentTime >= end;
    const inProgress = currentTime >= start && currentTime < end;
    const chapterPct = inProgress && end > start
      ? Math.min(100, Math.round((currentTime - start) / (end - start) * 100))
      : 0;
    const statusLabel = finished
      ? this.t('ABS_CHAPTER_FINISHED')
      : inProgress
        ? `${this.t('ABS_CHAPTER_IN_PROGRESS')} ${chapterPct}%`
        : '';
    return html`
            <div class="track-row abs-chapter ${finished ? 'finished' : ''} ${inProgress ? 'in-progress' : ''}">
              <span class="track-index">${index + 1}</span>
              <button
                class="track-main"
                title=${song.title || ''}
                @click=${() => this._playAbsChapter(index)}
              >
                <span class="track-title">${song.title || song.path || '-'}</span>
                <span class="track-sub">${statusLabel || this.t('ABS_CHAPTER_UNREAD')}</span>
              </button>
              ${song.starred
    ? html`<span class="abs-bookmark" title=${this.t('ABS_BOOKMARK')}>♥</span>`
    : nothing}
              <span class="track-duration">${formatDuration(song.duration)}</span>
            </div>
          `;
  })}
      </div>
      ${this._trackPageBar(pageInfo)}
    `;
  }

  /** 从头播放整本书 */
  async _playAbsFromStart(id) {
    try {
      await player.loadAbsBook(id, { chapterIndex: 0 });
      this._toast(this.t('ABS_PLAY_FROM_START_TOAST'));
    } catch (error) {
      this._toast(`${this.t('MAIN_ERROR_PREFIX')}${error?.message || String(error)}`);
    }
  }

  /** 点击章节：从该章开头播放，切章前由播放器自动上报上一段进度 */
  _playAbsChapter(index) {
    const list = this.detail?.songs || [];
    if (!list[index]) return;
    player.playQueue(list, index, {
      type: 'book',
      id: this.detail.id,
      name: this.detail.title,
    });
  }

  /** ABS 官方搜索结果：书籍 / 作者 / 系列 / 标签分组，不含歌曲列表与歌单工具条 */
  _absSearchResult() {
    const { books = [], authors = [], series = [], tags = [] } = this.searchResult || {};
    if (books.length + authors.length + series.length + tags.length === 0) {
      return html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`;
    }
    return html`
      ${books.length
    ? html`<h3>${this.t('ABS_SECTION_BOOKS')}</h3>
        ${this._albumGrid(books.map((item) => this._absAlbum(item)))}`
    : nothing}
      ${authors.length
    ? html`<h3>${this.t('ABS_SECTION_AUTHORS')}</h3>
        <div class="artist-grid">
          ${authors.map((author) => html`
            <button class="artist-card" @click=${() => this._openAbsAuthor(author.id, author.name)}>
              <div class="artist-avatar">${(author.name || '?').slice(0, 1)}</div>
              <div class="album-name" title=${author.name || ''}>${author.name || '-'}</div>
              <div class="album-meta">${author.numBooks || 0} ${this.t('ABS_BOOK_UNIT')}</div>
            </button>
          `)}
        </div>`
    : nothing}
      ${series.length
    ? html`<h3>${this.t('ABS_SECTION_SERIES')}</h3>
        <div class="abs-search-pills">
          ${series.map((item) => html`<button class="small" @click=${() => this._openAbsSeries(item)}>
            ${item.name || '-'}${item.books?.length ? ` (${item.books.length})` : ''}
          </button>`)}
        </div>`
    : nothing}
      ${tags.length
    ? html`<h3>${this.t('ABS_SECTION_TAGS')}</h3>
        <div class="abs-search-pills">
          ${tags.map((tag) => html`<button class="small" @click=${() => this._applyAbsTag(tag)}>${tag}</button>`)}
        </div>`
    : nothing}
    `;
  }

  /** 点击搜索到的作者：GET /api/authors/{id}?include=items,series 展示其书籍 */
  async _openAbsAuthor(id, name) {
    this.loading = true;
    this.requestUpdate();
    try {
      const author = await absGetAuthor(this.spCtx.api, this._config(), id);
      const items = Array.isArray(author?.libraryItems)
        ? author.libraryItems
        : Array.isArray(author?.items) ? author.items : [];
      this.detail = { kind: 'author', id, title: name || author?.name || '' };
      this.albums = items.map((item) => this._absAlbum(item));
      this.view = 'abs-author';
    } catch (error) {
      this._toast(`${this.t('MAIN_ERROR_PREFIX')}${error?.message || String(error)}`);
    } finally {
      this.loading = false;
      this.requestUpdate();
    }
  }

  /** 点击搜索到的系列：展示该系列下的书籍 */
  _openAbsSeries(series) {
    const books = Array.isArray(series?.books) ? series.books : [];
    this.detail = { kind: 'series', id: series?.id, title: series?.name || '' };
    this.albums = books.map((item) => this._absAlbum(item));
    this.view = 'abs-author';
  }

  /** 点击搜索到的标签：切到有声书库并按标签筛选 */
  async _applyAbsTag(tag) {
    const value = String(tag || '');
    this.query = value;
    this.tab = 'albums';
    this.view = 'browse';
    this.tabFilter = '';
    this.error = '';
    this.loading = true;
    this.requestUpdate();
    try {
      if (this.albums.length === 0) await this._loadAbsTab('albums');
      this.tabFilter = value;
    } finally {
      this.loading = false;
      this.requestUpdate();
    }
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
                ${this._mainCover(cover)}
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

  /** 当前歌曲列表的分页信息（超一页才翻页，序号仍按全量位置显示） */
  _songPageInfo(songs) {
    const total = (songs || []).length;
    const totalPages = Math.max(1, Math.ceil(total / MAIN_PAGE_SIZE));
    const page = Math.min(Math.max(0, this.songPage || 0), totalPages - 1);
    const start = page * MAIN_PAGE_SIZE;
    return {
      page,
      totalPages,
      start,
      visible: (songs || []).slice(start, start + MAIN_PAGE_SIZE),
      total,
    };
  }

  _setSongPage(page) {
    this.songPage = Math.max(0, page);
  }

  _trackPageBar(info) {
    const first = info.page === 0;
    const last = info.page >= info.totalPages - 1;
    const text = this.t('MAIN_PAGE_INFO')
      .replace('{count}', String(info.total))
      .replace('{page}', String(info.page + 1))
      .replace('{total}', String(info.totalPages))
      .replace('{from}', String(info.start + 1))
      .replace('{to}', String(info.start + info.visible.length));
    return html`
      <div class="track-page-bar">
        <button class="page-btn" title=${this.t('WIDGET_PAGE_FIRST')} ?disabled=${first} @click=${() => this._setSongPage(0)}>«</button>
        <button class="page-btn" title=${this.t('WIDGET_PAGE_PREV')} ?disabled=${first} @click=${() => this._setSongPage(info.page - 1)}>‹</button>
        <span class="page-info" title=${text}>${text}</span>
        <button class="page-btn" title=${this.t('WIDGET_PAGE_NEXT')} ?disabled=${last} @click=${() => this._setSongPage(info.page + 1)}>›</button>
        <button class="page-btn" title=${this.t('WIDGET_PAGE_LAST')} ?disabled=${last} @click=${() => this._setSongPage(info.totalPages - 1)}>»</button>
      </div>
    `;
  }

  /** 所有歌曲列表共用的批量选择/加入队列/加入歌单工具条 */
  _selectionToolbar(songs, options = {}) {
    const list = songs || [];
    const pageInfo = this._songPageInfo(list);
    const queued = this._queuedSongKeys();
    const selected = this.selectedSongs;
    const inList = list.filter((song) => selected.has(this._songKey(song)));
    const inPage = pageInfo.visible.filter((song) => selected.has(this._songKey(song)));
    const pending = inList.filter((song) => !queued.has(this._songKey(song)));
    const removable = inList.filter((song) => queued.has(this._songKey(song)));
    const addedCount = list.filter((song) => queued.has(this._songKey(song))).length;
    const inPlaylist = Boolean(options.inPlaylist);
    return html`
      <div class="search-select-bar">
        <button
          class="small"
          ?disabled=${pageInfo.visible.length === 0 || inPage.length === pageInfo.visible.length}
          @click=${() => this._selectAllSongs(pageInfo.visible)}
        >${this.t('MAIN_SELECT_ALL')}</button>
        <button
          class="small"
          ?disabled=${inList.length === 0}
          @click=${this._clearSelection}
        >${this.t('MAIN_CLEAR_SELECTION')}</button>
        <button
          class="primary small"
          ?disabled=${pending.length === 0}
          @click=${() => this._addSelectedSongs(list)}
        >${this.t('MAIN_ADD_SELECTED')}${pending.length ? ` (${pending.length})` : ''}</button>
        <button
          class="small"
          ?disabled=${removable.length === 0}
          @click=${() => this._removeSelectedSongs(list)}
        >${this.t('MAIN_REMOVE_SELECTED')}${removable.length ? ` (${removable.length})` : ''}</button>
        ${this._isAbs
    ? nothing
    : html`<button
              class="small pl-btn"
              ?disabled=${inList.length === 0}
              @click=${() => this._openAddToPlaylist(inList)}
            >${this.t('MAIN_ADD_SELECTED_TO_PLAYLIST')}${inList.length ? ` (${inList.length})` : ''}</button>`}
        ${inPlaylist
    ? html`<button
              class="small danger"
              ?disabled=${inList.length === 0}
              @click=${this._removeSelectedFromPlaylist}
            >${this.t('MAIN_REMOVE_SELECTED_FROM_PLAYLIST')}${inList.length ? ` (${inList.length})` : ''}</button>`
    : nothing}
        <span class="search-select-status">
          ${this.t('MAIN_SELECTED')} ${inList.length} ${this.t('MAIN_TRACK_COUNT')}${inList.length - inPage.length > 0 ? ` ${this.t('MAIN_SELECTED_OTHER_PAGES').replace('{count}', String(inList.length - inPage.length))}` : ''} ·
          ${this.t('MAIN_QUEUED')} ${addedCount} ${this.t('MAIN_TRACK_COUNT')} ·
          ${this.t('MAIN_TOTAL')} ${list.length} ${this.t('MAIN_TRACK_COUNT')}
        </span>
      </div>
    `;
  }

  _trackList(songs, options = {}) {
    if (!songs || songs.length === 0) {
      return options.allowEmpty ? nothing : html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`;
    }
    const queued = options.markQueued === false ? null : this._queuedSongKeys();
    const selectable = options.selectable !== false;
    const inPlaylist = Boolean(options.inPlaylist);
    const pageInfo = this._songPageInfo(songs);
    return html`
      <div class="track-list">
        ${pageInfo.visible.map(
    (song, localIndex) => {
      const index = pageInfo.start + localIndex;
      const key = this._songKey(song);
      const isQueued = queued ? queued.has(key) : false;
      const isSelected = selectable ? this.selectedSongs.has(key) : false;
      return html`
            <div class="track-row ${selectable ? 'selectable' : ''} ${isQueued ? 'queued' : ''}">
              ${selectable
    ? html`<button
                  class="track-check ${isSelected ? 'checked' : ''}"
                  role="checkbox"
                  aria-checked=${String(isSelected)}
                  title=${this.t('MAIN_SELECT_SONG')}
                  @click=${() => this._toggleSongSelection(song)}
                >${isSelected ? '✓' : ''}</button>`
    : nothing}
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
              ${this._isAbs
    ? nothing
    : html`<button
                  class="row-btn pl"
                  title=${this.t('MAIN_ADD_TO_PLAYLIST')}
                  @click=${() => this._openAddToPlaylist([song])}
                >${this.t('MAIN_ADD_TO_PLAYLIST')}</button>`}
              ${inPlaylist
    ? html`<button
                  class="row-btn danger"
                  title=${this.t('MAIN_REMOVE_FROM_PLAYLIST')}
                  @click=${() => this._removeSongFromPlaylist(song, index)}
                >×</button>`
    : nothing}
              <button
                class="row-btn ${isQueued ? 'added' : ''}"
                title=${isQueued ? this.t('MAIN_CLICK_TO_REMOVE') : this.t('MAIN_ADD_QUEUE')}
                @click=${() => this._toggleQueueSong(song)}
              >${isQueued ? `✓ ${this.t('MAIN_QUEUED')}` : '+'}</button>
            </div>
          `;
    },
  )}
      </div>
      ${this._trackPageBar(pageInfo)}
    `;
  }

  _modals() {
    const dlg = this.playlistDialog;
    const edit = this.playlistEditDialog;
    const confirm = this.confirmDialog;
    if (dlg) {
      const currentIds = this._isPlaylistDetail
        ? new Set((this.detail.songs || []).map((song) => String(song.id)))
        : new Set();
      return html`
        <div class="modal-mask" @click=${() => { if (!dlg.submitting) this.playlistDialog = null; }}>
          <div class="modal" @click=${(event) => event.stopPropagation()}>
            <div class="modal-title">
              ${this.t('MAIN_PLAYLIST_DIALOG_TITLE')}
              <span class="modal-sub">(${dlg.songs.length} ${this.t('MAIN_TRACK_COUNT')} · ${this._libraryLabel()})</span>
            </div>
            <div class="modal-hint">${this.t('MAIN_PLAYLIST_DIALOG_HINT')}</div>
            <div class="modal-section-label">${this.t('MAIN_PLAYLIST_EXISTING')}</div>
            <div class="modal-list">
              ${this.playlists.length === 0
    ? html`<div class="modal-empty">${this.t('MAIN_EMPTY')}</div>`
    : this.playlists.map(
      (playlist) => {
        const checked = dlg.selectedIds.has(playlist.id);
        const allIn = currentIds.size > 0
              && dlg.songs.every((song) => currentIds.has(String(song.id)));
        return html`
                  <button
                    class="modal-pick ${checked ? 'checked' : ''}"
                    @click=${() => this._toggleDialogPlaylist(playlist.id)}
                  >
                    <span class="pick-check">${checked ? '✓' : ''}</span>
                    <span class="pick-name">${playlist.name || '-'}</span>
                    ${allIn ? html`<span class="pick-tag">${this.t('MAIN_PLAYLIST_ALREADY_IN')}</span>` : nothing}
                    <span class="pick-meta">${playlist.songCount || 0} ${this.t('MAIN_TRACK_COUNT')} · ${this._playlistPublicLabel(playlist)}</span>
                  </button>
                `;
      },
    )}
            </div>
            <div class="modal-divider"></div>
            <div class="modal-section-label">${this.t('MAIN_PLAYLIST_NEW_OPTION')}</div>
            <input
              type="text"
              placeholder=${this.t('MAIN_PLAYLIST_NAME')}
              .value=${dlg.newName}
              @input=${(event) => {
    this.playlistDialog = { ...this.playlistDialog, newName: event.target.value, error: '' };
  }}
            />
            <input
              type="text"
              placeholder=${this.t('MAIN_PLAYLIST_COMMENT')}
              .value=${dlg.newComment}
              @input=${(event) => {
    this.playlistDialog = { ...this.playlistDialog, newComment: event.target.value };
  }}
            />
            <label class="modal-check">
              <input
                type="checkbox"
                .checked=${dlg.newPublic}
                @change=${(event) => {
    this.playlistDialog = { ...this.playlistDialog, newPublic: event.target.checked };
  }}
              />
              ${this.t('MAIN_PLAYLIST_PUBLIC')}
            </label>
            ${dlg.error ? html`<div class="modal-error">${dlg.error}</div>` : nothing}
            <div class="modal-actions">
              <button ?disabled=${dlg.submitting} @click=${this._onlyQueueFromDialog}>${this.t('MAIN_PLAYLIST_ONLY_QUEUE')}</button>
              <button ?disabled=${dlg.submitting} @click=${() => { this.playlistDialog = null; }}>${this.t('MAIN_CANCEL')}</button>
              <button class="primary" ?disabled=${dlg.submitting} @click=${this._submitAddToPlaylist}>${this.t('MAIN_PLAYLIST_SAVE')}</button>
            </div>
          </div>
        </div>
      `;
    }
    if (edit) {
      return html`
        <div class="modal-mask" @click=${() => { if (!edit.submitting) this.playlistEditDialog = null; }}>
          <div class="modal" @click=${(event) => event.stopPropagation()}>
            <div class="modal-title">
              ${this.t(edit.mode === 'create' ? 'MAIN_CREATE_PLAYLIST' : 'MAIN_EDIT_PLAYLIST')}
              <span class="modal-sub">(${this._libraryLabel()})</span>
            </div>
            <input
              type="text"
              placeholder=${this.t('MAIN_PLAYLIST_NAME')}
              .value=${edit.name}
              @input=${(event) => {
    this.playlistEditDialog = { ...this.playlistEditDialog, name: event.target.value, error: '' };
  }}
            />
            <input
              type="text"
              placeholder=${this.t('MAIN_PLAYLIST_COMMENT')}
              .value=${edit.comment}
              @input=${(event) => {
    this.playlistEditDialog = { ...this.playlistEditDialog, comment: event.target.value };
  }}
            />
            <label class="modal-check">
              <input
                type="checkbox"
                .checked=${edit.isPublic}
                @change=${(event) => {
    this.playlistEditDialog = { ...this.playlistEditDialog, isPublic: event.target.checked };
  }}
              />
              ${this.t('MAIN_PLAYLIST_PUBLIC')}
            </label>
            ${edit.error ? html`<div class="modal-error">${edit.error}</div>` : nothing}
            <div class="modal-actions">
              <button ?disabled=${edit.submitting} @click=${() => { this.playlistEditDialog = null; }}>${this.t('MAIN_CANCEL')}</button>
              <button class="primary" ?disabled=${edit.submitting} @click=${this._submitPlaylistEdit}>${this.t('MAIN_CONFIRM')}</button>
            </div>
          </div>
        </div>
      `;
    }
    if (confirm) {
      return html`
        <div class="modal-mask" @click=${() => { if (!confirm.submitting) this.confirmDialog = null; }}>
          <div class="modal compact" @click=${(event) => event.stopPropagation()}>
            <div class="modal-title">${confirm.title || this.t('MAIN_DELETE_PLAYLIST')}</div>
            <div class="modal-hint">${confirm.message}</div>
            ${confirm.error ? html`<div class="modal-error">${confirm.error}</div>` : nothing}
            <div class="modal-actions">
              <button ?disabled=${confirm.submitting} @click=${() => { this.confirmDialog = null; }}>${this.t('MAIN_CANCEL')}</button>
              <button
                class=${confirm.kind === 'deletePlaylist' ? 'danger' : 'primary'}
                ?disabled=${confirm.submitting}
                @click=${this._submitConfirm}
              >${this.t('MAIN_CONFIRM')}</button>
            </div>
          </div>
        </div>
      `;
    }
    return nothing;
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

    if (this._isAbs && this.view === 'abs-author') {
      return html`
        <div class="detail-header">
          <button class="back" @click=${() => this.loadTab('search')}>←</button>
          <h2>${this.detail?.title || ''}</h2>
        </div>
        ${this._albumGrid(this.albums)}
      `;
    }

    if (this.view === 'detail') {
      if (this._isAbs) return this._absDetail();
      const detail = this.detail || {};
      const list = detail.songs || [];
      const queued = this._queuedSongKeys();
      const pendingCount = list.filter((song) => !queued.has(this._songKey(song))).length;
      const queuedCount = list.length - pendingCount;
      const isPlaylist = detail.kind === 'playlist';
      const metaParts = [detail.subtitle];
      if (isPlaylist) {
        metaParts.push(this._playlistPublicLabel(detail));
        if (detail.comment) metaParts.push(detail.comment);
      }
      return html`
        <div class="detail-header">
          <button class="back" @click=${() => this.loadTab(this.tab)}>←</button>
          <div class="detail-cover">
            ${this._mainCover(detail.coverArt ? this._cover(detail.coverArt, 240) : '')}
          </div>
          <div class="detail-title">
            <h2>${detail.title || ''}</h2>
            <div class="album-meta" title=${metaParts.filter(Boolean).join(' · ')}>${metaParts.filter(Boolean).join(' · ')}</div>
          </div>
          <div class="detail-actions">
            <button class="primary small" @click=${this._playAll}>${this._t('MAIN_PLAY_ALL')}</button>
            <button class="small" ?disabled=${pendingCount === 0} @click=${() => this._addAllSongs(list)}>${this.t('MAIN_ADD_ALL')}</button>
            <button class="small" ?disabled=${queuedCount === 0} @click=${() => this._removeAllSongs(list)}>${this.t('MAIN_REMOVE_ALL')}</button>
            ${isPlaylist
    ? html`<button class="small" @click=${() => this._openEditPlaylist(detail)}>${this.t('MAIN_EDIT_PLAYLIST')}</button>
                <button class="small danger" @click=${() => this._confirmDeletePlaylist(detail)}>${this.t('MAIN_DELETE_PLAYLIST')}</button>`
    : this._isAbs
      ? nothing
      : html`<button class="small" @click=${() => this._openAddToPlaylist(list)}>${this.t('MAIN_ADD_TO_PLAYLIST')}</button>`}
          </div>
        </div>
        ${this._selectionToolbar(list, { inPlaylist: isPlaylist })}
        ${this._trackList(list, { inPlaylist: isPlaylist })}
      `;
    }

    if (this._isAbs && this.tab === 'series') return this._seriesGroups();
    if (['newest', 'albums', 'series', 'favorites'].includes(this.tab)) {
      const fields = this._isAbs
        ? ['name', 'artist', 'subtitle', 'series', 'tags']
        : ['name', 'artist'];
      const { items, active } = this._filterByTabFilter(this.albums, fields);
      return html`
        ${active ? this._filterBanner(this.albums.length, items.length) : nothing}
        ${this._albumGrid(items)}
      `;
    }
    if (this.tab === 'artists') {
      const { items, active } = this._filterByTabFilter(this.artists, ['name']);
      return html`
        ${active ? this._filterBanner(this.artists.length, items.length) : nothing}
        ${this._artistGrid(items)}
      `;
    }
    if (this.tab === 'playlists') {
      const { items, active } = this._filterByTabFilter(this.playlists, ['name', 'comment']);
      return html`
        ${active ? this._filterBanner(this.playlists.length, items.length) : nothing}
        <div class="playlist-toolbar">
          <span class="playlist-toolbar-label">${this._libraryLabel()} · ${items.length} ${this.t('MAIN_SECTION_PLAYLISTS')}</span>
          <button class="primary small" @click=${this._openCreatePlaylist}>+ ${this.t('MAIN_CREATE_PLAYLIST')}</button>
        </div>
        ${items.length === 0
    ? html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`
    : html`<div class="playlist-grid">
              ${items.map(
    (playlist) => html`
                <div class="playlist-card">
                  <button class="playlist-open" title=${playlist.name || ''} @click=${() => this.openPlaylist(playlist.id)}>
                    <span class="playlist-icon">♫</span>
                    <span class="playlist-meta">
                      <span class="playlist-name">${playlist.name || '-'}</span>
                      <span class="album-meta">${playlist.songCount || 0} ${this.t('MAIN_TRACK_COUNT')} · ${this._playlistPublicLabel(playlist)}</span>
                    </span>
                  </button>
                  <div class="playlist-card-actions">
                    <button class="icon-btn" title=${this.t('MAIN_EDIT_PLAYLIST')} @click=${() => this._openEditPlaylist(playlist)}>✎</button>
                    <button class="icon-btn danger" title=${this.t('MAIN_DELETE_PLAYLIST')} @click=${() => this._confirmDeletePlaylist(playlist)}>×</button>
                  </div>
                </div>
              `,
  )}
            </div>`}
      `;
    }
    if (this.tab === 'search') {
      if (!this.searchResult) return html`<div class="empty">${this.t('MAIN_EMPTY')}</div>`;
      if (this._isAbs) return this._absSearchResult();
      return html`
        ${this.searchResult.albums.length
    ? html`<h3>${this._t('MAIN_SECTION_ALBUMS')}</h3>${this._albumGrid(this.searchResult.albums)}`
    : nothing}
        ${this.searchResult.artists.length
    ? html`<h3>${this.t('MAIN_SECTION_ARTISTS')}</h3>${this._artistGrid(this.searchResult.artists)}`
    : nothing}
        ${this.searchResult.songs.length
    ? html`<h3>${this._t('MAIN_SECTION_TRACKS')}</h3>
        ${this._selectionToolbar(this.searchResult.songs)}
        ${this._trackList(this.searchResult.songs)}`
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
    const cover = player.currentCoverCandidates(120);
    const duration = this.playback.duration || (song ? song.duration : 0) || 0;
    const mode = this.playback.mode || 'sequence';
    const abs = this._isAbs;
    return html`
      <div class="player-bar">
        <div class="player-song">
          ${this._mainCover(cover, true)}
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
          .artist-card {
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
          .artist-card {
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
            overflow: hidden;
            background: #1b1530;
          }
          .no-cover img {
            width: 100%;
            height: 100%;
            object-fit: contain;
            display: block;
          }
          .no-cover.lib-lib1 img {
            object-fit: cover;
            transform: scale(1.3);
          }
          .no-cover.small {
            width: 44px;
            height: 44px;
            border-radius: 6px;
            flex-shrink: 0;
          }
          .no-cover.fallback {
            display: none;
          }
          .no-cover.fallback.show {
            display: flex;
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
          .filter-banner {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            margin-bottom: 12px;
            padding: 8px 12px;
            border-radius: 8px;
            background: var(--panel);
            border: 1px solid var(--line);
            font-size: 12px;
            color: var(--muted);
          }
          .playlist-toolbar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            margin-bottom: 12px;
          }
          .playlist-toolbar-label {
            font-size: 12px;
            color: var(--muted);
          }
          .playlist-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
            gap: 12px;
          }
          .playlist-card {
            display: flex;
            align-items: center;
            background: var(--panel);
            border-radius: 10px;
            border: 1px solid var(--line);
            -webkit-backdrop-filter: blur(10px);
            backdrop-filter: blur(10px);
            overflow: hidden;
            min-width: 0;
          }
          .playlist-open {
            flex: 1;
            min-width: 0;
            display: flex;
            align-items: center;
            gap: 10px;
            border: none;
            background: transparent;
            padding: 10px;
            text-align: left;
            color: var(--fg);
          }
          .playlist-open:hover {
            border-color: transparent;
            background: rgba(127, 127, 127, 0.08);
          }
          .playlist-meta {
            display: flex;
            flex-direction: column;
            gap: 3px;
            min-width: 0;
            flex: 1;
          }
          .playlist-card-actions {
            display: flex;
            align-items: center;
            gap: 2px;
            padding-right: 6px;
            flex-shrink: 0;
          }
          .icon-btn {
            border: none;
            background: transparent;
            color: var(--muted);
            padding: 5px 7px;
            font-size: 14px;
            line-height: 1;
          }
          .icon-btn:hover {
            color: #2563eb;
            border-color: transparent;
          }
          .icon-btn.danger:hover,
          button.danger {
            color: #dc2626;
          }
          button.danger {
            border-color: rgba(220, 38, 38, 0.35);
          }
          button.danger:hover {
            border-color: #dc2626;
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
            display: block;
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
          .abs-chapter.in-progress {
            background: rgba(37, 99, 235, 0.12);
          }
          .abs-chapter.in-progress .track-title,
          .abs-chapter.in-progress .track-sub,
          .abs-bookmark {
            color: #2563eb;
          }
          .abs-chapter.finished .track-title,
          .abs-chapter.finished .track-sub {
            color: var(--muted);
          }
          .abs-bookmark {
            font-size: 13px;
            flex-shrink: 0;
          }
          .abs-book-desc {
            font-size: 11px;
            line-height: 1.5;
            color: var(--muted);
            margin-top: 4px;
            display: -webkit-box;
            -webkit-line-clamp: 2;
            -webkit-box-orient: vertical;
            overflow: hidden;
          }
          .abs-search-pills {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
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
            white-space: nowrap;
          }
          .row-btn.added {
            color: #16a34a;
            font-size: 11px;
          }
          .row-btn.pl {
            color: var(--muted);
            font-size: 11px;
          }
          .row-btn.pl:hover {
            color: #2563eb;
            border-color: transparent;
          }
          .row-btn.danger {
            color: #dc2626;
            font-size: 15px;
          }
          .row-btn.danger:hover {
            border-color: transparent;
          }
          .row-btn:disabled {
            cursor: default;
          }
          button.pl-btn {
            border-color: rgba(37, 99, 235, 0.35);
            color: #2563eb;
          }
          .page.dark button.pl-btn {
            color: #93c5fd;
            border-color: rgba(147, 197, 253, 0.35);
          }
          .search-select-bar {
            display: flex;
            align-items: center;
            flex-wrap: wrap;
            gap: 6px;
            margin-bottom: 8px;
          }
          .search-select-status {
            margin-left: auto;
            font-size: 11px;
            color: var(--muted);
          }
          .track-page-bar {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            margin-top: 10px;
            padding-top: 8px;
            border-top: 1px solid var(--line);
          }
          .page-btn {
            width: 26px;
            height: 26px;
            border-radius: 6px;
            border: 1px solid var(--line);
            background: var(--chip);
            color: var(--fg);
            font-size: 13px;
            line-height: 1;
            cursor: pointer;
            padding: 0;
            flex-shrink: 0;
          }
          .page-btn:hover:not(:disabled) {
            background: rgba(59, 130, 246, 0.18);
            border-color: rgba(59, 130, 246, 0.5);
          }
          .page-btn:disabled {
            opacity: 0.35;
            cursor: default;
          }
          .page-info {
            font-size: 11px;
            color: var(--muted);
            font-variant-numeric: tabular-nums;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            text-align: center;
          }
          .track-row.selectable {
            gap: 8px;
          }
          .track-check {
            width: 18px;
            height: 18px;
            flex-shrink: 0;
            border: 1px solid var(--line);
            border-radius: 3px;
            background: var(--chip);
            color: #fff;
            font-size: 12px;
            line-height: 1;
            padding: 0;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            justify-content: center;
          }
          .track-check.checked {
            background: #2563eb;
            border-color: #2563eb;
          }
          .track-row.queued {
            background: rgba(22, 163, 74, 0.1);
          }
          .modal-mask {
            position: fixed;
            inset: 0;
            background: rgba(0, 0, 0, 0.45);
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 16px;
            z-index: 50;
          }
          .modal {
            width: 440px;
            max-width: 100%;
            max-height: 86vh;
            overflow-y: auto;
            box-sizing: border-box;
            background: var(--panel);
            color: var(--fg);
            border: 1px solid var(--line);
            border-radius: 12px;
            padding: 16px;
            box-shadow: 0 14px 42px rgba(0, 0, 0, 0.28);
            -webkit-backdrop-filter: blur(16px);
            backdrop-filter: blur(16px);
          }
          .modal.compact {
            width: 360px;
          }
          .modal-title {
            font-size: 15px;
            font-weight: 700;
          }
          .modal-sub {
            font-size: 11px;
            font-weight: 400;
            color: var(--muted);
          }
          .modal-hint {
            font-size: 11px;
            color: var(--muted);
            line-height: 1.5;
            margin-top: 8px;
          }
          .modal-section-label {
            font-size: 11px;
            font-weight: 600;
            color: var(--muted);
            margin: 12px 0 6px;
          }
          .modal-list {
            display: flex;
            flex-direction: column;
            gap: 4px;
            max-height: 190px;
            overflow-y: auto;
          }
          .modal-empty {
            font-size: 12px;
            color: var(--muted);
            padding: 6px 0;
          }
          .modal-pick {
            display: flex;
            align-items: center;
            gap: 8px;
            width: 100%;
            box-sizing: border-box;
            padding: 6px 8px;
            border: 1px solid var(--line);
            background: var(--chip);
            color: var(--fg);
            text-align: left;
          }
          .modal-pick.checked {
            border-color: #2563eb;
            background: rgba(37, 99, 235, 0.1);
          }
          .pick-check {
            width: 16px;
            height: 16px;
            border: 1px solid var(--line);
            border-radius: 3px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 11px;
            flex-shrink: 0;
          }
          .modal-pick.checked .pick-check {
            background: #2563eb;
            border-color: #2563eb;
            color: #fff;
          }
          .pick-name {
            flex: 1;
            min-width: 0;
            font-size: 12px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .pick-tag {
            font-size: 10px;
            color: #16a34a;
            flex-shrink: 0;
          }
          .pick-meta {
            font-size: 10px;
            color: var(--muted);
            flex-shrink: 0;
          }
          .modal-divider {
            height: 1px;
            background: var(--line);
            margin: 14px 0 2px;
          }
          .modal input[type='text'] {
            width: 100%;
            min-width: 0;
            margin-bottom: 6px;
            box-sizing: border-box;
          }
          .modal-check {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            font-size: 12px;
            margin: 4px 0;
            cursor: pointer;
          }
          .modal-check input {
            width: 14px;
            height: 14px;
            accent-color: #2563eb;
          }
          .modal-error {
            color: #dc2626;
            font-size: 12px;
            margin-top: 8px;
            line-height: 1.4;
          }
          .modal-actions {
            display: flex;
            justify-content: flex-end;
            gap: 8px;
            margin-top: 14px;
            flex-wrap: wrap;
          }
          .toast {
            position: fixed;
            left: 50%;
            bottom: 90px;
            transform: translateX(-50%);
            background: rgba(17, 24, 39, 0.92);
            color: #fff;
            padding: 8px 14px;
            border-radius: 18px;
            font-size: 12px;
            z-index: 60;
            box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
            max-width: 90%;
            text-align: center;
          }
          .playback-error {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            padding: 10px 16px;
            background: rgba(185, 28, 28, 0.94);
            color: #fff;
            font-size: 13px;
            line-height: 1.5;
            border-top: 1px solid rgba(255, 255, 255, 0.2);
            z-index: 55;
          }
          .playback-error button {
            flex: none;
            border: 1px solid rgba(255, 255, 255, 0.5);
            background: transparent;
            color: #fff;
            border-radius: 6px;
            padding: 2px 8px;
            cursor: pointer;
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
              placeholder=${this.t(this._isAbs ? 'MAIN_SEARCH_PLACEHOLDER_ABS' : 'MAIN_SEARCH_PLACEHOLDER')}
              @input=${(event) => {
    this.query = event.target.value;
  }}
              @keydown=${(event) => {
    if (event.key === 'Enter') this._submitSearch();
  }}
            />
            <button @click=${this._submitSearch}>${this.t('MAIN_SEARCH_BTN')}</button>
          </div>
          <button class="small" title=${this.t('MAIN_SETTINGS')} @click=${this._openSettings}>⚙</button>
        </div>

        <div class="content">${this._renderContent()}</div>
        ${this.playback?.error && this.playback.error !== this.dismissedPlaybackError
    ? html`<div class="playback-error" role="alert">
              <span>${this.playback.error}</span>
              <button @click=${() => { this.dismissedPlaybackError = this.playback.error; }}>✕</button>
            </div>`
    : nothing}
        ${this._playerBar()}
        ${this._modals()}
        ${this.toast ? html`<div class="toast">${this.toast}</div>` : nothing}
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
