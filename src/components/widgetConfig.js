import { SunPanelPageElement } from '@sun-panel/micro-app';
import { html } from 'lit';
import { loadConfig, saveConfig, subsonicCall, isConfigured } from '../lib/subsonic.js';
import * as player from '../lib/player.js';

const EMPTY_CONFIG = {
  apiBase: '',
  streamBase: '',
  username: '',
  password: '',
  showCover: true,
  showControls: true,
  autoOpen: false,
  coverStyle: 'square',
  showLyrics: true,
};

export class WidgetConfig extends SunPanelPageElement {
  static properties = {
    spCtx: { type: Object, attribute: false },
    widgetInfo: { type: Object, attribute: false },
    form: { type: Object, attribute: false },
    testStatus: { type: String, attribute: false },
    saving: { type: Boolean, attribute: false },
    message: { type: String, attribute: false },
  };

  constructor() {
    super();
    this.widgetInfo = null;
    this.form = { ...EMPTY_CONFIG };
    this.testStatus = 'idle';
    this.saving = false;
    this.message = '';
  }

  async onInitialized({ widgetInfo } = {}) {
    this.widgetInfo = widgetInfo || null;
    const saved = await loadConfig(this.spCtx?.api);
    const widgetConfig = widgetInfo?.config || {};
    this.form = {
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
    };
    this.requestUpdate();
  }

  getTitle() {
    return this.widgetInfo?.widgetId ? this.t('CFG_TITLE_EDIT') : this.t('CFG_TITLE_ADD');
  }

  getButtonTitle() {
    return this.widgetInfo?.widgetId ? this.t('CFG_BTN_SAVE') : this.t('CFG_BTN_CREATE');
  }

  _update(field, value) {
    this.form = { ...this.form, [field]: value };
    this.testStatus = 'idle';
    this.message = '';
  }

  async _testConnection() {
    this.testStatus = 'testing';
    this.message = '';
    this.requestUpdate();
    try {
      if (!isConfigured(this.form)) throw new Error('请填写服务地址、账号和密码');
      await subsonicCall(this.spCtx.api, this.form, 'ping');
      this.testStatus = 'ok';
    } catch (error) {
      this.testStatus = 'fail';
      this.message = error && error.message ? error.message : String(error);
    }
    this.requestUpdate();
  }

  async handleSaveOrCreateWidget() {
    if (!isConfigured(this.form)) {
      this.testStatus = 'fail';
      this.message = '请填写服务地址、账号和密码';
      this.requestUpdate();
      return;
    }
    this.saving = true;
    this.requestUpdate();
    try {
      await saveConfig(this.spCtx.api, this.form);
      if (this.widgetInfo && this.widgetInfo.widgetId) {
        await this.spCtx.api.widget.save({
          ...this.widgetInfo,
          config: {
            ...(this.widgetInfo.config || {}),
            showCover: this.form.showCover,
            showControls: this.form.showControls,
            autoOpen: this.form.autoOpen,
            coverStyle: this.form.coverStyle,
            showLyrics: this.form.showLyrics,
          },
        });
      }
      await player.refreshConfig();
      this.testStatus = 'ok';
      this.message = '';
      this.spCtx?.api?.window?.close?.();
    } catch (error) {
      this.testStatus = 'fail';
      this.message = error && error.message ? error.message : String(error);
    } finally {
      this.saving = false;
      this.requestUpdate();
    }
  }

  _openMain() {
    this.spCtx?.api?.window?.open({ componentName: 'zmusic-main', title: this.t('APP_NAME') });
  }

  _statusText() {
    if (this.testStatus === 'testing') return this.t('CFG_STATUS_TESTING');
    if (this.testStatus === 'ok') return this.t('CFG_STATUS_OK');
    if (this.testStatus === 'fail') return `${this.t('CFG_STATUS_FAIL')}${this.message}`;
    return this.t('CFG_STATUS_IDLE');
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
            padding: 18px;
            overflow: hidden;
          }
          .page.dark {
            --fg: #e8eaed;
            --muted: #9ca3af;
            --line: rgba(255, 255, 255, 0.12);
            --panel: rgba(38, 38, 38, 0.7);
            --input: #1f1f1f;
          }
          h1 {
            margin: 0 0 4px;
            font-size: 19px;
            font-weight: 650;
          }
          .subtitle {
            margin: 0 0 14px;
            font-size: 12px;
            color: var(--muted);
            line-height: 1.6;
          }
          .scroll {
            flex: 1;
            overflow-y: auto;
            padding-right: 4px;
          }
          section {
            background: var(--panel);
            border: 1px solid var(--line);
            border-radius: 10px;
            padding: 14px;
            margin-bottom: 12px;
          }
          h2 {
            margin: 0 0 12px;
            font-size: 14px;
            font-weight: 600;
          }
          h2::before {
            content: '';
            display: inline-block;
            width: 3px;
            height: 13px;
            background: #2563eb;
            border-radius: 2px;
            margin-right: 8px;
            vertical-align: -1px;
          }
          label.field {
            display: block;
            margin-bottom: 12px;
          }
          label.field:last-child {
            margin-bottom: 0;
          }
          .label {
            display: block;
            margin-bottom: 5px;
            font-size: 12px;
            font-weight: 500;
          }
          input[type='text'],
          input[type='password'] {
            width: 100%;
            box-sizing: border-box;
            padding: 8px 10px;
            border: 1px solid var(--line);
            border-radius: 6px;
            background: var(--input);
            color: var(--fg);
            font-size: 13px;
            outline: none;
          }
          input[type='text']:focus,
          input[type='password']:focus {
            border-color: #2563eb;
            box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
          }
          .hint {
            margin-top: 4px;
            font-size: 11px;
            color: var(--muted);
            line-height: 1.5;
          }
          .check {
            display: flex;
            align-items: center;
            gap: 8px;
            font-size: 13px;
            margin-bottom: 9px;
            cursor: pointer;
          }
          .style-options {
            display: flex;
            gap: 8px;
            margin-bottom: 12px;
          }
          .style-option {
            flex: 1;
            border: 1px solid var(--line);
            border-radius: 8px;
            background: var(--input);
            color: var(--fg);
            padding: 8px 6px;
            font-size: 12px;
            cursor: pointer;
            text-align: center;
          }
          .style-option.active {
            border-color: #2563eb;
            color: #2563eb;
            background: rgba(37, 99, 235, 0.08);
            font-weight: 600;
          }
          .check:last-child {
            margin-bottom: 0;
          }
          .check input {
            accent-color: #2563eb;
            width: 15px;
            height: 15px;
          }
          .status {
            font-size: 12px;
            margin-top: 10px;
            line-height: 1.5;
          }
          .status.ok {
            color: #16a34a;
          }
          .status.fail,
          .status.testing {
            color: #dc2626;
          }
          .actions {
            display: flex;
            justify-content: flex-end;
            align-items: center;
            gap: 8px;
            padding-top: 12px;
            border-top: 1px solid var(--line);
            flex-shrink: 0;
          }
          button {
            border-radius: 6px;
            font-size: 13px;
            cursor: pointer;
            padding: 8px 16px;
            border: 1px solid var(--line);
            background: var(--input);
            color: var(--fg);
          }
          button.primary {
            background: #2563eb;
            border-color: #2563eb;
            color: #fff;
          }
          button:disabled {
            opacity: 0.6;
            cursor: default;
          }
          .link {
            border: none;
            background: transparent;
            color: #2563eb;
            padding: 4px;
            margin-right: auto;
          }
        </style>
        <h1>${this.getTitle()}</h1>
        <p class="subtitle">${this.t('CFG_SUBTITLE')}</p>

        <div class="scroll">
          <section>
            <h2>${this.t('CFG_SECTION_CONNECTION')}</h2>
            <label class="field">
              <span class="label">${this.t('CFG_LABEL_API_BASE')}</span>
              <input
                type="text"
                .value=${f.apiBase}
                placeholder=${this.t('CFG_PLACEHOLDER_API_BASE')}
                @input=${(event) => this._update('apiBase', event.target.value)}
              />
              <div class="hint">${this.t('CFG_HINT_API_BASE')}</div>
            </label>
            <label class="field">
              <span class="label">${this.t('CFG_LABEL_STREAM_BASE')}</span>
              <input
                type="text"
                .value=${f.streamBase}
                placeholder=${this.t('CFG_PLACEHOLDER_STREAM_BASE')}
                @input=${(event) => this._update('streamBase', event.target.value)}
              />
              <div class="hint">${this.t('CFG_HINT_STREAM_BASE')}</div>
            </label>
            <label class="field">
              <span class="label">${this.t('CFG_LABEL_USER')}</span>
              <input
                type="text"
                .value=${f.username}
                autocomplete="off"
                @input=${(event) => this._update('username', event.target.value)}
              />
            </label>
            <label class="field">
              <span class="label">${this.t('CFG_LABEL_PASSWORD')}</span>
              <input
                type="password"
                .value=${f.password}
                autocomplete="new-password"
                @input=${(event) => this._update('password', event.target.value)}
              />
              <div class="hint">${this.t('CFG_HINT_PASSWORD')}</div>
            </label>
            <div class="status ${this.testStatus}">
              ${this._statusText()}
            </div>
          </section>

          <section>
            <h2>${this.t('CFG_SECTION_WIDGET')}</h2>
            <div class="label">${this.t('CFG_LABEL_COVER_STYLE')}</div>
            <div class="style-options">
              ${[
    { value: 'square', label: 'CFG_COVER_SQUARE' },
    { value: 'vinyl', label: 'CFG_COVER_VINYL' },
    { value: 'disc', label: 'CFG_COVER_DISC' },
  ].map(
    (option) => html`<button
                  type="button"
                  class="style-option ${f.coverStyle === option.value ? 'active' : ''}"
                  @click=${() => this._update('coverStyle', option.value)}
                >
                  ${this.t(option.label)}
                </button>`,
  )}
            </div>
            <label class="check">
              <input
                type="checkbox"
                .checked=${f.showCover}
                @change=${(event) => this._update('showCover', event.target.checked)}
              />
              ${this.t('CFG_LABEL_SHOW_COVER')}
            </label>
            <label class="check">
              <input
                type="checkbox"
                .checked=${f.showLyrics}
                @change=${(event) => this._update('showLyrics', event.target.checked)}
              />
              ${this.t('CFG_LABEL_SHOW_LYRICS')}
            </label>
            <div class="hint">${this.t('CFG_HINT_SHOW_LYRICS')}</div>
            <label class="check">
              <input
                type="checkbox"
                .checked=${f.showControls}
                @change=${(event) => this._update('showControls', event.target.checked)}
              />
              ${this.t('CFG_LABEL_SHOW_CONTROLS')}
            </label>
            <label class="check">
              <input
                type="checkbox"
                .checked=${f.autoOpen}
                @change=${(event) => this._update('autoOpen', event.target.checked)}
              />
              ${this.t('CFG_LABEL_AUTO_OPEN')}
            </label>
          </section>
        </div>

        <div class="actions">
          <button class="link" @click=${this._openMain}>${this.t('CFG_BTN_OPEN_MAIN')}</button>
          <button @click=${this._testConnection} ?disabled=${this.testStatus === 'testing'}>
            ${this.t('CFG_BTN_TEST')}
          </button>
          <button class="primary" @click=${this.handleSaveOrCreateWidget} ?disabled=${this.saving}>
            ${this.getButtonTitle()}
          </button>
        </div>
      </div>
    `;
  }
}
