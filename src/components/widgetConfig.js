import { SunPanelPageElement } from '@sun-panel/micro-app';
import { html, nothing } from 'lit';
import {
  loadConfig,
  saveConfig,
  subsonicCall,
  isConfigured,
  normalizeConfig,
  LIBRARY_SLOTS,
} from '../lib/subsonic.js';
import * as player from '../lib/player.js';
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
    editingLibrary: { type: String, attribute: false },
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
    this.editingLibrary = 'lib1';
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
      autoOpen: widgetConfig.autoOpen ?? saved?.autoOpen ?? false,
      coverStyle: ['square', 'vinyl', 'disc'].includes(widgetConfig.coverStyle)
        ? widgetConfig.coverStyle
        : ['square', 'vinyl', 'disc'].includes(saved?.coverStyle)
          ? saved.coverStyle
          : 'square',
      showLyrics: widgetConfig.showLyrics ?? saved?.showLyrics ?? true,
      showFavorite: widgetConfig.showFavorite ?? saved?.showFavorite ?? true,
      cardTone: widgetConfig.cardTone ?? saved?.cardTone ?? 'system',
      cardRadius: widgetConfig.cardRadius ?? saved?.cardRadius ?? 'system',
      controlsMode: widgetConfig.controlsMode ?? saved?.controlsMode ?? 'hover',
      brandIcon: widgetConfig.brandIcon ?? saved?.brandIcon ?? 'auto',
      cardSolidColor: widgetConfig.cardSolidColor ?? saved?.cardSolidColor ?? '#101827',
      cardSolidOpacity: widgetConfig.cardSolidOpacity ?? saved?.cardSolidOpacity ?? 100,
      connectionCollapsed: widgetConfig.connectionCollapsed ?? saved?.connectionCollapsed ?? false,
    });
    // 未配置任何一个媒体库时保持展开；已配置且用户上次保存为折叠时默认收起
    const configured = LIBRARY_SLOTS.some((slot) => isConfigured(this.form.libraries[slot]));
    this.connectionsExpanded = configured ? !this.form.connectionCollapsed : true;
    this.editingLibrary = this.form.activeLibrary;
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
      if (library.type === 'audiobookshelf') {
        const user = await absTestConnection(this.spCtx.api, library);
        this.testMessages = { ...this.testMessages, [slot]: `已连接：${user.username || user.userId}` };
      } else {
        await subsonicCall(this.spCtx.api, library, 'ping');
      }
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
      const form = normalizeConfig({ ...this.form, connectionCollapsed: collapsed });
      // 先同步切换卡片，等浏览器实际绘制出新状态后再写入平台存储
      // （平台数据保存可能短暂阻塞主线程：单帧 rAF 在绘制前就会恢复执行，需等第二帧）
      const refreshPromise = player.refreshConfig(form, this._widgetId);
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
            autoOpen: form.autoOpen,
            coverStyle: form.coverStyle,
            showLyrics: form.showLyrics,
            showFavorite: form.showFavorite,
            cardTone: form.cardTone,
            cardRadius: form.cardRadius,
            controlsMode: form.controlsMode,
            brandIcon: form.brandIcon,
            activeLibrary: form.activeLibrary,
            cardSolidColor: form.cardSolidColor,
            cardSolidOpacity: form.cardSolidOpacity,
            connectionCollapsed: collapsed,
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
        if (persisted) await player.refreshConfig(persisted, this._widgetId);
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
          <img class="lib-icon" src=${preset.icon} alt="" />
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
          <img src=${option.value === 'auto' ? autoIcon : option.icon} alt="" />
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
      : tone === 'glass'
        ? 'linear-gradient(150deg, rgba(15,20,32,0.5), rgba(15,20,32,0.3))'
        : 'linear-gradient(150deg, rgba(15,20,32,0.72), rgba(15,20,32,0.52))';
    const bgSize = tone === 'solid' ? 'auto, 12px 12px' : 'auto';
    const blur = tone === 'solid' ? 'none' : 'blur(14px) saturate(1.15)';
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
        <img class="tp-icon" src=${icon} alt="" />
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
        <button type="button" class="collapse-btn" @click=${() => { this.connectionsExpanded = false; this.requestUpdate(); }}>
          ${this.t('CFG_BTN_COLLAPSE')}
        </button>
      </div>
      <div class="hint" style="margin:-4px 0 10px">${this.t('CFG_HINT_LIBRARIES')}</div>
      ${this._libraryTabs()}
      ${this._libraryPanel(this.editingLibrary)}
    </section>`;
  }

  render() {
    const dark = this.spCtx?.darkMode ? 'dark' : '';
    const f = this.form;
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
          .section-head { display: flex; align-items: center; justify-content: space-between; }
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
          .tp-disc-center.lib-lib1 img { object-fit: cover; transform: scale(1.36); }
          .tp-meta { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
          .tp-title { font-size: 12px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .tp-artist { font-size: 10px; color: rgba(255,255,255,0.7); white-space: nowrap; }
          .tp-icon { position: absolute; right: 6px; top: 5px; width: 17px; height: 17px; object-fit: contain; }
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

          <section>
            <h2>${this.t('CFG_SECTION_WIDGET')}</h2>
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
    { value: 'system', label: 'CFG_TONE_SYSTEM' },
    { value: 'glass', label: 'CFG_TONE_GLASS' },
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
            <span class="sub-label">${this.t('CFG_LABEL_CONTROLS_MODE')}</span>
            ${this._choiceGroup('controlsMode', [
    { value: 'hover', label: 'CFG_CONTROLS_HOVER' },
    { value: 'always', label: 'CFG_CONTROLS_ALWAYS' },
  ])}
            <div class="checks">
              <label class="check"><input type="checkbox" .checked=${f.showCover} @change=${(e) => this._update('showCover', e.target.checked)} />${this.t('CFG_LABEL_SHOW_COVER')}</label>
              <label class="check"><input type="checkbox" .checked=${f.showLyrics} @change=${(e) => this._update('showLyrics', e.target.checked)} />${this.t('CFG_LABEL_SHOW_LYRICS')}</label>
              <label class="check"><input type="checkbox" .checked=${f.showControls} @change=${(e) => this._update('showControls', e.target.checked)} />${this.t('CFG_LABEL_SHOW_CONTROLS')}</label>
              <label class="check"><input type="checkbox" .checked=${f.showFavorite} @change=${(e) => this._update('showFavorite', e.target.checked)} />${this.t('CFG_LABEL_SHOW_FAVORITE')}</label>
            </div>
            <div class="hint">${this.t('CFG_HINT_SHOW_LYRICS')}</div>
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
