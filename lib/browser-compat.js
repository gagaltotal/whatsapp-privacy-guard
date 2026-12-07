/**
 * @fileoverview WPG Browser Compatibility Layer
 * @description  Unified Promise-based extension API that works across
 *               every WebExtensions-capable browser.
 *
 * Browser support matrix
 * ──────────────────────────────────────────────────────────────────
 *  Browser             Namespace       Notes
 * ──────────────────────────────────────────────────────────────────
 *  Chrome 109–147      chrome.*        callback-based
 *  Chrome 148+         browser.*       native Promise added mid-2026
 *  Edge 109+           chrome.*        Chromium-based
 *  Brave (all)         chrome.*        Chromium-based
 *  Opera 95+           chrome.*        Chromium-based
 *  Vivaldi (all)       chrome.*        Chromium-based
 *  Arc                 chrome.*        Chromium-based
 *  Samsung Internet    chrome.*        Chromium-based
 *  Yandex Browser      chrome.*        Chromium-based
 *  Kiwi (Android)      chrome.*        Chromium-based
 *  Firefox 109+        browser.*       also exposes chrome.* compat
 *  Waterfox            browser.*       Firefox fork
 *  LibreWolf           browser.*       Firefox fork
 *  Tor Browser         browser.*       Firefox fork
 *  Floorp              browser.*       Firefox fork
 *  Safari 15.4+        browser.*       requires Xcode for distrib.
 * ──────────────────────────────────────────────────────────────────
 *
 * Strategy (per MDN cross-browser guide, 2026 edition):
 *   1. Prefer browser.* — native Promises (Firefox, Safari, Chrome 148+)
 *   2. Fall back to chrome.* — wrap callbacks in Promises
 *   3. "settled" flag prevents double-resolution when both apply
 *
 * This file is loaded via manifest content_scripts injection before
 * content.js, and via <script> in popup.html before popup.js.
 * background.js uses importScripts() (MV3 service worker).
 *
 * Exposes a single global: WPGBrowserCompat (alias: WBC)
 *
 * @version 2.0.0
 * @license MIT
 */

/* global browser, chrome */
'use strict';

const WPGBrowserCompat = (() => {

  /* ============================================================
     §1  RESOLVE THE BEST AVAILABLE API ROOT
     ============================================================ */

  /**
   * Returns the first available extension API root object.
   * Priority: browser (Promise-native) → chrome (callback-based)
   *
   * @returns {Object} The browser or chrome namespace.
   * @throws  {Error}  If neither namespace is available.
   */
  function resolveRoot() {
    // browser.* — Firefox, Safari, Waterfox, Tor, LibreWolf, Floorp,
    //             Chrome 148+, and any future standards-compliant browser.
    if (
      typeof globalThis.browser !== 'undefined' &&
      typeof globalThis.browser.runtime !== 'undefined' &&
      typeof globalThis.browser.runtime.id === 'string'
    ) {
      return { api: globalThis.browser, isPromise: true };
    }

    // chrome.* — Chrome 109–147, Edge, Brave, Opera, Vivaldi, Arc,
    //            Samsung Internet, Yandex, Kiwi, and all Chromium forks.
    if (
      typeof globalThis.chrome !== 'undefined' &&
      typeof globalThis.chrome.runtime !== 'undefined' &&
      typeof globalThis.chrome.runtime.id !== 'undefined'
    ) {
      return { api: globalThis.chrome, isPromise: false };
    }

    throw new Error('[WPG] No WebExtensions API found (browser.* or chrome.*).');
  }

  const { api: R, isPromise: IS_NATIVE_PROMISE } = resolveRoot();

  /* ============================================================
     §2  PROMISE WRAPPER
     ============================================================ */

  /**
   * Wraps any extension API method in a unified Promise.
   *
   * Handles three API patterns:
   *   A) Promise-returning only  (browser.*, Chrome 148+, Firefox, Safari)
   *   B) Callback-only           (chrome.*, Chrome 109–147)
   *   C) Both simultaneously     (some intermediate Chrome versions)
   *
   * The `settled` flag ensures only the first resolution is used,
   * preventing errors if both A and B fire for the same call.
   *
   * @param {Function} method - Bound method to call.
   * @param {...*}     args   - Arguments (without a trailing callback).
   * @returns {Promise}
   */
  function wrap(method, ...args) {
    return new Promise((resolve, reject) => {
      let settled = false;

      const ok = (v) => { if (!settled) { settled = true; resolve(v); } };
      const ko = (e) => {
        if (!settled) {
          settled = true;
          reject(e instanceof Error ? e : new Error(String(e?.message ?? e)));
        }
      };

      try {
        // Always pass a callback (works for callback-based APIs).
        const ret = method(...args, (result) => {
          // Check lastError in callback context (Chrome / Firefox compat).
          const le = R.runtime?.lastError;
          if (le) ko(new Error(typeof le === 'object' ? (le.message ?? 'Extension error') : String(le)));
          else    ok(result);
        });

        // If the method ALSO returns a Promise (Firefox native, Safari, Chrome 148+),
        // race with the callback — whichever settles first wins.
        if (ret && typeof ret.then === 'function') {
          ret.then(ok, ko);
        }
      } catch (e) {
        ko(e);
      }
    });
  }

  /**
   * Convenience shorthand: wrap when we know the API is native-Promise only.
   * Falls back to wrap() so it's safe even when the API isn't.
   */
  function p(method, ...args) {
    if (IS_NATIVE_PROMISE) {
      return Promise.resolve().then(() => method(...args)).catch(err => { throw err; });
    }
    return wrap(method, ...args);
  }

  /* ============================================================
     §3  STORAGE
     ============================================================ */

  const ss = R.storage?.sync;

  const storage = {
    /**
     * Reads one or more keys from sync storage.
     * @param {string|string[]|Object} keys
     * @returns {Promise<Object>}
     */
    get: (keys) => wrap(ss.get.bind(ss), keys),

    /**
     * Writes items to sync storage.
     * @param {Object} items
     * @returns {Promise<void>}
     */
    set: (items) => wrap(ss.set.bind(ss), items),

    /**
     * Removes keys from sync storage.
     * @param {string|string[]} keys
     * @returns {Promise<void>}
     */
    remove: (keys) => wrap(ss.remove.bind(ss), keys),

    /** Raw onChanged event emitter (browser or chrome). */
    onChanged: R.storage?.onChanged,
  };

  /* ============================================================
     §4  RUNTIME
     ============================================================ */

  const runtime = {
    /** Extension ID string. */
    get id() { return R.runtime?.id; },

    /** Raw onMessage emitter. */
    onMessage: R.runtime?.onMessage,

    /** Raw onInstalled emitter. */
    onInstalled: R.runtime?.onInstalled,

    /** Raw onStartup emitter. */
    onStartup: R.runtime?.onStartup,

    /**
     * Returns the current lastError as an Error object, or null.
     * @returns {Error|null}
     */
    lastError() {
      const le = R.runtime?.lastError;
      if (!le) return null;
      return new Error(typeof le === 'object' ? (le.message ?? 'Extension error') : String(le));
    },
  };

  /* ============================================================
     §5  TABS
     ============================================================ */

  const tabs = {
    /**
     * Queries tabs matching the given criteria.
     * @param {Object} queryInfo
     * @returns {Promise<chrome.tabs.Tab[]>}
     */
    query: (queryInfo) => wrap(R.tabs.query.bind(R.tabs), queryInfo),

    /**
     * Sends a message to the content script in the specified tab.
     * Resolves with the response or null if no listener replied.
     *
     * @param {number} tabId
     * @param {Object} message
     * @returns {Promise<*|null>}
     */
    sendMessage: (tabId, message) => new Promise((resolve) => {
      let settled = false;
      const done = (v) => { if (!settled) { settled = true; resolve(v); } };

      try {
        const ret = R.tabs.sendMessage(tabId, message, (response) => {
          // Swallow "Receiving end does not exist" — tab may have no content script yet.
          void R.runtime?.lastError;
          done(response ?? null);
        });

        if (ret && typeof ret.then === 'function') {
          ret.then(v => done(v ?? null)).catch(() => done(null));
        }
      } catch (_) {
        done(null);
      }
    }),
  };

  /* ============================================================
     §6  ACTION (browser toolbar button)
     ============================================================ */

  /**
   * Wraps chrome.action / browser.action methods safely.
   * Falls back to chrome.browserAction (MV2 compatibility — just in case).
   */
  const actionAPI = R.action || R.browserAction;

  const action = {
    /**
     * Sets badge text for a specific tab.
     * @param {{ tabId: number, text: string }} options
     * @returns {Promise<void>}
     */
    setBadgeText: (options) => {
      if (!actionAPI?.setBadgeText) return Promise.resolve();
      return wrap(actionAPI.setBadgeText.bind(actionAPI), options);
    },

    /**
     * Sets badge background colour for a specific tab.
     * @param {{ tabId: number, color: string }} options
     * @returns {Promise<void>}
     */
    setBadgeBackgroundColor: (options) => {
      if (!actionAPI?.setBadgeBackgroundColor) return Promise.resolve();
      return wrap(actionAPI.setBadgeBackgroundColor.bind(actionAPI), options);
    },
  };

  /* ============================================================
     §7  ELEMENT MATCHING POLYFILL
         matches() is universal in MV3-era browsers, but adding
         webkitMatchesSelector as a fallback costs nothing.
     ============================================================ */

  if (typeof Element !== 'undefined' && Element.prototype && !Element.prototype.matches) {
    Element.prototype.matches =
      Element.prototype.msMatchesSelector   ||
      Element.prototype.webkitMatchesSelector;
  }

  /* ============================================================
     §8  PUBLIC INTERFACE
     ============================================================ */

  return Object.freeze({
    /** Raw API root (browser.* or chrome.*) for edge-case direct access. */
    root:    R,
    /** Whether the API is natively Promise-based (browser.* namespace). */
    isNativePromise: IS_NATIVE_PROMISE,

    runtime,
    storage,
    tabs,
    action,
  });

})();

/* Alias for brevity in callers. */
const WBC = WPGBrowserCompat; // eslint-disable-line no-unused-vars
