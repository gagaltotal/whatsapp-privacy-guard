/**
 * @fileoverview WhatsApp Privacy Guard — Content Script v2
 * @description  Injected into every https://web.whatsapp.com page.
 *               Blurs sensitive UI areas; hover reveals content.
 *               Depends on lib/browser-compat.js (WBC) loaded first.
 *
 * Compatible with:
 *   Chrome 109+, Edge 109+, Brave, Opera 95+, Vivaldi, Arc,
 *   Samsung Internet 20+, Yandex Browser, Kiwi (Android),
 *   Firefox 109+, Waterfox, LibreWolf, Tor Browser, Floorp,
 *   Safari 15.4+ (via Xcode Safari Web Extension Converter)
 *
 * Class hierarchy
 * ───────────────
 *  Logger           — levelled console logging
 *  SchemaValidator  — settings validation; prototype-pollution safe
 *  StorageManager   — WBC storage wrapper + cross-browser onChanged
 *  StyleEngine      — CSS custom-property & class management on <html>
 *  ElementRegistry  — data-attribute tagging; WeakSet-backed
 *  MutationWatcher  — debounced MutationObserver for WA SPA updates
 *  KeyboardHandler  — Alt+X shortcut (capture, non-passive)
 *  NotificationUI   — Shadow-DOM (closed) toast notifications
 *  MessageHandler   — WBC onMessage with strict sender validation
 *  PrivacyGuard     — root orchestrator
 *
 * Security
 * ────────
 *  • No eval, no Function(), no remote code, no innerHTML with data.
 *  • All storage data validated through SchemaValidator before use.
 *  • CSS values sanitised (regex strip) before writing to custom props.
 *  • Message origin verified: sender.id === WBC.runtime.id.
 *  • Shadow DOM (closed) isolates notification markup.
 *  • WeakSet for element refs — GC-friendly, no memory leak.
 *  • Object.freeze on every const object.
 *  • Double-injection guard via read-only document attribute.
 *  • ALLOWED_CLASSES / ALLOWED_CSS_VARS whitelists prevent injection.
 *
 * @version 2.0.0
 * @license MIT
 */

/* global WBC, WPGBrowserCompat */

(function bootstrap(window, document) {
  'use strict';

  /* ── Double-injection guard ──────────────────────────────── */
  const INJECT_ATTR = 'data-wpg-v2';
  if (document.documentElement.hasAttribute(INJECT_ATTR)) return;
  document.documentElement.setAttribute(INJECT_ATTR, '1');

  /* ── Verify the compat layer loaded (should always pass) ── */
  if (typeof WBC === 'undefined') {
    console.error('[WPG] browser-compat.js not loaded before content.js.');
    return;
  }

  /* ================================================================
     §1  FROZEN CONSTANTS
     ================================================================ */

  const BLUR_ATTR     = 'data-wpg-blur';
  const CATEGORY_ATTR = 'data-wpg-category';
  const STORAGE_KEY   = 'wpg_settings';

  const CLASS_ACTIVE    = 'wpg-active';
  const CLASS_NO_DELAY  = 'wpg-no-delay';
  const CLASS_HOVER_ALL = 'wpg-hover-all';

  const ALLOWED_CLASSES = Object.freeze(
    new Set([CLASS_ACTIVE, CLASS_NO_DELAY, CLASS_HOVER_ALL])
  );

  const ALLOWED_CSS_VARS = Object.freeze(
    new Set(['blur-strength', 'transition-dur', 'reveal-dur', 'hover-delay'])
  );

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    blurElements: Object.freeze({
      messages:      true,
      chatPreviews:  true,
      media:         true,
      profilePhotos: true,
      groupNames:    true,
      contactNames:  true,
      typingArea:    false,
    }),
    behavior: Object.freeze({
      noDelay:      false,
      hoverAll:     false,
      blurStrength: 8,
    }),
  });

  /**
   * WhatsApp Web element selectors by privacy category.
   * Uses data-testid attributes where possible (more stable than
   * dynamically generated class names across WAWeb updates).
   * Multiple fallback selectors increase resilience.
   */
  const ELEMENT_SELECTORS = Object.freeze({

    messages: Object.freeze({
      label: 'Chat Messages',
      selectors: Object.freeze([
        '.message-in',
        '.message-out',
        '[data-id]',
        '[data-testid^="msg-"]',
      ]),
    }),

    chatPreviews: Object.freeze({
      label: 'Message Previews',
      selectors: Object.freeze([
        '[data-testid="last-msg"]',
        'span[data-testid="last-msg"]',
        '[data-testid="cell-frame-container"] [data-testid="last-msg"]',
      ]),
    }),

    media: Object.freeze({
      label: 'Media',
      selectors: Object.freeze([
        'img[src^="blob:"]',
        '[data-testid="image-thumb"]',
        '[data-testid="media-sticker-container"]',
        '[data-testid="media-url-preview-with-background"]',
        'video',
      ]),
    }),

    profilePhotos: Object.freeze({
      label: 'Profile Photos',
      selectors: Object.freeze([
        '[data-testid="user-avatar"]',
        '[data-testid="default-user"]',
        '[data-testid="avatar-container"] img',
        'img[draggable="false"]',
      ]),
    }),

    groupNames: Object.freeze({
      label: 'Group Names',
      selectors: Object.freeze([
        '[data-testid="conversation-title"]',
        'header [data-testid="conversation-title"]',
        'span[data-testid="conversation-title"]',
      ]),
    }),

    contactNames: Object.freeze({
      label: 'Contact Names (Sidebar)',
      selectors: Object.freeze([
        '[data-testid="cell-frame-title"]',
        'span[data-testid="cell-frame-title"]',
        '[data-testid="contact-info-container"] h2',
      ]),
    }),

    typingArea: Object.freeze({
      label: 'Typing Area',
      selectors: Object.freeze([
        '[data-testid="compose-box-input"]',
        '[contenteditable="true"][data-lexical-editor="true"]',
        'div[role="textbox"][contenteditable="true"]',
      ]),
    }),
  });

  const MSG = Object.freeze({
    GET_STATUS:      'WPG_GET_STATUS',
    UPDATE_SETTINGS: 'WPG_UPDATE_SETTINGS',
    TOGGLE:          'WPG_TOGGLE',
  });

  /* ================================================================
     §2  LOGGER
     ================================================================ */

  /**
   * @class Logger
   * @classdesc Structured, levelled console logger.
   *            Debug and info are gated behind #debugMode.
   *            Never logs sensitive user data.
   */
  class Logger {
    #prefix;
    #debugMode;

    /**
     * @param {string}  [prefix='[WPG]']
     * @param {boolean} [debugMode=false]
     */
    constructor(prefix = '[WPG]', debugMode = false) {
      this.#prefix    = String(prefix).slice(0, 32);
      this.#debugMode = Boolean(debugMode);
    }

    debug(...a) { if (this.#debugMode) console.debug(this.#prefix, ...a); }
    info(...a)  { if (this.#debugMode) console.info(this.#prefix, ...a);  }
    warn(...a)  { console.warn(this.#prefix, ...a);  }
    error(...a) { console.error(this.#prefix, ...a); }

    setDebugMode(v) { this.#debugMode = Boolean(v); }
  }

  /* ================================================================
     §3  SCHEMA VALIDATOR
     ================================================================ */

  /**
   * @class SchemaValidator
   * @classdesc Validates and sanitises settings read from storage.
   *            Prevents prototype pollution, type confusion, and
   *            numeric out-of-range values.
   *            All methods are static; never instantiated.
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

    static defaults() {
      return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    }
  }

  /* ================================================================
     §4  STORAGE MANAGER
     ================================================================ */

  /**
   * @class StorageManager
   * @classdesc Wraps WBC.storage (which already unifies browser.* /
   *            chrome.* namespaces) with schema validation.
   */
  class StorageManager {
    #log;

    /** @param {Logger} logger */
    constructor(logger) {
      this.#log = logger;
    }

    /**
     * Loads and validates settings from sync storage.
     * @returns {Promise<Object>}
     */
    async load() {
      try {
        const res = await WBC.storage.get(STORAGE_KEY);
        return SchemaValidator.validate(res?.[STORAGE_KEY] ?? null);
      } catch (err) {
        this.#log.warn('Storage load failed — using defaults:', err?.message);
        return SchemaValidator.defaults();
      }
    }

    /**
     * Validates and saves settings to sync storage.
     * @param {Object} settings
     * @returns {Promise<boolean>}
     */
    async save(settings) {
      try {
        const v = SchemaValidator.validate(settings);
        await WBC.storage.set({ [STORAGE_KEY]: v });
        return true;
      } catch (err) {
        this.#log.warn('Storage save failed:', err?.message);
        return false;
      }
    }

    /**
     * Subscribes to external storage changes.
     * Compatible with all browsers via WBC.storage.onChanged.
     *
     * @param {function(Object):void} callback
     * @returns {function():void} Unsubscribe function.
     */
    onChange(callback) {
      const handler = (changes, area) => {
        if (area !== 'sync') return;
        if (!Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY)) return;
        callback(SchemaValidator.validate(changes[STORAGE_KEY]?.newValue ?? {}));
      };
      WBC.storage.onChanged.addListener(handler);
      return () => WBC.storage.onChanged.removeListener(handler);
    }
  }

  /* ================================================================
     §5  STYLE ENGINE
     ================================================================ */

  /**
   * @class StyleEngine
   * @classdesc Manages CSS custom properties and class-based visual
   *            states on <html>.  All writes are sanitised.
   */
  class StyleEngine {
    #root;
    #log;

    /** @param {Logger} logger */
    constructor(logger) {
      this.#log  = logger;
      this.#root = document.documentElement;
    }

    /**
     * Writes a CSS custom property (--wpg-{name}) to <html>.
     * Only names in ALLOWED_CSS_VARS are accepted.
     * Value is sanitised to strip characters unsafe in CSS context.
     *
     * @param {string} name  - Suffix after '--wpg-' (e.g. 'blur-strength').
     * @param {string} value - CSS value string.
     */
    setCSSVar(name, value) {
      if (!ALLOWED_CSS_VARS.has(name)) {
        this.#log.warn('StyleEngine: rejected unknown CSS var:', name);
        return;
      }
      const safe = String(value).replace(/[<>"'`;\\{}()[\]]/g, '');
      this.#root.style.setProperty(`--wpg-${name}`, safe);
    }

    /** @param {string} cls */
    addClass(cls) {
      if (ALLOWED_CLASSES.has(cls)) this.#root.classList.add(cls);
    }

    /** @param {string} cls */
    removeClass(cls) {
      if (ALLOWED_CLASSES.has(cls)) this.#root.classList.remove(cls);
    }

    /**
     * @param {string}  cls
     * @param {boolean} force
     */
    toggleClass(cls, force) {
      if (ALLOWED_CLASSES.has(cls)) this.#root.classList.toggle(cls, Boolean(force));
    }

    /** @param {string} cls @returns {boolean} */
    hasClass(cls) { return this.#root.classList.contains(cls); }

    /** Clamps px to [2,20] and writes the blur-strength CSS var. */
    setBlurStrength(px) {
      this.setCSSVar('blur-strength', `${Math.max(2, Math.min(20, Number(px) || 8))}px`);
    }

    /** Removes all WPG classes and custom properties from <html>. */
    reset() {
      for (const cls of ALLOWED_CLASSES)   this.#root.classList.remove(cls);
      for (const name of ALLOWED_CSS_VARS) this.#root.style.removeProperty(`--wpg-${name}`);
    }
  }

  /* ================================================================
     §6  ELEMENT REGISTRY
     ================================================================ */

  /**
   * @class ElementRegistry
   * @classdesc Tags privacy-sensitive DOM elements with data attributes.
   *            CSS rules in styles.css target those attributes.
   *            WeakSet avoids memory leaks when elements leave the DOM.
   */
  class ElementRegistry {
    #tagged;
    #activeCategories;
    #log;

    /** @param {Logger} logger */
    constructor(logger) {
      this.#log              = logger;
      this.#tagged           = new WeakSet();
      this.#activeCategories = new Set();
    }

    /**
     * Updates active categories from settings.
     * @param {Object.<string,boolean>} blurElements
     */
    setActiveCategories(blurElements) {
      this.#activeCategories.clear();
      for (const [cat, on] of Object.entries(blurElements)) {
        if (on && Object.prototype.hasOwnProperty.call(ELEMENT_SELECTORS, cat)) {
          this.#activeCategories.add(cat);
        }
      }
      this.#log.debug('Active categories:', [...this.#activeCategories]);
    }

    /**
     * Scans `root` and tags all matching elements not yet tagged.
     * @param {ParentNode} [root=document]
     * @returns {number} Newly tagged count.
     */
    tagAll(root = document) {
      let count = 0;
      for (const cat of this.#activeCategories) {
        const cfg = ELEMENT_SELECTORS[cat];
        if (!cfg) continue;
        const selector = cfg.selectors.join(', ');
        try {
          for (const el of root.querySelectorAll(selector)) {
            if (!this.#tagged.has(el)) {
              this.#tag(el, cat);
              count++;
            }
          }
        } catch (err) {
          this.#log.warn(`Bad selector for "${cat}":`, err.message);
        }
      }
      return count;
    }

    /**
     * Tags newly added nodes from a MutationRecord batch.
     * @param {Node[]} nodes
     * @returns {number}
     */
    tagNewNodes(nodes) {
      let count = 0;
      for (const node of nodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const selfCat = this.#matchCategory(node);
        if (selfCat && !this.#tagged.has(node)) { this.#tag(node, selfCat); count++; }
        count += this.tagAll(node);
      }
      return count;
    }

    /** Removes all data attributes from currently tagged elements in the DOM. */
    untagAll() {
      const tagged = document.querySelectorAll(`[${BLUR_ATTR}]`);
      for (const el of tagged) {
        el.removeAttribute(BLUR_ATTR);
        el.removeAttribute(CATEGORY_ATTR);
      }
      this.#log.debug(`Untagged ${tagged.length} elements.`);
    }

    /** Removes all tags then re-tags the whole document. */
    refresh() {
      this.untagAll();
      return this.tagAll(document);
    }

    /* ---- private ---- */

    #tag(el, category) {
      el.setAttribute(BLUR_ATTR, 'true');
      el.setAttribute(CATEGORY_ATTR, category);
      this.#tagged.add(el);
    }

    #matchCategory(el) {
      for (const cat of this.#activeCategories) {
        for (const sel of (ELEMENT_SELECTORS[cat]?.selectors ?? [])) {
          try { if (el.matches(sel)) return cat; } catch (_) { /* skip bad sel */ }
        }
      }
      return null;
    }
  }

  /* ================================================================
     §7  MUTATION WATCHER
     ================================================================ */

  /**
   * @class MutationWatcher
   * @classdesc Debounced MutationObserver that tags newly added elements.
   *            WhatsApp Web is a React SPA; new content mounts constantly.
   */
  class MutationWatcher {
    #observer;
    #registry;
    #log;
    #queue;
    #timer;
    #running;

    static #DEBOUNCE_MS = 60;

    /**
     * @param {ElementRegistry} registry
     * @param {Logger}          logger
     */
    constructor(registry, logger) {
      this.#registry = registry;
      this.#log      = logger;
      this.#queue    = [];
      this.#timer    = null;
      this.#running  = false;
      this.#observer = new MutationObserver(this.#onMutation.bind(this));
    }

    start() {
      if (this.#running) return;
      const target =
        document.getElementById('app') ||
        document.querySelector('[data-testid="app-wrapper"]') ||
        document.body;

      this.#observer.observe(target, { childList: true, subtree: true });
      this.#running = true;
      this.#log.debug('MutationWatcher started.');
    }

    stop() {
      if (!this.#running) return;
      this.#observer.disconnect();
      clearTimeout(this.#timer);
      this.#queue   = [];
      this.#running = false;
      this.#log.debug('MutationWatcher stopped.');
    }

    /* ---- private ---- */

    #onMutation(records) {
      for (const r of records) {
        if (r.type === 'childList' && r.addedNodes.length) {
          this.#queue.push(...r.addedNodes);
        }
      }
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => this.#flush(), MutationWatcher.#DEBOUNCE_MS);
    }

    #flush() {
      const nodes = this.#queue.splice(0);
      if (!nodes.length) return;
      const count = this.#registry.tagNewNodes(nodes);
      if (count > 0) this.#log.debug(`Tagged ${count} new element(s).`);
    }
  }

  /* ================================================================
     §8  KEYBOARD HANDLER
     ================================================================ */

  /**
   * @class KeyboardHandler
   * @classdesc Alt+X shortcut in the capture phase so it fires before
   *            WhatsApp's own key handlers.
   */
  class KeyboardHandler {
    #callback;
    #log;
    #boundHandler;
    #active;

    static SHORTCUT = Object.freeze({
      key: 'x', altKey: true, ctrlKey: false, shiftKey: false, metaKey: false,
    });

    /**
     * @param {function():void} callback
     * @param {Logger}          logger
     */
    constructor(callback, logger) {
      this.#callback     = callback;
      this.#log          = logger;
      this.#active       = false;
      this.#boundHandler = this.#onKeyDown.bind(this);
    }

    activate() {
      if (this.#active) return;
      document.addEventListener('keydown', this.#boundHandler, { capture: true, passive: false });
      this.#active = true;
      this.#log.debug('KeyboardHandler: Alt+X active.');
    }

    deactivate() {
      if (!this.#active) return;
      document.removeEventListener('keydown', this.#boundHandler, { capture: true });
      this.#active = false;
    }

    /* ---- private ---- */

    #onKeyDown(event) {
      const sc = KeyboardHandler.SHORTCUT;
      if (
        event.key.toLowerCase() === sc.key &&
        event.altKey   === sc.altKey  &&
        event.ctrlKey  === sc.ctrlKey &&
        event.shiftKey === sc.shiftKey &&
        event.metaKey  === sc.metaKey
      ) {
        event.preventDefault();
        event.stopPropagation();
        this.#callback();
      }
    }
  }

  /* ================================================================
     §9  NOTIFICATION UI  (Shadow DOM, all browsers)
     ================================================================ */

  /**
   * @class NotificationUI
   * @classdesc Renders toast notifications inside a closed Shadow DOM.
   *            Compatible with Chrome, Firefox, Safari, and all Chromium
   *            forks that support Shadow DOM (universal since 2018).
   */
  class NotificationUI {
    #host;
    #shadow;
    #wrapper;
    #toasts;

    static #DURATION = 2800;

    constructor() {
      this.#toasts = new Set();
      this.#buildHost();
    }

    /**
     * Shows a toast.  Uses textContent — never innerHTML.
     *
     * @param {string}              message
     * @param {'on'|'off'|'info'}   [type='info']
     */
    show(message, type = 'info') {
      if (!this.#wrapper) return;

      const toast = document.createElement('div');
      toast.className = `toast toast--${type}`;
      toast.setAttribute('role', 'alert');

      const icon = document.createElement('span');
      icon.className   = 'toast__icon';
      icon.textContent = type === 'on' ? '🔒' : type === 'off' ? '🔓' : 'ℹ';

      const text = document.createElement('span');
      text.className   = 'toast__text';
      text.textContent = String(message).slice(0, 160);  /* textContent — no XSS */

      toast.appendChild(icon);
      toast.appendChild(text);
      this.#wrapper.appendChild(toast);
      this.#toasts.add(toast);

      /* Trigger entrance via double-rAF (ensures layout before class add). */
      requestAnimationFrame(() => {
        requestAnimationFrame(() => toast.classList.add('toast--visible'));
      });

      setTimeout(() => this.#remove(toast), NotificationUI.#DURATION);
    }

    destroy() { this.#host?.remove(); }

    /* ---- private ---- */

    #buildHost() {
      this.#host = document.createElement('div');
      this.#host.id = 'wpg-notification-host';

      /* Closed shadow — external JS cannot reach our internals. */
      this.#shadow = this.#host.attachShadow({ mode: 'closed' });

      const style = document.createElement('style');
      /* All style values here are hard-coded constants — no user data. */
      style.textContent = `
        :host {
          all: initial;
          position: fixed;
          bottom: 22px;
          right:  22px;
          z-index: 2147483647;
          display: flex;
          flex-direction: column;
          align-items: flex-end;
          gap: 8px;
          pointer-events: none;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI",
                       "Helvetica Neue", Arial, sans-serif;
        }
        .toast {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 11px 15px;
          background: rgba(21, 28, 36, 0.96);
          border: 1px solid rgba(255,255,255,0.09);
          border-radius: 10px;
          color: #e9edef;
          font-size: 13px;
          font-weight: 500;
          line-height: 1.4;
          box-shadow: 0 6px 24px rgba(0,0,0,0.35);
          -webkit-backdrop-filter: blur(12px);
                  backdrop-filter: blur(12px);
          max-width: 280px;
          opacity: 0;
          -webkit-transform: translateX(20px) scale(0.95);
                  transform: translateX(20px) scale(0.95);
          -webkit-transition: opacity 0.22s ease,
                  -webkit-transform 0.22s cubic-bezier(0.4,0,0.2,1);
                  transition: opacity 0.22s ease,
                  transform 0.22s cubic-bezier(0.4,0,0.2,1);
          pointer-events: none;
        }
        .toast--visible {
          opacity: 1;
          -webkit-transform: translateX(0) scale(1);
                  transform: translateX(0) scale(1);
        }
        .toast--on   { border-left: 3px solid #25D366; }
        .toast--off  { border-left: 3px solid #667781; }
        .toast--info { border-left: 3px solid #00A884; }
        .toast__icon { font-size: 15px; flex-shrink: 0; }
        .toast__text { word-break: break-word; }
        @media (prefers-reduced-motion: reduce) {
          .toast { -webkit-transition: none; transition: none; }
        }
      `;

      this.#wrapper = document.createElement('div');
      this.#wrapper.id = 'wpg-toasts';
      this.#shadow.appendChild(style);
      this.#shadow.appendChild(this.#wrapper);

      const append = () => document.body?.appendChild(this.#host);
      document.body ? append() : document.addEventListener('DOMContentLoaded', append, { once: true });
    }

    #remove(toast) {
      toast.style.opacity   = '0';
      toast.style.webkitTransform = toast.style.transform = 'translateX(20px) scale(0.95)';
      setTimeout(() => { toast.remove(); this.#toasts.delete(toast); }, 240);
    }
  }

  /* ================================================================
     §10  MESSAGE HANDLER
     ================================================================ */

  /**
   * @class MessageHandler
   * @classdesc Wraps WBC.runtime.onMessage (which resolves to either
   *            browser.runtime.onMessage or chrome.runtime.onMessage)
   *            with strict sender validation.
   */
  class MessageHandler {
    #handlers;
    #log;
    #boundListener;
    #active;

    /** @param {Logger} logger */
    constructor(logger) {
      this.#log           = logger;
      this.#handlers      = new Map();
      this.#active        = false;
      this.#boundListener = this.#dispatch.bind(this);
    }

    /**
     * @param {string}   type
     * @param {function} handler  — (payload, sender) → value | Promise
     */
    on(type, handler) {
      if (typeof type !== 'string' || typeof handler !== 'function') {
        throw new TypeError('MessageHandler.on: invalid arguments.');
      }
      this.#handlers.set(type, handler);
    }

    activate() {
      if (this.#active) return;
      WBC.runtime.onMessage.addListener(this.#boundListener);
      this.#active = true;
    }

    deactivate() {
      if (!this.#active) return;
      WBC.runtime.onMessage.removeListener(this.#boundListener);
      this.#active = false;
    }

    /* ---- private ---- */

    #dispatch(message, sender, respond) {
      /* Validate message structure. */
      if (!message || typeof message !== 'object' || typeof message.type !== 'string') {
        return false;
      }

      /* Security: only accept from our own extension (all browsers). */
      if (sender.id !== WBC.runtime.id) {
        this.#log.warn('Rejected message from unknown sender:', sender.id);
        return false;
      }

      const handler = this.#handlers.get(message.type);
      if (!handler) return false;

      try {
        const result = handler(message.payload ?? null, sender);

        if (result instanceof Promise) {
          result
            .then(respond)
            .catch(err => {
              this.#log.error('Async handler error:', err?.message);
              respond({ error: 'Internal error.' });
            });
          return true; /* Keep channel open for async response. */
        }

        respond(result);
        return false;
      } catch (err) {
        this.#log.error('Handler threw:', err?.message);
        respond({ error: 'Handler threw.' });
        return false;
      }
    }
  }

  /* ================================================================
     §11  PRIVACY GUARD  (root orchestrator)
     ================================================================ */

  /**
   * @class PrivacyGuard
   * @classdesc Owns all component instances, manages initialisation
   *            order, and drives the enabled/disabled lifecycle.
   */
  class PrivacyGuard {
    #settings;
    #log;
    #storage;
    #style;
    #registry;
    #watcher;
    #keyboard;
    #notify;
    #messages;
    #storageUnsub;
    #initialized;

    constructor() {
      this.#initialized  = false;
      this.#settings     = SchemaValidator.defaults();
      this.#storageUnsub = null;

      this.#log      = new Logger('[WPG]', false);
      this.#storage  = new StorageManager(this.#log);
      this.#style    = new StyleEngine(this.#log);
      this.#registry = new ElementRegistry(this.#log);
      this.#watcher  = new MutationWatcher(this.#registry, this.#log);
      this.#notify   = new NotificationUI();
      this.#keyboard = new KeyboardHandler(() => this.toggle(), this.#log);
      this.#messages = new MessageHandler(this.#log);

      this.#registerMessages();
    }

    /**
     * Async initialisation — loads settings, activates listeners.
     * @returns {Promise<void>}
     */
    async initialize() {
      if (this.#initialized) return;
      this.#log.info('Initialising…');

      this.#settings = await this.#storage.load();

      this.#storageUnsub = this.#storage.onChange(async (updated) => {
        this.#log.debug('External storage change detected.');
        await this.#apply(updated, false);
        this.#settings = updated;
      });

      this.#messages.activate();
      this.#keyboard.activate();

      await this.#apply(this.#settings, false);

      this.#initialized = true;
      this.#log.info('Ready. enabled =', this.#settings.enabled);
    }

    /** Toggles privacy mode and persists. */
    async toggle() {
      this.#settings = { ...this.#settings, enabled: !this.#settings.enabled };
      await this.#apply(this.#settings, true);
      await this.#storage.save(this.#settings);
    }

    /**
     * Accepts an incoming settings payload (from popup).
     * @param {Object} incoming
     */
    async receiveSettings(incoming) {
      const v = SchemaValidator.validate(incoming);
      await this.#apply(v, false);
      this.#settings = v;
      await this.#storage.save(v);
    }

    /** @returns {{ enabled: boolean, settings: Object }} */
    getStatus() {
      return {
        enabled:  this.#settings.enabled,
        settings: JSON.parse(JSON.stringify(this.#settings)),
      };
    }

    /** Full cleanup. */
    destroy() {
      this.#watcher.stop();
      this.#keyboard.deactivate();
      this.#messages.deactivate();
      this.#style.reset();
      this.#registry.untagAll();
      this.#notify.destroy();
      this.#storageUnsub?.();
      this.#log.info('Destroyed.');
    }

    /* ---- private ---- */

    async #apply(settings, notify) {
      this.#style.setBlurStrength(settings.behavior?.blurStrength ?? 8);
      this.#style.toggleClass(CLASS_NO_DELAY,  settings.behavior?.noDelay  ?? false);
      this.#style.toggleClass(CLASS_HOVER_ALL, settings.behavior?.hoverAll ?? false);

      if (settings.enabled) await this.#enable(settings, notify);
      else                   await this.#disable(notify);
    }

    async #enable(settings, notify) {
      this.#registry.setActiveCategories(settings.blurElements ?? {});
      this.#style.addClass(CLASS_ACTIVE);
      const count = this.#registry.tagAll(document);
      this.#log.debug(`Tagged ${count} existing element(s).`);
      this.#watcher.start();
      if (notify) this.#notify.show('Privacy Mode ON', 'on');
    }

    async #disable(notify) {
      this.#style.removeClass(CLASS_ACTIVE);
      this.#watcher.stop();
      this.#registry.untagAll();
      if (notify) this.#notify.show('Privacy Mode OFF', 'off');
    }

    #registerMessages() {
      this.#messages.on(MSG.GET_STATUS,      ()        => this.getStatus());
      this.#messages.on(MSG.UPDATE_SETTINGS, async (p) => {
        if (!p || typeof p !== 'object') return { error: 'Invalid payload.' };
        await this.receiveSettings(p);
        return { success: true };
      });
      this.#messages.on(MSG.TOGGLE, async () => {
        await this.toggle();
        return { success: true, enabled: this.#settings.enabled };
      });
    }
  }

  /* ================================================================
     §12  WAIT-FOR-WHATSAPP + BOOTSTRAP
     ================================================================ */

  /**
   * Polls until WhatsApp Web's React app is hydrated.
   * Avoids running on the loading spinner screen.
   *
   * @param {function():void} callback
   * @param {number} [maxTries=40]
   * @param {number} [intervalMs=350]
   */
  function waitForWhatsApp(callback, maxTries = 40, intervalMs = 350) {
    let tries = 0;
    function check() {
      tries++;
      const ready =
        document.querySelector('[data-testid="cell-frame-container"]') ||
        document.querySelector('[data-testid="landing-window"]')       ||
        document.querySelector('[data-id]')                            ||
        document.getElementById('app');

      if (ready || tries >= maxTries) callback();
      else setTimeout(check, intervalMs);
    }
    check();
  }

  /* ── Entry point ─────────────────────────────────────────── */
  (function run() {
    const boot = () => {
      waitForWhatsApp(() => {
        const guard = new PrivacyGuard();
        guard.initialize().catch(err =>
          console.error('[WPG] Init failed:', err?.message)
        );
      });
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
      boot();
    }
  })();

})(window, document);
