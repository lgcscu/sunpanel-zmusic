import { SunPanelPageElement } from '@sun-panel/micro-app';
import { html, nothing } from 'lit';
import {
  loadConfig,
  saveConfig,
  subsonicCall,
  isConfigured,
  normalizeConfig,
  normalizeBase,
  LIBRARY_SLOTS,
  ABS_SKIP_MIN,
  ABS_SKIP_MAX,
} from '../lib/subsonic.js';
import * as player from '../lib/player.js';
import { normalizeSpeaker, speakerDevices } from '../lib/speaker.js';
import { absTestConnection } from '../lib/audiobookshelf.js';
import { BRAND_ICON_CHOICES, BRAND_ICONS, LIBRARY_PRESETS, SLOT_BRAND, CARD_COLOR_SWATCHES } from '../lib/brand-icons.js';
import {
  APP_VERSION,
  RELEASE_PAGE_URL,
  checkLatestVersion,
  isVersionDismissed,
  dismissVersion,
} from '../lib/version.js';

const EMPTY_CONFIG = normalizeConfig({});
const emptyStatus = () => ({ lib1: 'idle', lib2: 'idle', lib3: 'idle' });
const emptyMessages = () => ({ lib1: '', lib2: '', lib3: '' });

/** Sun-Panel 服务端 template proxy 的 TLS 证书信任错误：与浏览器/桥接能否播放无关 */
const PROXY_CERT_ERROR = /x509:|certificate signed by unknown authority|failed to verify certificate|unable to verify the first certificate|self[- ]signed certificate/i;

/** 纯色 + 不透明度百分比 → rgba()，供配置页预览使用 */
function rgbaWithOpacity(hex, opacity) {
  const value = /^#[0-9a-fA-F]{6}$/.test(hex || '') ? hex : '#101827';
  const r = parseInt(value.slice(1, 3), 16);
  const g = parseInt(value.slice(3, 5), 16);
  const b = parseInt(value.slice(5, 7), 16);
  const alpha = Math.min(100, Math.max(10, Number(opacity) || 100)) / 100;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export class WidgetConfig extends SunPanelPageElement {
  static properties = {
    spCtx: { type: Object, attribute: false },
    widgetInfo: { type: Object, attribute: false },
    form: { type: Object, attribute: false },
    testStatus: { type: Object, attribute: false },
    testMessages: { type: Object, attribute: false },
    saving: { type: Boolean, attribute: false },
    message: { type: String, attribute: false },
    updateInfo: { type: Object, attribute: false },
    connectionsExpanded: { type: Boolean, attribute: false },
    speakerExpanded: { type: Boolean, attribute: false },
    editingLibrary: { type: String, attribute: false },
    speakerDevices: { type: Array, attribute: false },
    speakerStatusMsg: { type: String, attribute: false },
  };

  constructor() {
    super();
    this.widgetInfo = null;
    this.form = normalizeConfig(EMPTY_CONFIG);
    this.testStatus = emptyStatus();
    this.testMessages = emptyMessages();
    this.saving = false;
    this.message = '';
    this.updateInfo = null;
    this.connectionsExpanded = true;
    this.speakerExpanded = false;
    this.editingLibrary = 'lib1';
    this.controlLibrary = 'lib1';
    this.speakerDevices = [];
    this.speakerStatusMsg = '';
  }

  async onInitialized({ widgetInfo, customParam } = {}) {
    this.widgetInfo = widgetInfo || null;
    this._widgetId = customParam?.widgetId || widgetInfo?.widgetId || '';
    const saved = await loadConfig(this.spCtx?.api, this._widgetId);
    const widgetConfig = widgetInfo?.config || {};
    this.form = normalizeConfig({
      ...EMPTY_CONFIG,
      ...(saved || {}),
      showCover: widgetConfig.showCover ?? saved?.showCover ?? true,
      showControls: widgetConfig.showControls ?? saved?.showControls ?? true,
      coverStyle: ['square', 'vinyl', 'disc'].includes(widgetConfig.coverStyle)
        ? widgetConfig.coverStyle
        : ['square', 'vinyl', 'disc'].includes(saved?.coverStyle)
          ? saved.coverStyle
          : 'square',
      showLyrics: widgetConfig.showLyrics ?? saved?.showLyrics ?? true,
      showFavorite: widgetConfig.showFavorite ?? saved?.showFavorite ?? true,
      cardTone: (widgetConfig.cardTone ?? saved?.cardTone) === 'solid' ? 'solid' : 'cover',
      cardRadius: widgetConfig.cardRadius ?? saved?.cardRadius ?? 'system',
      brandIcon: widgetConfig.brandIcon ?? saved?.brandIcon ?? 'auto',
      cardSolidColor: widgetConfig.cardSolidColor ?? saved?.cardSolidColor ?? '#101827',
      cardSolidOpacity: widgetConfig.cardSolidOpacity ?? saved?.cardSolidOpacity ?? 100,
      connectionCollapsed: widgetConfig.connectionCollapsed ?? saved?.connectionCollapsed ?? false,
      speakerCollapsed: widgetConfig.speakerCollapsed ?? saved?.speakerCollapsed ?? true,
    });
    // 未配置任何一个媒体库时保持展开；已配置且用户上次保存为折叠时默认收起
    const configured = LIBRARY_SLOTS.some((slot) => isConfigured(this.form.libraries[slot]));
    this.connectionsExpanded = configured ? !this.form.connectionCollapsed : true;
    // 小爱音箱投放为可选项，默认折叠，展开 / 收起状态随保存记住
    this.speakerExpanded = !this.form.speakerCollapsed;
    this.editingLibrary = this.form.activeLibrary;
    this.controlLibrary = this.form.activeLibrary;
    this.requestUpdate();
    this._checkUpdate();
  }

  getTitle() {
    return this.widgetInfo?.widgetId ? this.t('CFG_TITLE_EDIT') : this.t('CFG_TITLE_ADD');
  }

  getButtonTitle() {
    return this.widgetInfo?.widgetId ? this.t('CFG_BTN_SAVE') : this.t('CFG_BTN_CREATE');
  }

  _update(field, value) {
    this.form = normalizeConfig({ ...this.form, [field]: value });
    this.message = '';
  }

  _updateLibrary(slot, field, value) {
    const libraries = {
      ...this.form.libraries,
      [slot]: { ...this.form.libraries[slot], [field]: value },
    };
    this.form = normalizeConfig({ ...this.form, libraries });
    this.testStatus = { ...this.testStatus, [slot]: 'idle' };
    this.testMessages = { ...this.testMessages, [slot]: '' };
    this.message = '';
  }

  _selectLibrary(slot) {
    this.form = normalizeConfig({ ...this.form, activeLibrary: slot });
    this.editingLibrary = slot;
    this.controlLibrary = slot;
  }

  /** 设置有声书快退/快进秒数：限制在 15–90 秒内取整 */
  _setAbsSkip(slot, raw) {
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    const seconds = Math.min(ABS_SKIP_MAX, Math.max(ABS_SKIP_MIN, Math.round(value)));
    if (seconds === Number(this.form.libraries[slot]?.absSkipSeconds)) return;
    this._updateLibrary(slot, 'absSkipSeconds', seconds);
  }

  /** 媒体库 1 / 2 的歌词显示开关（紧凑一行：标题在左，开关在右） */
  _lyricsSwitch(slot) {
    const on = this.form.libraries[slot]?.showLyrics !== false;
    return html`<label class="switch-row">
      <input
        type="checkbox"
        .checked=${on}
        @change=${(event) => this._updateLibrary(slot, 'showLyrics', event.target.checked)}
      />
      <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
      <span class="switch-text">${this.t(on ? 'CFG_SWITCH_ON' : 'CFG_SWITCH_OFF')}</span>
    </label>`;
  }

  /** 媒体库 3（Audiobookshelf）快退 / 快进步长：15 秒（默认）/ 30 / 45 / 60 快捷选项 + 15–90 秒自定义输入 */
  _absSkipRow(slot) {
    const raw = Number(this.form.libraries[slot]?.absSkipSeconds);
    const absSkip = Math.min(ABS_SKIP_MAX, Math.max(ABS_SKIP_MIN, Math.round(Number.isFinite(raw) ? raw : ABS_SKIP_MIN)));
    return html`<div class="skip-presets">
      ${[15, 30, 45, 60].map((seconds) => html`<button
        type="button"
        class="skip-chip ${absSkip === seconds ? 'active' : ''}"
        @click=${() => this._setAbsSkip(slot, seconds)}
      >${seconds}S</button>`)}
      <label class="skip-custom" title=${this.t('CFG_SKIP_CUSTOM')}>
        <input
          type="number"
          class="skip-num"
          min=${ABS_SKIP_MIN}
          max=${ABS_SKIP_MAX}
          step="1"
          inputmode="numeric"
          aria-label=${this.t('CFG_SKIP_CUSTOM')}
          .value=${String(absSkip)}
          @change=${(event) => {
    this._setAbsSkip(slot, event.target.value);
    event.target.value = String(this.form.libraries[slot]?.absSkipSeconds ?? ABS_SKIP_MIN);
  }}
        />
        <span class="skip-unit">${this.t('CFG_SKIP_UNIT')}</span>
      </label>
    </div>`;
  }

  /** 卡片设置 ·「播放控件」：按所选媒体库只展示该库的控件选项，标题与控件同行排布 */
  _cardLibraryOptions() {
    const slot = LIBRARY_SLOTS.includes(this.controlLibrary) ? this.controlLibrary : 'lib1';
    return html`
      <span class="sub-label">${this.t('CFG_LABEL_PLAYBACK_CONTROLS')}</span>
      <div class="ctrl-card">
        <div class="ctrl-tabs" role="tablist">
          ${LIBRARY_SLOTS.map((s, index) => html`<button
            type="button"
            role="tab"
            aria-selected=${slot === s}
            class="ctrl-tab ${slot === s ? 'active' : ''}"
            @click=${() => { this.controlLibrary = s; this.requestUpdate(); }}
          >${this.t('CFG_LIBRARY_TITLE')} ${index + 1}</button>`)}
        </div>
        ${slot === 'lib3'
    ? html`<div class="ctrl-row">
            <span class="ctrl-name">${this.t('CFG_LABEL_ABS_SKIP')}</span>
            <div class="ctrl-value">${this._absSkipRow(slot)}</div>
          </div>`
    : html`<div class="ctrl-row">
            <span class="ctrl-name">${this.t('CFG_LABEL_LYRICS_SWITCH')}</span>
            <div class="ctrl-value">${this._lyricsSwitch(slot)}</div>
          </div>`}
      </div>
    `;
  }

  /** 连接失败时按具体媒体库、具体地址与错误类型给出可操作提示 */
  _connectionErrorText(error, slot, addressName) {
    const name = `${this.t('CFG_LIBRARY_TITLE')} ${LIBRARY_SLOTS.indexOf(slot) + 1}`;
    const raw = String(error?.message || error || '连接失败');
    if (PROXY_CERT_ERROR.test(raw)) {
      return `${name} 服务地址证书不受 Sun-Panel 服务端信任：请把 CA 加入 Sun-Panel 容器信任根，或改用受信任证书 / 内网 HTTP 地址`;
    }
    if (/Client sent an HTTP request to an HTTPS server/i.test(raw)) {
      return `${name} ${addressName}协议错配：该端口要求 HTTPS，请把地址改为 https:// 开头`;
    }
    if (/\b400\b/i.test(raw)) {
      return `${name} ${addressName}请求被拒绝（HTTP 400）：请检查地址与反代配置`;
    }
    if (error?.subsonicCode === 40 || error?.subsonicCode === 41
      || /账号或密码错误|401|Unauthorized|API 密钥/i.test(raw)) {
      return `${name} ${addressName}认证失败：请检查账号密码或 API 密钥`;
    }
    if (/\b403\b|权限/i.test(raw)) {
      return `${name} ${addressName}访问被拒绝（403）：请检查凭据与反代访问规则`;
    }
    if (/\b404\b/i.test(raw)) {
      return `${name} ${addressName}不存在（404）：请检查地址与端口`;
    }
    return `${name} ${addressName}连接失败：${raw}`;
  }

  async _testConnection(slot) {
    this.testStatus = { ...this.testStatus, [slot]: 'testing' };
    this.testMessages = { ...this.testMessages, [slot]: '' };
    this.requestUpdate();
    try {
      const library = this.form.libraries[slot];
      if (!isConfigured(library)) {
        throw new Error(library.type === 'audiobookshelf'
          ? '请填写服务地址和 API 密钥'
          : '请填写服务地址、账号和密码');
      }
      const apiBase = normalizeBase(library.apiBase);
      const streamBase = normalizeBase(library.streamBase);
      const testWith = async (base, addressName) => {
        const probe = { ...library, apiBase: base, streamBase: '' };
        try {
          if (library.type === 'audiobookshelf') return await absTestConnection(this.spCtx.api, probe);
          return await subsonicCall(this.spCtx.api, probe, 'ping');
        } catch (error) {
          const wrapped = new Error(this._connectionErrorText(error, slot, addressName));
          wrapped.isCertTrustError = PROXY_CERT_ERROR.test(String(error?.message || error || ''));
          throw wrapped;
        }
      };
      // 只填服务地址时测一次；填了播放地址（streamBase）且与 apiBase 不同则再测一次
      const user = await testWith(apiBase, '服务地址');
      let streamNote = '';
      if (streamBase && streamBase !== apiBase) {
        try {
          await testWith(streamBase, '播放地址');
          streamNote = '播放地址已连通';
        } catch (error) {
          // 播放地址由浏览器/音箱直连，服务端证书链不参与播放；
          // 出现 x509 说明该 HTTPS 端口已应答，只测连通性不验证书链。
          if (!error?.isCertTrustError) throw error;
          streamNote = '播放地址 HTTPS 端口可达';
        }
      }
      this.testMessages = {
        ...this.testMessages,
        [slot]: library.type === 'audiobookshelf'
          ? `${user.username || user.userId}${streamNote ? `，${streamNote}` : ''}`
          : streamNote,
      };
      this.testStatus = { ...this.testStatus, [slot]: 'ok' };
    } catch (error) {
      this.testStatus = { ...this.testStatus, [slot]: 'fail' };
      this.testMessages = {
        ...this.testMessages,
        [slot]: error && error.message ? error.message : String(error),
      };
    }
    this.requestUpdate();
  }

  async handleSaveOrCreateWidget() {
    const active = this.form.libraries[this.form.activeLibrary];
    if (!isConfigured(active)) {
      this.message = active.type === 'audiobookshelf'
        ? '请填写当前选中媒体库的服务地址和 API 密钥'
        : '请填写当前选中媒体库的服务地址、账号和密码';
      this.requestUpdate();
      return;
    }
    this.saving = true;
    this.requestUpdate();
    try {
      const collapsed = !this.connectionsExpanded;
      const speakerCollapsed = !this.speakerExpanded;
      const form = normalizeConfig({ ...this.form, connectionCollapsed: collapsed, speakerCollapsed });
      // 先同步切换卡片，等浏览器实际绘制出新状态后再写入平台存储
      // （平台数据保存可能短暂阻塞主线程：单帧 rAF 在绘制前就会恢复执行，需等第二帧）
      const refreshPromise = player.applySettings(form, this._widgetId);
      await new Promise((resolve) => {
        const timer = this.spCtx?.api?.timer;
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            requestAnimationFrame(done);
            if (timer?.setTimeout) timer.setTimeout(done, 48);
          });
          // 页面在后台时 rAF 可能暂停，用定时器兜底避免保存被无限延后
          if (timer?.setTimeout) timer.setTimeout(done, 180);
        } else if (timer?.setTimeout) {
          timer.setTimeout(done, 0);
        } else {
          done();
        }
      });
      // 卡片配置写入与全局配置写入互不依赖：并行发出，缩短保存总耗时
      const previousWidgetInfo = this.widgetInfo;
      const saveTasks = [refreshPromise, saveConfig(this.spCtx.api, form, this._widgetId)];
      if (this.widgetInfo && this.widgetInfo.widgetId) {
        saveTasks.push(this.spCtx.api.widget.save({
          ...this.widgetInfo,
          config: {
            ...(this.widgetInfo.config || {}),
            showCover: form.showCover,
            showControls: form.showControls,
            coverStyle: form.coverStyle,
            showLyrics: form.showLyrics,
            showFavorite: form.showFavorite,
            cardTone: form.cardTone,
            cardRadius: form.cardRadius,
            brandIcon: form.brandIcon,
            activeLibrary: form.activeLibrary,
            cardSolidColor: form.cardSolidColor,
            cardSolidOpacity: form.cardSolidOpacity,
            connectionCollapsed: collapsed,
            speakerCollapsed,
          },
        }));
      }
      const results = await Promise.allSettled(saveTasks);
      const failed = results.find((item) => item.status === 'rejected');
      if (failed) {
        // 等待其余写入结束后再回滚平台侧卡片配置，避免晚到的写入覆盖回滚结果
        if (previousWidgetInfo && this.widgetInfo && this.widgetInfo.widgetId) {
          try {
            await this.spCtx.api.widget.save(previousWidgetInfo);
          } catch {
            // 回滚失败不影响错误提示
          }
        }
        throw failed.reason || new Error('保存失败');
      }
      this.message = '';
      this.spCtx?.api?.window?.close?.();
    } catch (error) {
      // 持久化失败时将卡片恢复为平台已保存的配置，避免界面与存储不一致
      try {
        const persisted = await loadConfig(this.spCtx?.api, this._widgetId);
        if (persisted) await player.applySettings(persisted, this._widgetId);
      } catch {
        // 回滚失败不影响错误提示
      }
      this.message = error && error.message ? error.message : String(error);
    } finally {
      this.saving = false;
      this.requestUpdate();
    }
  }

  async _checkUpdate() {
    const api = this.spCtx?.api;
    const result = await checkLatestVersion(api);
    if (result?.newer && !(await isVersionDismissed(result.latest, api))) {
      this.updateInfo = result;
      this.requestUpdate();
    }
  }

  async _dismissUpdate() {
    if (this.updateInfo) await dismissVersion(this.updateInfo.latest, this.spCtx?.api);
    this.updateInfo = null;
    this.requestUpdate();
  }

  _openUpdate() {
    const url = this.updateInfo?.url || RELEASE_PAGE_URL;
    window.open(url, '_blank', 'noopener');
  }

  _openMain() {
    this.spCtx?.api?.window?.open({ componentName: 'zmusic-main', title: this.t('APP_NAME') });
  }

  _statusText(slot) {
    const status = this.testStatus[slot];
    if (status === 'testing') return this.t('CFG_STATUS_TESTING');
    if (status === 'ok') {
      if (this.form.libraries[slot]?.type === 'audiobookshelf') {
        const user = this.testMessages[slot] || '';
        return `${this.t('CFG_STATUS_ABS_OK')}${user ? `（${user}）` : ''}`;
      }
      return this.t('CFG_STATUS_OK');
    }
    if (status === 'fail') return `${this.t('CFG_STATUS_FAIL')}${this.testMessages[slot] || ''}`;
    return this.t('CFG_STATUS_IDLE');
  }

  /** 三库标签一行展示：单选决定「使用哪个库」，点击标签决定「编辑哪个库」 */
  _libraryTabs() {
    return html`<div class="library-tabs">
      ${LIBRARY_SLOTS.map((slot) => {
    const preset = LIBRARY_PRESETS[slot];
    const active = this.form.activeLibrary === slot;
    const editing = this.editingLibrary === slot;
    const status = this.testStatus[slot];
    return html`<div
        class="library-tab ${editing ? 'editing' : ''} ${active ? 'in-use' : ''}"
        @click=${() => { this.editingLibrary = slot; }}
      >
        <label class="tab-select" title="${this.t('CFG_LIBRARY_SWITCH')}">
          <input
            type="radio"
            name="active-library"
            .checked=${active}
            @change=${() => this._selectLibrary(slot)}
          />
          <img class="lib-icon" src=${preset.icon} alt="" />
          <span>${this.t('CFG_LIBRARY_TITLE')} ${LIBRARY_SLOTS.indexOf(slot) + 1}</span>
        </label>
        <span class="tab-type">${preset.name}</span>
        <span class="tab-status ${status}">${status === 'ok' ? '✓' : status === 'fail' ? '!' : ''}</span>
      </div>`;
  })}
    </div>`;
  }

  /** 只渲染当前编辑库的表单，双列排布，避免三列并排过高、弹窗需要反复滚动 */
  _libraryPanel(slot) {
    const f = this.form.libraries[slot];
    const index = LIBRARY_SLOTS.indexOf(slot) + 1;
    const preset = LIBRARY_PRESETS[slot];
    const active = this.form.activeLibrary === slot;
    const status = this.testStatus[slot];
    // 只有媒体库 3 是 Audiobookshelf 专用；媒体库 1 / 2 一律 Subsonic，不显示 API 密钥
    const abs = slot === 'lib3';
    return html`
      <div class="library-form">
        <div class="library-form-head">
          <img class="lib-icon lib-${slot}" src=${preset.icon} alt="" />
          <span class="form-title">${this.t('CFG_LIBRARY_TITLE')} ${index} · ${preset.name}（默认端口 ${preset.defaultPort}）</span>
          <span class="library-tag ${active ? 'active' : ''}">
            ${active ? this.t('CFG_LIBRARY_ACTIVE') : this.t('CFG_LIBRARY_STANDBY')}
          </span>
        </div>
        <div class="field-grid">
          <label class="field">
            <span class="label">${this.t('CFG_LABEL_API_BASE')}</span>
            <input
              type="text"
              .value=${f.apiBase}
              placeholder=${preset.placeholder || this.t('CFG_PLACEHOLDER_API_BASE')}
              @input=${(event) => this._updateLibrary(slot, 'apiBase', event.target.value)}
            />
            <div class="hint">${this.t(preset.apiHintKey || 'CFG_HINT_API_BASE')}</div>
          </label>
          <label class="field">
            <span class="label">${this.t('CFG_LABEL_STREAM_BASE')}</span>
            <input
              type="text"
              .value=${f.streamBase}
              placeholder=${this.t('CFG_PLACEHOLDER_STREAM_BASE')}
              @input=${(event) => this._updateLibrary(slot, 'streamBase', event.target.value)}
            />
            <div class="hint">${this.t(abs ? 'CFG_HINT_STREAM_BASE_ABS' : 'CFG_HINT_STREAM_BASE')}</div>
          </label>
          ${abs
    ? html`<label class="field wide">
            <span class="label">${this.t('CFG_LABEL_TOKEN')}</span>
            <input
              type="password"
              .value=${f.token}
              autocomplete="off"
              placeholder=${this.t('CFG_PLACEHOLDER_TOKEN')}
              @input=${(event) => this._updateLibrary(slot, 'token', event.target.value)}
            />
            <div class="hint">${this.t('CFG_HINT_TOKEN')}</div>
          </label>`
    : html`<label class="field">
            <span class="label">${this.t('CFG_LABEL_USER')}</span>
            <input
              type="text"
              .value=${f.username}
              autocomplete="off"
              @input=${(event) => this._updateLibrary(slot, 'username', event.target.value)}
            />
          </label>
          <label class="field">
            <span class="label">${this.t('CFG_LABEL_PASSWORD')}</span>
            <input
              type="password"
              .value=${f.password}
              autocomplete="new-password"
              @input=${(event) => this._updateLibrary(slot, 'password', event.target.value)}
            />
            <div class="hint">${this.t('CFG_HINT_PASSWORD')}</div>
          </label>`}
        </div>
        <div class="library-foot">
          <button
            type="button"
            class="test-btn"
            @click=${() => this._testConnection(slot)}
            ?disabled=${status === 'testing'}
          >
            ${this.t('CFG_BTN_TEST')}
          </button>
          <div class="status ${status}">${this._statusText(slot)}</div>
        </div>
        <div class="hint library-hint">${this.t(preset.hintKey)}</div>
        <div class="security-hint">${this.t(abs ? 'CFG_HINT_SECURITY' : 'CFG_HINT_NO_API')}</div>
      </div>
    `;
  }

  _choiceGroup(field, options) {
    return html`<div class="style-options">
      ${options.map(
    (option) => html`<button
          type="button"
          class="style-option ${this.form[field] === option.value ? 'active' : ''}"
          @click=${() => this._update(field, option.value)}
        >${this.t(option.label)}</button>`,
  )}
    </div>`;
  }

  /** 卡片图标选项：默认跟随当前选中的媒体库；手动选择后固定为用户指定图标 */
  _brandIconGroup() {
    const autoIcon = BRAND_ICONS[SLOT_BRAND[this.form.activeLibrary] || 'zmusic'];
    return html`<div class="brand-options">
      ${BRAND_ICON_CHOICES.map(
    (option) => html`<button
          type="button"
          class="brand-option ${this.form.brandIcon === option.value ? 'active' : ''}"
          title=${option.value === 'auto' ? this.t('CFG_ICON_AUTO_HINT') : option.label}
          @click=${() => this._update('brandIcon', option.value)}
        >
          <img
            class="brand-ic ${option.value === 'auto' ? (SLOT_BRAND[this.form.activeLibrary] || 'zmusic') : option.value}"
            src=${option.value === 'auto' ? autoIcon : option.icon}
            alt=""
          />
          <span>${option.value === 'auto' ? this.t('CFG_ICON_AUTO') : option.label}</span>
        </button>`,
  )}
    </div>`;
  }

  /** 纯色模式色卡 + 右侧不透明度滑块（显示百分比） */
  _colorSwatches() {
    if (this.form.cardTone !== 'solid') return nothing;
    const opacity = Math.min(100, Math.max(10, Number(this.form.cardSolidOpacity) || 100));
    return html`<div class="solid-row">
      <div class="swatches">
        ${CARD_COLOR_SWATCHES.map(
    (color) => html`<button
            type="button"
            class="swatch ${this.form.cardSolidColor === color ? 'active' : ''}"
            style=${`background:${color}`}
            title=${color}
            @click=${() => this._update('cardSolidColor', color)}
          ></button>`,
  )}
        <label class="swatch-custom" title=${this.t('CFG_COLOR_CUSTOM')}>
          <input
            type="color"
            .value=${this.form.cardSolidColor}
            @input=${(event) => this._update('cardSolidColor', event.target.value)}
          />
          <span>${this.t('CFG_COLOR_CUSTOM')}</span>
        </label>
      </div>
      <div class="opacity-box" title=${this.t('CFG_OPACITY_HINT')}>
        <div class="opacity-head">
          <span>${this.t('CFG_LABEL_OPACITY')}</span>
          <span class="opacity-value">${opacity}%</span>
        </div>
        <input
          class="opacity-range"
          type="range"
          min="10"
          max="100"
          step="1"
          .value=${opacity}
          @input=${(event) => this._update('cardSolidOpacity', Number(event.target.value))}
        />
      </div>
    </div>`;
  }

  /** 预览封面：与卡片 _artwork 一致地呈现方形封面 / 黑胶唱片 / 纯黑胶碟片 */
  _previewArt(iconKey, icon) {
    const style = this.form.coverStyle;
    if (style === 'vinyl') {
      return html`<div class="tp-art tp-vinyl">
        <div class="tp-vinyl-cover"></div>
      </div>`;
    }
    if (style === 'disc') {
      return html`<div class="tp-art tp-disc">
        <div class="tp-disc-center ${iconKey === 'zmusic' ? 'lib-lib1' : ''}">
          <img src=${icon} alt="" />
        </div>
      </div>`;
    }
    return html`<div class="tp-art tp-square"></div>`;
  }

  /** 卡片外观实时预览：底色（含不透明度棋盘格）、圆角、封面样式、图标、模糊一并呈现 */
  _tonePreview() {
    const tone = this.form.cardTone;
    const radius = { system: '16px', small: '8px', medium: '16px', large: '24px' }[this.form.cardRadius] || '16px';
    const solid = rgbaWithOpacity(this.form.cardSolidColor, this.form.cardSolidOpacity);
    const bg = tone === 'solid'
      ? `linear-gradient(${solid}, ${solid}), repeating-conic-gradient(#cbd5e1 0% 25%, #f8fafc 0% 50%)`
      : 'linear-gradient(160deg, rgba(38,52,82,0.9), rgba(54,38,82,0.92))';
    const bgSize = tone === 'solid' ? 'auto, 12px 12px' : 'auto';
    const blur = 'none';
    const iconKey = this.form.brandIcon === 'auto'
      ? (SLOT_BRAND[this.form.activeLibrary] || 'zmusic')
      : this.form.brandIcon;
    const icon = BRAND_ICONS[iconKey] || BRAND_ICONS.zmusic;
    return html`<div class="tone-preview-wrap">
      <div
        class="tone-preview"
        style=${`background:${bg};background-size:${bgSize};border-radius:${radius};-webkit-backdrop-filter:${blur};backdrop-filter:${blur}`}
      >
        ${this._previewArt(iconKey, icon)}
        <div class="tp-meta">
          <span class="tp-title">正在播放的歌曲</span>
          <span class="tp-artist">歌手 · 专辑</span>
        </div>
        <img class="tp-icon ${iconKey}" src=${icon} alt="" />
        <div class="tp-dots"><i></i><i></i><i></i></div>
      </div>
      <span class="tp-caption">${this.t('CFG_PREVIEW_CAPTION')}</span>
    </div>`;
  }

  _connectionSection() {
    if (!this.connectionsExpanded) {
      const active = this.form.libraries[this.form.activeLibrary];
      const name = LIBRARY_SLOTS.indexOf(this.form.activeLibrary) + 1;
      return html`<section class="summary-section">
        <div class="summary-row">
          <span class="summary-icon">▸</span>
          <span class="summary-title">${this.t('CFG_SECTION_CONNECTION')}</span>
          <span class="scope-badge">全局共享 · 只填一次</span>
          <span class="summary-value">
            ${this.t('CFG_LIBRARY_TITLE')} ${name} · ${active.apiBase || this.t('CFG_NOT_CONFIGURED')}
          </span>
          <label class="mini-select" title="${this.t('CFG_LIBRARY_SWITCH')}">
            ${LIBRARY_SLOTS.map(
    (slot) => html`<label class="mini-radio">
                <input
                  type="radio"
                  name="active-library"
                  .checked=${this.form.activeLibrary === slot}
                  @change=${() => this._selectLibrary(slot)}
                />
                ${this.t('CFG_LIBRARY_TITLE')} ${LIBRARY_SLOTS.indexOf(slot) + 1}
              </label>`,
  )}
          </label>
          <button type="button" class="expand-btn" @click=${() => { this.connectionsExpanded = true; this.requestUpdate(); }}>
            ${this.t('CFG_BTN_EXPAND')}
          </button>
        </div>
      </section>`;
    }
    return html`<section>
      <div class="section-head">
        <h2>${this.t('CFG_SECTION_CONNECTION')}</h2>
        <span class="scope-badge">全局共享 · 所有卡片与内外网入口共用</span>
        <button type="button" class="collapse-btn" @click=${() => { this.connectionsExpanded = false; this.requestUpdate(); }}>
          ${this.t('CFG_BTN_COLLAPSE')}
        </button>
      </div>
      <div class="hint" style="margin:-4px 0 10px">${this.t('CFG_HINT_LIBRARIES')}</div>
      ${this._libraryTabs()}
      ${this._libraryPanel(this.editingLibrary)}
    </section>`;
  }

  _updateSpeaker(field, value) {
    this.form = normalizeConfig({
      ...this.form,
      speaker: { ...normalizeSpeaker(this.form.speaker), [field]: value },
    });
    this.requestUpdate();
  }

  async _loadSpeakerDevices(refresh = true) {
    const cfg = normalizeSpeaker(this.form.speaker);
    if (!/^https?:\/\//i.test(cfg.bridgeUrl) || !cfg.bridgeToken) {
      this.speakerStatusMsg = '请先填写桥接服务地址与管理口令';
      this.requestUpdate();
      return;
    }
    this.speakerStatusMsg = '正在连接桥接服务…';
    this.requestUpdate();
    try {
      const res = await speakerDevices(this.spCtx.api, cfg, refresh);
      this.speakerDevices = res.devices;
      this.speakerStatusMsg = res.devices.length
        ? `已发现 ${res.devices.length} 台音箱${res.loggedIn ? '' : '（桥接服务尚未登录米家，请打开桥接服务页面扫码）'}`
        : '未发现音箱，请先在桥接服务页面扫码登录米家并勾选设备';
    } catch (err) {
      if (refresh) this.speakerDevices = [];
      this.speakerStatusMsg = err?.message || '连接桥接服务失败';
    }
    this.requestUpdate();
  }

  _speakerSection() {
    const s = normalizeSpeaker(this.form.speaker);
    if (!this.speakerExpanded) {
      const summary = s.enabled && s.bridgeUrl ? `已启用 · ${s.bridgeUrl}` : '未启用';
      return html`<section class="summary-section">
        <div class="summary-row">
          <span class="summary-icon">▸</span>
          <span class="summary-title">小爱音箱投放（可选）</span>
          <span class="scope-badge">全局共享 · 只填一次</span>
          <span class="summary-value">${summary}</span>
          <button type="button" class="expand-btn" @click=${() => {
    this.speakerExpanded = true;
    this.requestUpdate();
    // 展开时若已配置桥接且尚无设备清单，自动读一次（不强制刷新，避免频繁打扰米家云端）
    if (!this.speakerDevices.length && /^https?:\/\//i.test(s.bridgeUrl) && s.bridgeToken) {
      this._loadSpeakerDevices(false);
    }
  }}>
            ${this.t('CFG_BTN_EXPAND')}
          </button>
        </div>
      </section>`;
    }
    const selectedMissing = Boolean(s.deviceId) && !this.speakerDevices.some((d) => d.id === s.deviceId);
    return html`<section>
      <div class="section-head">
        <h2>小爱音箱投放（可选）</h2>
        <span class="scope-badge">全局共享 · 所有卡片共用</span>
        <button type="button" class="collapse-btn" @click=${() => { this.speakerExpanded = false; this.requestUpdate(); }}>
          ${this.t('CFG_BTN_COLLAPSE')}
        </button>
      </div>
      <div class="hint" style="margin:-4px 0 10px">
        需在 NAS 上部署极音乐小爱音箱桥接服务（Docker 镜像 ghcr.io/lgcscu/zmusic-bridge）。
        米家扫码登录与账号凭据只保存在桥接服务本地，微应用不接触小米账号，仅通过合规网络接口下发播放指令。
        <br />
        本项目属于比较基础的个人自托管实现，参考了社区公开的小爱音箱 Docker 播放做法，仅供学习研究；
        不保证长期稳定性，也不保证不触发小米账号风控，建议使用小号尝试，风险自负。
      </div>
      <div class="checks">
        <label class="check">
          <input type="checkbox" .checked=${s.enabled} @change=${(e) => this._updateSpeaker('enabled', e.target.checked)} />
          启用投放到小爱音箱
        </label>
      </div>
      <label class="sub-label">桥接服务地址（音箱可直连的局域网地址）</label>
      <input type="text" placeholder="http://192.168.x.x:8099" .value=${s.bridgeUrl}
        @input=${(e) => this._updateSpeaker('bridgeUrl', e.target.value)} />
      <label class="sub-label">桥接服务管理口令</label>
      <input type="password" placeholder="首次启动写入 data/first-admin-token.txt 的口令，或 ADMIN_TOKEN" .value=${s.bridgeToken}
        @input=${(e) => this._updateSpeaker('bridgeToken', e.target.value)} />
      <div style="display:flex;gap:8px;align-items:center;margin-top:10px">
        <button type="button" @click=${() => this._loadSpeakerDevices(true)}>刷新音箱设备</button>
        <select .value=${s.deviceId} @change=${(e) => this._updateSpeaker('deviceId', e.target.value)}
          style="flex:1;padding:7px;border:1px solid #c6ccd8;border-radius:6px">
          <option value="">使用桥接服务默认设备</option>
          ${selectedMissing ? html`<option value=${s.deviceId}>当前选择：${s.deviceId}（未在设备列表中）</option>` : nothing}
          ${this.speakerDevices.map((d) => html`<option value=${d.id}>${d.name}（${d.hardware}）${d.online === false ? ' · 离线' : ''}</option>`)}
        </select>
      </div>
      ${this.speakerStatusMsg ? html`<div class="hint" style="margin:6px 0 0">${this.speakerStatusMsg}</div>` : nothing}
    </section>`;
  }

  render() {
    const dark = this.spCtx?.darkMode ? 'dark' : '';
    return html`
      <div class="page ${dark}">
        <style>
          .page {
            --fg: #1f2937;
            --muted: #6b7280;
            --line: rgba(0, 0, 0, 0.1);
            --panel: rgba(255, 255, 255, 0.75);
            --input: #fff;
            color: var(--fg);
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', sans-serif;
            height: 100%;
            box-sizing: border-box;
            display: flex;
            flex-direction: column;
            padding: 16px 18px;
            overflow: hidden;
          }
          .page.dark {
            --fg: #e8eaed;
            --muted: #9ca3af;
            --line: rgba(255, 255, 255, 0.12);
            --panel: rgba(38, 38, 38, 0.7);
            --input: #1f1f1f;
          }
          .page-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
          h1 { margin: 0 0 4px; font-size: 19px; font-weight: 650; }
          .version-badge {
            font-size: 11px; font-weight: 600; color: #2563eb;
            background: rgba(37, 99, 235, 0.1); padding: 3px 8px; border-radius: 999px; white-space: nowrap;
          }
          .subtitle { margin: 0 0 12px; font-size: 12px; color: var(--muted); line-height: 1.6; }
          .update-banner {
            display: flex; align-items: center; gap: 8px; padding: 8px 12px; margin-bottom: 10px;
            border-radius: 8px; background: rgba(37, 99, 235, 0.1);
            border: 1px solid rgba(37, 99, 235, 0.25); font-size: 12px; flex-shrink: 0;
          }
          .update-banner span { flex: 1; }
          .update-banner button { border: none; border-radius: 5px; padding: 4px 10px; font-size: 11px; cursor: pointer; font-family: inherit; }
          .update-banner .go { background: #2563eb; color: #fff; }
          .update-banner .dismiss { background: transparent; color: var(--muted); }
          .scroll { flex: 1; overflow-y: auto; padding-right: 4px; }
          section {
            background: var(--panel); border: 1px solid var(--line);
            border-radius: 10px; padding: 14px; margin-bottom: 12px;
          }
          .section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
          .scope-badge {
            font-size: 10px; color: #2563eb; background: rgba(37, 99, 235, 0.1);
            border: 1px solid rgba(37, 99, 235, 0.2); padding: 2px 7px; border-radius: 999px;
            white-space: nowrap; margin-right: auto;
          }
          .scope-badge.local { color: #7c3aed; background: rgba(124, 58, 237, 0.1); border-color: rgba(124, 58, 237, 0.2); }
          h2 { margin: 0 0 12px; font-size: 14px; font-weight: 600; }
          .section-head h2 { margin-bottom: 12px; }
          h2::before {
            content: ''; display: inline-block; width: 3px; height: 13px;
            background: #2563eb; border-radius: 2px; margin-right: 8px; vertical-align: -1px;
          }
          .collapse-btn, .expand-btn {
            border: 1px solid var(--line); background: var(--input); color: var(--muted);
            border-radius: 6px; padding: 4px 10px; font-size: 11px; cursor: pointer; font-family: inherit;
            white-space: nowrap;
          }
          .summary-section { padding: 10px 14px; }
          .summary-row { display: flex; align-items: center; gap: 10px; font-size: 12px; }
          .summary-icon { color: #2563eb; font-weight: 700; }
          .summary-title { font-weight: 650; }
          .summary-value { color: var(--muted); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .mini-select { display: inline-flex; gap: 6px; }
          .mini-radio { display: inline-flex; align-items: center; gap: 3px; cursor: pointer; font-size: 11px; }
          .mini-radio input { width: 13px; height: 13px; accent-color: #2563eb; margin: 0; }
          .library-tabs { display: flex; gap: 8px; margin-bottom: 10px; }
          .library-tab {
            flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px;
            border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px;
            background: var(--input); cursor: pointer;
          }
          .library-tab.editing { border-color: #2563eb; box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.12); }
          .tab-select { display: flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 650; cursor: pointer; min-width: 0; white-space: nowrap; }
          .tab-select input { width: 14px; height: 14px; accent-color: #2563eb; margin: 0; flex: none; }
          .tab-type { flex: 1; min-width: 0; font-size: 10px; color: var(--muted); text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .tab-status { font-size: 12px; font-weight: 700; width: 10px; flex: none; text-align: center; }
          .tab-status.ok { color: #16a34a; }
          .tab-status.fail { color: #dc2626; }
          .lib-icon { width: 17px; height: 17px; object-fit: contain; flex: none; }
          .library-form { border: 1px solid var(--line); border-radius: 8px; padding: 11px 12px; background: var(--input); }
          .library-form-head { display: flex; align-items: center; gap: 7px; margin-bottom: 10px; }
          .form-title { font-size: 12px; font-weight: 650; flex: 1; }
          .field-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 14px; }
          /* 内网 / 外网地址并排；官方 API 的密钥独占整行 */
          .field.wide { grid-column: 1 / -1; }
          .security-hint { margin-top: 6px; font-size: 10px; color: var(--muted); line-height: 1.45; }
          .library-hint { margin-top: 8px; }
          .library-tag { font-size: 10px; padding: 2px 7px; border-radius: 999px; color: var(--muted); background: rgba(128, 128, 128, 0.12); white-space: nowrap; }
          .library-tag.active { color: #2563eb; background: rgba(37, 99, 235, 0.12); font-weight: 600; }
          label.field { display: block; margin-bottom: 9px; }
          label.field:last-child { margin-bottom: 0; }
          .label { display: block; margin-bottom: 4px; font-size: 11px; font-weight: 500; }
          input[type='text'], input[type='password'] {
            width: 100%; box-sizing: border-box; padding: 7px 9px; border: 1px solid var(--line);
            border-radius: 6px; background: var(--input); color: var(--fg); font-size: 12px; outline: none;
          }
          input[type='text']:focus, input[type='password']:focus {
            border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
          }
          .hint { margin-top: 3px; font-size: 10px; color: var(--muted); line-height: 1.45; }
          .library-foot { display: flex; align-items: center; gap: 8px; margin-top: 10px; padding-top: 9px; border-top: 1px solid var(--line); }
          .test-btn { border: 1px solid var(--line); background: var(--panel); color: var(--fg); border-radius: 6px; padding: 5px 10px; font-size: 11px; cursor: pointer; white-space: nowrap; font-family: inherit; }
          .status { font-size: 11px; line-height: 1.4; min-width: 0; }
          .status.ok { color: #16a34a; }
          .status.fail, .status.testing { color: #dc2626; }
          .sub-label { display: block; margin: 12px 0 6px; font-size: 11px; font-weight: 500; color: var(--muted); }
          .style-options { display: flex; gap: 8px; margin-bottom: 4px; flex-wrap: wrap; }
          .style-option {
            flex: 1; min-width: 78px; border: 1px solid var(--line); border-radius: 8px;
            background: var(--input); color: var(--fg); padding: 8px 6px;
            font-size: 12px; cursor: pointer; text-align: center;
          }
          .style-option.active { border-color: #2563eb; color: #2563eb; background: rgba(37, 99, 235, 0.08); font-weight: 600; }
          /* 播放控件：媒体库切换 + 标题与控件同行 */
          .ctrl-card { border: 1px solid var(--line); border-radius: 8px; background: var(--panel); padding: 8px 10px 9px; }
          .ctrl-tabs { display: flex; gap: 6px; margin-bottom: 8px; }
          .ctrl-tab {
            flex: 1; min-width: 0; padding: 5px 6px; border: 1px solid var(--line); border-radius: 6px;
            background: var(--input); color: var(--fg); font-size: 11px; line-height: 1.2;
            cursor: pointer; white-space: nowrap; text-align: center; font-family: inherit;
          }
          .ctrl-tab.active { border-color: #2563eb; color: #2563eb; background: rgba(37, 99, 235, 0.08); font-weight: 600; }
          .ctrl-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 24px; }
          .ctrl-row + .ctrl-row { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--line); }
          .ctrl-name { flex: none; font-size: 12px; color: var(--fg); white-space: nowrap; }
          .ctrl-value { flex: 1; min-width: 0; display: flex; justify-content: flex-end; align-items: center; flex-wrap: wrap; gap: 6px; }
          /* 歌词显示开关 */
          .switch-row { display: inline-flex; align-items: center; gap: 9px; cursor: pointer; font-size: 12px; user-select: none; }
          .switch-row input { position: absolute; opacity: 0; width: 0; height: 0; }
          .switch-track {
            position: relative; width: 38px; height: 22px; border-radius: 999px;
            background: rgba(128, 128, 128, 0.35); transition: background 0.18s ease; flex: none;
          }
          .switch-thumb {
            position: absolute; left: 3px; top: 3px; width: 16px; height: 16px; border-radius: 50%;
            background: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3); transition: transform 0.18s ease;
          }
          .switch-row input:checked + .switch-track { background: #2563eb; }
          .switch-row input:checked + .switch-track .switch-thumb { transform: translateX(16px); }
          .switch-text { font-size: 12px; color: var(--fg); }
          /* 有声书快退/快进秒数：快捷选项（15/30/45/60 秒）+ 自定义数字输入（15–90 秒任意整数），空间不足自动换行 */
          .skip-presets { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 5px; }
          .skip-chip {
            border: 1px solid var(--line); border-radius: 6px; background: var(--input);
            color: var(--fg); padding: 4px 8px; font-size: 11px; line-height: 1.25;
            cursor: pointer; font-family: inherit; white-space: nowrap; font-variant-numeric: tabular-nums;
          }
          .skip-chip.active { border-color: #2563eb; color: #2563eb; background: rgba(37, 99, 235, 0.08); font-weight: 600; }
          .skip-custom { display: inline-flex; align-items: center; gap: 4px; }
          .skip-custom-label { font-size: 11px; color: var(--muted); white-space: nowrap; }
          .skip-num {
            width: 48px; flex: none; padding: 4px 4px; border: 1px solid var(--line);
            border-radius: 6px; background: var(--input); color: var(--fg); font-size: 11px;
            text-align: center; outline: none; font-family: inherit; font-variant-numeric: tabular-nums;
          }
          .skip-num:focus { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12); }
          .skip-unit { flex: none; font-size: 11px; color: var(--muted); }
          /* 卡片图标选项：直接展示图标样式 */
          .brand-options { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 4px; }
          .brand-option {
            flex: 1; min-width: 96px; display: flex; align-items: center; justify-content: center; gap: 8px;
            border: 1px solid var(--line); border-radius: 8px; background: var(--input); color: var(--fg);
            padding: 7px 8px; font-size: 12px; cursor: pointer; font-family: inherit;
          }
          .brand-option img { width: 22px; height: 22px; object-fit: contain; }
          .brand-option.active { border-color: #2563eb; color: #2563eb; background: rgba(37, 99, 235, 0.08); font-weight: 600; }
          /* 纯色色卡 + 右侧不透明度滑块：同一行，色卡自适应剩余宽度 */
          .solid-row { display: flex; align-items: center; gap: 16px; margin: 4px 0 8px; }
          .swatches { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; flex: 1; min-width: 0; margin: 0; }
          .swatch {
            width: 24px; height: 24px; border-radius: 6px; border: 1px solid var(--line);
            cursor: pointer; padding: 0; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.12);
          }
          .swatch.active { outline: 2px solid #2563eb; outline-offset: 2px; }
          .swatch-custom { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; font-size: 11px; color: var(--muted); }
          .swatch-custom input[type='color'] { width: 26px; height: 26px; padding: 0; border: 1px solid var(--line); border-radius: 6px; background: var(--input); cursor: pointer; }
          .opacity-box {
            flex: none; width: 168px; padding: 6px 10px; border: 1px solid var(--line);
            border-radius: 8px; background: var(--input);
          }
          .opacity-head { display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: var(--muted); }
          .opacity-value { font-weight: 700; color: #2563eb; font-variant-numeric: tabular-nums; }
          .opacity-range { width: 100%; margin: 6px 0 0; accent-color: #2563eb; cursor: pointer; }
          /* 卡片外观预览 */
          .tone-preview-wrap { display: flex; align-items: center; gap: 12px; margin: 4px 0 10px; }
          .tone-preview {
            position: relative; width: 240px; height: 62px; flex: none; overflow: hidden;
            border: 1px solid rgba(255,255,255,0.14); box-shadow: 0 4px 14px rgba(0,0,0,0.22);
            display: flex; align-items: center; gap: 8px; padding: 7px; color: #fff;
          }
          /* 封面样式预览：方形封面 / 黑胶唱片 / 纯黑胶碟片，与卡片一致 */
          .tp-art { position: relative; width: 48px; height: 48px; flex: none; overflow: hidden; }
          .tp-art.tp-square {
            border-radius: 6px;
            background: linear-gradient(135deg, #cc74fe, #876cf2);
          }
          .tp-art.tp-square::after {
            content: ''; position: absolute; inset: 0;
            background: radial-gradient(circle at 28% 24%, rgba(255,255,255,0.38), transparent 58%);
          }
          .tp-art.tp-vinyl,
          .tp-art.tp-disc {
            border-radius: 50%;
            background: repeating-radial-gradient(
              circle at 50% 50%,
              #0e0e11 0 2px, #1a1a1f 2px 3px, #0f0f12 3px 5px
            );
            box-shadow: 0 3px 10px rgba(0,0,0,0.45), inset 0 0 0 1px rgba(255,255,255,0.07);
            display: flex; align-items: center; justify-content: center;
          }
          .tp-art.tp-vinyl::before,
          .tp-art.tp-disc::before {
            content: ''; position: absolute; inset: 0; border-radius: 50%; pointer-events: none;
            background: conic-gradient(
              from 30deg,
              rgba(255,255,255,0.12), rgba(255,255,255,0) 20%,
              rgba(255,255,255,0.06) 46%, rgba(255,255,255,0) 70%, rgba(255,255,255,0.1)
            );
          }
          .tp-vinyl-cover {
            position: relative; z-index: 1; width: 64%; height: 64%; border-radius: 50%;
            background: linear-gradient(135deg, #cc74fe, #876cf2);
            border: 1px solid rgba(0,0,0,0.45);
            box-shadow: 0 0 0 1px rgba(0,0,0,0.32);
          }
          .tp-disc-center {
            position: relative; z-index: 1; width: 34%; height: 34%; border-radius: 50%;
            overflow: hidden; display: flex; align-items: center; justify-content: center;
            background: #fff;
          }
          .tp-disc-center::after {
            content: ''; position: absolute; inset: 0; border-radius: 50%; pointer-events: none;
            box-shadow: inset 0 1px 3px rgba(30,10,60,0.18);
          }
          .tp-disc-center img { width: 100%; height: 100%; object-fit: contain; display: block; }
          .tp-disc-center.lib-lib1 img { object-fit: contain; transform: scale(1.3333); clip-path: circle(37.5% at 50% 50%); }
          .tp-meta { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
          .tp-title { font-size: 12px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .tp-artist { font-size: 10px; color: rgba(255,255,255,0.7); white-space: nowrap; }
          .tp-icon { position: absolute; right: 6px; top: 5px; width: 17px; height: 17px; object-fit: contain; }
          .tp-icon.zmusic,
          .brand-option img.zmusic,
          .lib-icon.lib-lib1 {
            object-fit: contain;
            transform: scale(1.3333);
            clip-path: circle(37.5% at 50% 50%);
            border-radius: 0;
          }
          .tp-dots { position: absolute; left: 62px; bottom: 6px; display: flex; gap: 5px; }
          .tp-dots i { width: 7px; height: 7px; border-radius: 50%; background: rgba(255,255,255,0.42); }
          .tp-caption { font-size: 10px; color: var(--muted); line-height: 1.5; }
          .checks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 12px; margin-top: 12px; }
          .check { display: flex; align-items: center; gap: 7px; font-size: 12px; margin: 0; cursor: pointer; }
          .check input { accent-color: #2563eb; width: 14px; height: 14px; }
          .actions {
            display: flex; justify-content: flex-end; align-items: center; gap: 8px;
            padding-top: 10px; border-top: 1px solid var(--line); flex-shrink: 0;
          }
          .form-error { color: #dc2626; font-size: 12px; margin-right: auto; }
          button { border-radius: 6px; font-size: 13px; cursor: pointer; padding: 8px 16px; border: 1px solid var(--line); background: var(--input); color: var(--fg); }
          button.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
          button:disabled { opacity: 0.6; cursor: default; }
          .link { border: none; background: transparent; color: #2563eb; padding: 4px; margin-right: auto; }
          @media (max-width: 700px) {
            .field-grid, .checks { grid-template-columns: 1fr; }
          }
        </style>
        <div class="page-head">
          <h1>${this.getTitle()}</h1>
          <span class="version-badge">v${APP_VERSION}</span>
        </div>
        <p class="subtitle">${this.t('CFG_SUBTITLE')}</p>
        ${this.updateInfo
    ? html`<div class="update-banner" role="status">
              <span>${this.t('CFG_UPDATE_AVAILABLE')} v${this.updateInfo.latest}</span>
              <button type="button" class="go" @click=${this._openUpdate}>${this.t('CFG_UPDATE_GO')}</button>
              <button type="button" class="dismiss" @click=${this._dismissUpdate}>${this.t('CFG_UPDATE_DISMISS')}</button>
            </div>`
    : nothing}

        <div class="scroll">
          ${this._connectionSection()}
          ${this._speakerSection()}

          <section>
            <div class="section-head">
              <h2>${this.t('CFG_SECTION_WIDGET')}</h2>
              <span class="scope-badge local">仅本卡片 · 不影响其它卡片播放</span>
            </div>
            ${this._tonePreview()}
            <span class="sub-label">${this.t('CFG_LABEL_BRAND_ICON')}</span>
            ${this._brandIconGroup()}
            <span class="sub-label">${this.t('CFG_LABEL_COVER_STYLE')}</span>
            ${this._choiceGroup('coverStyle', [
    { value: 'square', label: 'CFG_COVER_SQUARE' },
    { value: 'vinyl', label: 'CFG_COVER_VINYL' },
    { value: 'disc', label: 'CFG_COVER_DISC' },
  ])}
            <span class="sub-label">${this.t('CFG_LABEL_CARD_TONE')}</span>
            ${this._choiceGroup('cardTone', [
    { value: 'cover', label: 'CFG_TONE_COVER' },
    { value: 'solid', label: 'CFG_TONE_SOLID' },
  ])}
            ${this._colorSwatches()}
            <span class="sub-label">${this.t('CFG_LABEL_CARD_RADIUS')}</span>
            ${this._choiceGroup('cardRadius', [
    { value: 'system', label: 'CFG_RADIUS_SYSTEM' },
    { value: 'small', label: 'CFG_RADIUS_SMALL' },
    { value: 'medium', label: 'CFG_RADIUS_MEDIUM' },
    { value: 'large', label: 'CFG_RADIUS_LARGE' },
  ])}
            <div class="hint">${this.t('CFG_HINT_CARD_DISPLAY_ALWAYS')}</div>
            ${this._cardLibraryOptions()}
          </section>
        </div>

        <div class="actions">
          ${this.message ? html`<span class="form-error">${this.message}</span>` : nothing}
          <button type="button" class="link" @click=${this._openMain}>${this.t('CFG_BTN_OPEN_MAIN')}</button>
          <button class="primary" @click=${this.handleSaveOrCreateWidget} ?disabled=${this.saving}>
            ${this.getButtonTitle()}
          </button>
        </div>
      </div>
    `;
  }
}
