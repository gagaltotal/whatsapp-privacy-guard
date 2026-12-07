/**
 * @fileoverview WhatsApp Privacy Guard — Background Service Worker
 * @description  Handles installation lifecycle, badge management, and
 *               settings migration.  Runs as an MV3 service worker in
 *               all supported browsers.
 *
 * Compatible with:
 *   Chrome 109+, Edge 109+, Brave, Opera, Vivaldi, Arc,
 *   Samsung Internet, Yandex, Kiwi,
 *   Firefox 109+, Waterfox, LibreWolf, Tor Browser, Floorp,
 *   Safari 15.4+ (via Xcode Safari Web Extension Converter)
 *
 * Browser API: unified via WPGBrowserCompat (lib/browser-compat.js).
 * Service workers cannot use importScripts in all MV3 browsers, so this
 * file inlines its own minimal WBC-equivalent (see §0 below).
 *
 * @version 2.0.0
 * @license MIT
 */

'use strict';

/* ================================================================
   §0  INLINE BROWSER COMPAT (service-worker edition)
       Service workers in MV3 cannot reliably importScripts() across
       all browsers (Firefox MV3 restricts it; Safari has quirks).
       We inline a minimal version here rather than adding complexity.
   ================================================================ */

const _BGApi = (() => {
  // browser.* (Firefox, Safari, Chrome 148+) → native Promises
  // chrome.*  (Chrome 109–147, Edge, Brave, Opera, Vivaldi, …) → callbacks
  const R = (
    typeof globalThis.browser !== 'undefined' && globalThis.browser?.runtime?.id
      ? globalThis.browser
      : typeof globalThis.chrome !== 'undefined' && globalThis.chrome?.runtime?.id
        ? globalThis.chrome
        : null
  );

  if (!R) throw new Error('[WPG BG] No extension API found.');

  function wrap(fn, ...args) {
    return new Promise((resolve, reject) => {
      let done = false;
      const ok = v => { if (!done) { done = true; resolve(v); } };
      const ko = e => { if (!done) { done = true; reject(e instanceof Error ? e : new Error(String(e?.message ?? e))); } };

      try {
        const ret = fn(...args, result => {
          const le = R.runtime?.lastError;
          le ? ko(new Error(typeof le === 'object' ? (le.message ?? 'Error') : String(le))) : ok(result);
        });
        if (ret && typeof ret.then === 'function') ret.then(ok, ko);
      } catch (e) { ko(e); }
    });
  }

  const ss = R.storage?.sync;
  const ac = R.action || R.browserAction;

  return {
    storage: {
      get:    (k) => wrap(ss.get.bind(ss), k),
      set:    (v) => wrap(ss.set.bind(ss), v),
    },
    storageOnChanged: R.storage?.onChanged,
    runtime:   R.runtime,
    tabsQuery: (q) => wrap(R.tabs.query.bind(R.tabs), q),
    action: {
      setBadgeText:  (o) => ac?.setBadgeText  ? wrap(ac.setBadgeText.bind(ac),  o) : Promise.resolve(),
      setBadgeColor: (o) => ac?.setBadgeBackgroundColor ? wrap(ac.setBadgeBackgroundColor.bind(ac), o) : Promise.resolve(),
    },
  };
})();

/* ================================================================
   §1  CONSTANTS
   ================================================================ */

const STORAGE_KEY     = 'wpg_settings';
const BADGE_OFF_TEXT  = 'OFF';
const BADGE_OFF_COLOR = '#ef4444';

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

/* ================================================================
   §2  UTILITIES
   ================================================================ */

/**
 * Deep-merges `source` into a copy of `target`.
 * Prototype-pollution safe (own-property check; __proto__ blocked).
 *
 * @param {Object} target
 * @param {Object} source
 * @returns {Object}
 */
function deepMerge(target, source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return target;

  const result = Object.assign({}, target);

  for (const key of Object.keys(source)) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;

    const sv = source[key];
    const tv = target[key];

    result[key] =
      sv !== null && typeof sv === 'object' && !Array.isArray(sv) &&
      tv !== null && typeof tv === 'object' && !Array.isArray(tv)
        ? deepMerge(tv, sv)
        : sv;
  }

  return result;
}

/* ================================================================
   §3  BADGE HELPERS
   ================================================================ */

/**
 * Sets the action badge text and colour for a single tab.
 *
 * @param {number}  tabId
 * @param {boolean} enabled
 */
async function setBadge(tabId, enabled) {
  try {
    await _BGApi.action.setBadgeText({ tabId, text: enabled ? '' : BADGE_OFF_TEXT });
    if (!enabled) {
      await _BGApi.action.setBadgeColor({ tabId, color: BADGE_OFF_COLOR });
    }
  } catch (_) {
    /* Tab may have been closed between query and badge set. */
  }
}

/**
 * Refreshes badges on every open WhatsApp Web tab.
 *
 * @param {boolean|null} [override=null]
 *   If provided, skip the storage read and use this value directly.
 */
async function refreshAllBadges(override = null) {
  try {
    let enabled = override;

    if (enabled === null) {
      const res = await _BGApi.storage.get(STORAGE_KEY);
      enabled   = res?.[STORAGE_KEY]?.enabled ?? true;
    }

    const waTabs = await _BGApi.tabsQuery({ url: 'https://web.whatsapp.com/*' });
    await Promise.all(waTabs.map(tab => setBadge(tab.id, Boolean(enabled))));
  } catch (err) {
    console.error('[WPG BG] Badge refresh error:', err?.message);
  }
}

/* ================================================================
   §4  LIFECYCLE EVENTS
   ================================================================ */

/* ── onInstalled ─────────────────────────────────────────────── */

_BGApi.runtime.onInstalled.addListener(async (details) => {

  if (details.reason === 'install') {
    /* Fresh install → write default settings. */
    try {
      await _BGApi.storage.set({ [STORAGE_KEY]: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) });
      console.info('[WPG BG] Fresh install — defaults written.');
    } catch (err) {
      console.error('[WPG BG] Failed to write defaults:', err?.message);
    }

  } else if (details.reason === 'update') {
    /* Extension update → merge to add any new keys without losing user prefs. */
    try {
      const res      = await _BGApi.storage.get(STORAGE_KEY);
      const existing = res?.[STORAGE_KEY];

      if (existing && typeof existing === 'object') {
        const merged = deepMerge(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), existing);
        await _BGApi.storage.set({ [STORAGE_KEY]: merged });
        console.info('[WPG BG] Settings migrated for update v' + details.previousVersion + '→' + _BGApi.runtime.getManifest?.()?.version ?? '');
      }
    } catch (err) {
      console.error('[WPG BG] Settings migration failed:', err?.message);
    }
  }

  refreshAllBadges();
});

/* ── onStartup ───────────────────────────────────────────────── */

_BGApi.runtime.onStartup.addListener(() => {
  refreshAllBadges();
});

/* ── storage onChanged ───────────────────────────────────────── */

_BGApi.storageOnChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  if (!Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY)) return;

  const newVal = changes[STORAGE_KEY]?.newValue;
  if (newVal && typeof newVal === 'object') {
    refreshAllBadges(Boolean(newVal.enabled));
  }
});

/* ── tabs.onUpdated ──────────────────────────────────────────── */

// Use _BGApi.runtime.root for direct tab access
const _rootAPI = _BGApi.runtime.id ? (globalThis.browser || globalThis.chrome) : null;

if (_rootAPI?.tabs?.onUpdated) {
  _rootAPI.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
    if (changeInfo.status !== 'complete') return;
    if (!tab.url?.startsWith('https://web.whatsapp.com')) return;

    try {
      const res     = await _BGApi.storage.get(STORAGE_KEY);
      const enabled = res?.[STORAGE_KEY]?.enabled ?? true;
      setBadge(tabId, Boolean(enabled));
    } catch (_) { /* Ignore transient storage errors. */ }
  });
}
