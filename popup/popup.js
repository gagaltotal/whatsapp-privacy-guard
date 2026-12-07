/**
 * @fileoverview WhatsApp Privacy Guard — Popup Script v2
 * @description  Manages the extension popup UI across all supported browsers.
 *               Requires lib/browser-compat.js (WBC) to be loaded first.
 *
 * Compatible with: Chrome, Edge, Brave, Opera, Vivaldi, Arc,
 *   Samsung Internet, Yandex, Kiwi, Firefox, Waterfox, LibreWolf,
 *   Tor Browser, Floorp, Safari 15.4+
 *
 * Class hierarchy
 * ───────────────
 *  SchemaValidator  — settings validation (mirrors content.js)
 *  StorageAdapter   — WBC.storage wrapper
 *  TabBridge        — queries active tab & sends messages cross-browser
 *  PopupDOM         — encapsulates every DOM reference in popup.html
 *  PopupController  — root orchestrator
 *
 * @version 2.0.0
 * @license MIT
 */

/* global WBC */
'use strict';

(function () {

  /* ================================================================
     §1  CONSTANTS
     ================================================================ */

  const STORAGE_KEY = 'wpg_settings';

  const MSG = Object.freeze({
    GET_STATUS:      'WPG_GET_STATUS',
    UPDATE_SETTINGS: 'WPG_UPDATE_SETTINGS',
  });

  /** All legal dot-notation paths that UI controls may write. */
  const ALLOWED_PATHS = Object.freeze(new Set([
    'blurElements.messages',
    'blurElements.chatPreviews',
    'blurElements.media',
    'blurElements.profilePhotos',
    'blurElements.groupNames',
    'blurElements.contactNames',
    'blurElements.typingArea',
    'behavior.noDelay',
    'behavior.hoverAll',
    'behavior.blurStrength',
  ]));

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    blurElements: Object.freeze({
      messages: true, chatPreviews: true, media: true, profilePhotos: true,
      groupNames: true, contactNames: true, typingArea: false,
    }),
    behavior: Object.freeze({ noDelay: false, hoverAll: false, blurStrength: 8 }),
  });

  /* ================================================================
     §2  SCHEMA VALIDATOR
     ================================================================ */

  /**
   * @class SchemaValidator
   * @classdesc Validates/sanitises settings.  Prototype-pollution safe.
   */
  class SchemaValidator {

    static validate(raw) {
      const result = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;

      if (typeof raw.enabled === 'boolean') result.enabled = raw.enabled;

      if (raw.blurElements && typeof raw.blurElements === 'object' && !Array.isArray(raw.blurElements)) {
        for (const k of Object.keys(DEFAULT_SETTINGS.blurElements)) {
          if (Object.prototype.hasOwnProperty.call(raw.blurElements, k) &&
              typeof raw.blurElements[k] === 'boolean') {
            result.blurElements[k] = raw.blurElements[k];
          }
        }
      }

      if (raw.behavior && typeof raw.behavior === 'object' && !Array.isArray(raw.behavior)) {
        if (typeof raw.behavior.noDelay  === 'boolean') result.behavior.noDelay  = raw.behavior.noDelay;
        if (typeof raw.behavior.hoverAll === 'boolean') result.behavior.hoverAll = raw.behavior.hoverAll;
        if (typeof raw.behavior.blurStrength === 'number' && isFinite(raw.behavior.blurStrength)) {
          result.behavior.blurStrength =
            Math.max(2, Math.min(20, Math.round(raw.behavior.blurStrength)));
        }
      }

      return result;
    }

    /**
     * Deep-sets `value` at dot-notation `path` within a copy of `obj`.
     * Rejects paths not in ALLOWED_PATHS — prevents injection.
     */
    static setPath(obj, path, value) {
      if (!ALLOWED_PATHS.has(path)) {
        console.warn('[WPG Popup] Rejected unknown path:', path);
        return obj;
      }
      const clone  = JSON.parse(JSON.stringify(obj));
      const parts  = path.split('.');
      let   cursor = clone;

      for (let i = 0; i < parts.length - 1; i++) {
        const k = parts[i];
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') return obj;
        if (!cursor[k] || typeof cursor[k] !== 'object') cursor[k] = {};
        cursor = cursor[k];
      }
      const last = parts[parts.length - 1];
      if (last !== '__proto__' && last !== 'constructor') cursor[last] = value;
      return clone;
    }

    /** Reads value at dot-notation `path` from `obj`. */
    static getPath(obj, path) {
      if (!ALLOWED_PATHS.has(path)) return undefined;
      let cursor = obj;
      for (const k of path.split('.')) {
        if (cursor === null || typeof cursor !== 'object') return undefined;
        if (!Object.prototype.hasOwnProperty.call(cursor, k)) return undefined;
        cursor = cursor[k];
      }
      return cursor;
    }
  }

  /* ================================================================
     §3  STORAGE ADAPTER
     ================================================================ */

  /**
   * @class StorageAdapter
   * @classdesc Thin wrapper over WBC.storage that validates on reads.
   */
  class StorageAdapter {

    async loadSettings() {
      try {
        const res = await WBC.storage.get(STORAGE_KEY);
        return SchemaValidator.validate(res?.[STORAGE_KEY] ?? null);
      } catch {
        return SchemaValidator.validate(null);
      }
    }

    async saveSettings(settings) {
      try {
        await WBC.storage.set({ [STORAGE_KEY]: SchemaValidator.validate(settings) });
        return true;
      } catch {
        return false;
      }
    }
  }

  /* ================================================================
     §4  TAB BRIDGE
     ================================================================ */

  /**
   * @class TabBridge
   * @classdesc Detects the active WhatsApp Web tab and relays messages.
   *            Uses WBC.tabs which normalises both Promise and callback
   *            APIs across all browsers.
   */
  class TabBridge {
    #tab  = null;
    #isWA = false;

    async detect() {
      try {
        const tabs = await WBC.tabs.query({ active: true, currentWindow: true });
        this.#tab  = tabs?.[0] ?? null;
        this.#isWA = Boolean(this.#tab?.url?.startsWith('https://web.whatsapp.com'));
      } catch {
        this.#tab  = null;
        this.#isWA = false;
      }
    }

    get isWhatsApp() { return this.#isWA; }

    /**
     * Sends a message to the content script.
     * Returns null silently if the tab has no content script yet
     * (e.g. WhatsApp is loading) — WBC.tabs.sendMessage already handles that.
     *
     * @param {string} type
     * @param {*}      [payload]
     * @returns {Promise<*|null>}
     */
    async send(type, payload) {
      if (!this.#isWA || !this.#tab?.id) return null;
      const msg = payload !== undefined ? { type, payload } : { type };
      return WBC.tabs.sendMessage(this.#tab.id, msg);
    }
  }

  /* ================================================================
     §5  POPUP DOM
     ================================================================ */

  /**
   * @class PopupDOM
   * @classdesc Single access point for every DOM reference.
   *            Writes only via textContent — never innerHTML.
   */
  class PopupDOM {

    popup; mainToggle; statusBar; statusIcon; statusText;
    warning; loading; settings; blurSlider; blurVal;
    resetBtn; settingInputs;

    constructor() {
      this.popup         = this.#req('js-popup');
      this.mainToggle    = this.#req('js-main-toggle');
      this.statusBar     = this.#req('js-status-bar');
      this.statusIcon    = this.#req('js-status-icon');
      this.statusText    = this.#req('js-status-text');
      this.warning       = this.#req('js-warning');
      this.loading       = this.#req('js-loading');
      this.settings      = this.#req('js-settings');
      this.blurSlider    = this.#req('js-blur-strength');
      this.blurVal       = this.#req('js-blur-val');
      this.resetBtn      = this.#req('js-reset');
      this.settingInputs = document.querySelectorAll('[data-setting]');
    }

    applySettings(settings, isEnabled) {
      this.mainToggle.checked = Boolean(isEnabled);
      this.#updateStatus(isEnabled);
      this.popup.classList.toggle('popup--disabled', !isEnabled);

      for (const input of this.settingInputs) {
        const path = input.dataset.setting;
        if (!path || !ALLOWED_PATHS.has(path)) continue;
        const value = SchemaValidator.getPath(settings, path);
        if (typeof value === 'boolean') {
          input.checked = value;
          input.setAttribute('aria-checked', String(value));
        }
      }

      const strength = settings.behavior?.blurStrength ?? 8;
      this.blurSlider.value = strength;
      this.blurSlider.setAttribute('aria-valuenow', strength);
      this.blurSlider.setAttribute('aria-valuetext', `${strength} pixels`);
      this.#updateSlider(strength);
    }

    setWarning(visible) { this.warning.hidden = !visible; }

    showSettings() {
      this.loading.hidden  = true;
      this.settings.hidden = false;
    }

    updateSlider(val) { this.#updateSlider(val); }

    /* ---- private ---- */

    #req(id) {
      const el = document.getElementById(id);
      if (!el) throw new Error(`PopupDOM: #${id} not found.`);
      return el;
    }

    #updateStatus(enabled) {
      if (enabled) {
        this.statusBar.classList.remove('status-bar--off');
        this.statusIcon.textContent = '🔒';    /* textContent — no XSS */
        this.statusText.textContent = 'Privacy Mode Active';
      } else {
        this.statusBar.classList.add('status-bar--off');
        this.statusIcon.textContent = '🔓';
        this.statusText.textContent = 'Privacy Mode Inactive';
      }
    }

    #updateSlider(val) {
      this.blurVal.textContent = `${val}px`;
      const pct = ((val - 2) / 18) * 100;
      /* CSS custom property drives the gradient fill cross-browser. */
      this.blurSlider.style.setProperty('--slider-pct', `${pct.toFixed(1)}%`);
    }
  }

  /* ================================================================
     §6  POPUP CONTROLLER  (root orchestrator)
     ================================================================ */

  /**
   * @class PopupController
   * @classdesc Owns all component instances and wires event handlers.
   *            Settings flow:
   *              change → save to storage → relay to content script
   */
  class PopupController {
    #settings;
    #storage;
    #bridge;
    #dom;

    constructor() {
      this.#settings = SchemaValidator.validate(null);
      this.#storage  = new StorageAdapter();
      this.#bridge   = new TabBridge();
      this.#dom      = new PopupDOM();
    }

    async init() {
      /* 1. Detect active tab. */
      await this.#bridge.detect();
      this.#dom.setWarning(!this.#bridge.isWhatsApp);

      /* 2. Load persisted settings. */
      this.#settings = await this.#storage.loadSettings();

      /* 3. Prefer live state from content script (may differ if Alt+X was used). */
      if (this.#bridge.isWhatsApp) {
        const live = await this.#bridge.send(MSG.GET_STATUS);
        if (live?.settings) {
          this.#settings = SchemaValidator.validate(live.settings);
        }
      }

      /* 4. Render. */
      this.#dom.applySettings(this.#settings, this.#settings.enabled);
      this.#dom.showSettings();

      /* 5. Wire events. */
      this.#bindEvents();
    }

    /* ---- event wiring ---- */

    #bindEvents() {

      /* Main ON/OFF toggle */
      this.#dom.mainToggle.addEventListener('change', async (e) => {
        await this.#update('enabled', Boolean(e.target.checked));
      });

      /* Setting checkboxes */
      for (const input of this.#dom.settingInputs) {
        input.addEventListener('change', async (e) => {
          const path = e.target.dataset.setting;
          if (path) await this.#update(path, Boolean(e.target.checked));
        });
      }

      /* Blur slider — preview on drag, save on release */
      this.#dom.blurSlider.addEventListener('input', (e) => {
        const val = parseInt(e.target.value, 10);
        if (!isNaN(val)) {
          this.#dom.updateSlider(val);
          this.#preview('behavior.blurStrength', val);
        }
      });

      this.#dom.blurSlider.addEventListener('change', async (e) => {
        const val = parseInt(e.target.value, 10);
        if (!isNaN(val)) await this.#update('behavior.blurStrength', val);
      });

      /* Reset */
      this.#dom.resetBtn.addEventListener('click', async () => {
        this.#settings = SchemaValidator.validate(null);
        this.#dom.applySettings(this.#settings, this.#settings.enabled);
        await this.#storage.saveSettings(this.#settings);
        await this.#bridge.send(MSG.UPDATE_SETTINGS, this.#settings);
      });
    }

    /* ---- helpers ---- */

    async #update(path, value) {
      this.#settings = path === 'enabled'
        ? { ...this.#settings, enabled: Boolean(value) }
        : SchemaValidator.setPath(this.#settings, path, value);

      this.#dom.applySettings(this.#settings, this.#settings.enabled);
      await this.#storage.saveSettings(this.#settings);
      await this.#bridge.send(MSG.UPDATE_SETTINGS, this.#settings);
    }

    async #preview(path, value) {
      const preview = SchemaValidator.setPath(this.#settings, path, value);
      await this.#bridge.send(MSG.UPDATE_SETTINGS, preview);
    }
  }

  /* ================================================================
     §7  ENTRY POINT
     ================================================================ */

  document.addEventListener('DOMContentLoaded', async () => {
    try {
      const ctrl = new PopupController();
      await ctrl.init();
    } catch (err) {
      console.error('[WPG Popup] Init error:', err?.message);
    }
  }, { once: true });

})();
