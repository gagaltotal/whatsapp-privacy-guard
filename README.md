# WhatsApp Privacy Guard

> Ekstensi peramban yang menyamarkan konten sensitif WhatsApp Web saat
> digunakan di tempat umum. Didukung di **semua** peramban berbasis
> WebExtensions — Chrome, Firefox, Safari, Edge, Brave, Opera, Vivaldi,
> Samsung Internet, Tor Browser, Arc, Yandex, Kiwi, dan banyak lagi.

---

## Daftar Isi
1. [Fitur](#-fitur)
2. [Kompatibilitas Browser](#-kompatibilitas-browser)
3. [Instalasi — Semua Browser](#-instalasi--semua-browser)
4. [Cara Penggunaan](#-cara-penggunaan)
5. [Arsitektur & OOP](#-arsitektur--oop)
6. [Keamanan](#-keamanan)
7. [Izin yang Diperlukan](#-izin-yang-diperlukan)
8. [Pemecahan Masalah](#-pemecahan-masalah)
9. [Lisensi](#-lisensi)

---

## Fitur

| Fitur | Keterangan |
|-------|-----------|
| **Penyamaran Konten** | Memburamkan pesan, pratinjau, media, foto profil, dan nama dengan CSS `filter: blur()` yang diakselerasi GPU |
| **Tampil Saat Hover** | Konten terlihat kembali saat kursor diarahkan ke elemen yang disamarkan |
| **Panel Pengaturan** | Popup rapi — pilih elemen mana yang ingin disamarkan |
| **Pintasan Keyboard** | Tekan **Alt+X** di halaman WhatsApp Web untuk toggle cepat |
| **Instant Reveal** | Opsi menghilangkan jeda saat hover |
| **Hover-All** | Tampilkan semua saat kursor berada di area aplikasi |
| **Konten Dinamis** | MutationObserver menangkap elemen baru yang dimuat WA SPA |
| **Pengaturan Tersimpan** | Disimpan di `browser.storage.sync` — tersinkron lintas perangkat |
| **Semua Browser** | Satu kodebase untuk semua browser berbasis WebExtensions |

---

## Kompatibilitas Browser

### Chromium Family
| Browser | Min. Versi | Namespace | Status |
|---------|:----------:|:---------:|:------:|
| Google Chrome | 109 | `chrome.*` | ✅ |
| Microsoft Edge | 109 | `chrome.*` | ✅ |
| Brave | 1.49 | `chrome.*` | ✅ |
| Opera | 95 | `chrome.*` | ✅ |
| Vivaldi | 6.0 | `chrome.*` | ✅ |
| Arc | (all) | `chrome.*` | ✅ |
| Samsung Internet | 20 | `chrome.*` | ✅ |
| Yandex Browser | 23 | `chrome.*` | ✅ |
| Kiwi (Android) | (all) | `chrome.*` | ✅ |
| Chromium | 109 | `chrome.*` | ✅ |

### Firefox Family
| Browser | Min. Versi | Namespace | Status |
|---------|:----------:|:---------:|:------:|
| Firefox | 109 | `browser.*` | ✅ |
| Firefox Android | 120 | `browser.*` | ✅ |
| Waterfox | (current) | `browser.*` | ✅ |
| LibreWolf | (current) | `browser.*` | ✅ |
| Tor Browser | (current) | `browser.*` | ✅ |
| Floorp | (current) | `browser.*` | ✅ |

### Safari
| Browser | Min. Versi | Namespace | Status |
|---------|:----------:|:---------:|:------:|
| Safari macOS | 15.4 | `browser.*` | ✅ (via Xcode) |

> **Catatan Chrome 148+:** Per MDN (Juni 2026), Chrome 148+ menambahkan
> dukungan native untuk namespace `browser.*`. Ekstensi ini sudah siap
> untuk transisi tersebut karena BrowserCompat mendahulukan `browser.*`.

---

## Instalasi — Semua Browser

### Langkah 0 — Buat Ikon (satu kali)
1. Buka `generate-icons.html` di browser apa pun
2. Klik **"Download All Icons"**
3. Simpan 4 file PNG ke folder `icons/`

---

### Chrome / Edge / Brave / Opera / Vivaldi / Arc / Yandex

```
1. Buka halaman ekstensi browser Anda:
   Chrome:  chrome://extensions
   Edge:    edge://extensions
   Brave:   brave://extensions
   Opera:   opera://extensions
   Vivaldi: vivaldi://extensions
   Arc:     arc://extensions (atau dari menu Arc)

2. Aktifkan Developer Mode / Developer Tools

3. Klik "Load unpacked" atau "Load extension from folder"

4. Pilih folder whatsapp-privacy-guard/

5. Buka https://web.whatsapp.com
```

---

### Samsung Internet (Android)

```
1. Aktifkan "Allow installing apps from unknown sources"

2. Di Samsung Internet, buka menu → Extensions

3. Aktifkan "Allow extension installation"

4. Unduh file ZIP → ekstrak → load sebagai extension

CATATAN: Samsung Internet mendukung subset Chrome Extension API.
Fungsi utama (blur, hover reveal, keyboard shortcut) tetap bekerja.
```

---

### Kiwi Browser (Android)

```
1. Buka Kiwi Browser

2. Ketik kiwi://extensions di address bar

3. Aktifkan Developer mode

4. Klik "+ (from .zip/.crx/.user.js)"

5. Pilih file ZIP ekstensi
```

---

### Firefox / Waterfox / LibreWolf / Floorp

```
1. Buka halaman debugging browser Anda:
   Firefox:   about:debugging
   Waterfox:  about:debugging
   LibreWolf: about:debugging
   Floorp:    about:debugging

2. Klik "This Firefox" (atau nama browser Anda)

3. Klik "Load Temporary Add-on…"

4. Pilih file manifest.json di dalam folder ekstensi

CATATAN: Ini adalah instalasi sementara — ekstensi hilang setelah
browser di-restart. Untuk instalasi permanen tanpa mengirimkan ke
addons.mozilla.org, gunakan Firefox Developer Edition / Nightly dan
set xpinstall.signatures.required = false di about:config.
```

---

### Tor Browser

```
1. Tor Browser berbasis Firefox ESR — prosedur sama dengan Firefox

2. Buka about:debugging → This Nightly → Load Temporary Add-on

3. Pilih manifest.json

CATATAN: Tor Browser memiliki keamanan lebih ketat. Pastikan tidak
mengaktifkan JavaScript whitelisting yang dapat melemahkan privasi.
```

---

### Safari macOS 15.4+

```
1. Pastikan Xcode terinstal (versi 14+):
   https://developer.apple.com/xcode/

2. Buka Terminal dan jalankan:
   xcrun safari-web-extension-converter ./whatsapp-privacy-guard \
     --project-location ~/Desktop/WPG-Safari \
     --app-name "WhatsApp Privacy Guard"

3. Xcode akan membuka project otomatis. Klik Run (▶).

4. Di Safari:
   Safari → Settings → Extensions → Aktifkan "WhatsApp Privacy Guard"
   Safari → Settings → Extensions → Izinkan akses ke web.whatsapp.com

5. Buka https://web.whatsapp.com

CATATAN: Untuk distribusi publik, perlu Apple Developer Account ($99/tahun)
dan sign menggunakan Xcode. Untuk penggunaan pribadi, build lokal cukup.
```

---

## Cara Penggunaan

| Aksi | Cara |
|------|------|
| Toggle On/Off | Klik ikon ekstensi → gunakan sakelar utama di popup |
| Toggle cepat | Tekan **Alt+X** di WhatsApp Web |
| Pilih elemen | Popup → Section "Elements to Blur" |
| Instant Reveal | Aktifkan "Instant Reveal" agar tidak ada jeda saat hover |
| Tampil semua | Aktifkan "Reveal All on Hover" |
| Atur intensitas | Geser slider "Blur Intensity" (2–20 px) |
| Reset | Klik "Reset defaults" di footer popup |

---

## Arsitektur

```
whatsapp-privacy-guard/
├── manifest.json             MV3, CSP ketat, semua browser
├── background.js             Service Worker + inline compat layer
├── lib/
│   └── browser-compat.js     WBC — unified API (browser.* / chrome.*)
├── content/
│   ├── content.js            10 kelas OOP — menggunakan WBC
│   └── styles.css            Efek blur dengan vendor prefix lengkap
├── popup/
│   ├── popup.html            Loads lib/browser-compat.js + popup.js
│   ├── popup.js              5 kelas OOP — menggunakan WBC
│   └── popup.css             Semua vendor prefix
├── icons/                    PNG 16/32/48/128 (dari generate-icons.html)
├── generate-icons.html       Canvas 2D + polyfill untuk semua browser
└── README.md                 Dokumentasi ini
```

### WPGBrowserCompat (lib/browser-compat.js)

```
WBC.root              Raw API (browser.* atau chrome.*)
WBC.isNativePromise   true jika browser.* tersedia
WBC.runtime           .id, .onMessage, .onInstalled, .lastError()
WBC.storage           .sync.get(), .sync.set(), .onChanged
WBC.tabs              .query(), .sendMessage() — dual-resolution safe
WBC.action            .setBadgeText(), .setBadgeBackgroundColor()
```

**"Dual-resolution safe"** berarti wrapper menggunakan flag `settled`
untuk mencegah double-resolve ketika API secara bersamaan memanggil
callback DAN mengembalikan Promise (terjadi di beberapa versi Chrome).

### 10 Kelas di content.js

| Kelas | Tanggung Jawab |
|-------|----------------|
| `Logger` | Logging bertingkat, debug mode |
| `SchemaValidator` | Validasi data storage, anti prototype-pollution |
| `StorageManager` | Wrapper WBC.storage + onChanged cross-browser |
| `StyleEngine` | CSS vars & class management pada `<html>` |
| `ElementRegistry` | Tag elemen dengan WeakSet (anti memory-leak) |
| `MutationWatcher` | MutationObserver + debounce untuk konten dinamis WA |
| `KeyboardHandler` | Alt+X capture-phase shortcut |
| `NotificationUI` | Toast di Shadow DOM tertutup (closed) |
| `MessageHandler` | WBC.runtime.onMessage + validasi pengirim |
| `PrivacyGuard` | Orkestrator utama |

---

## Keamanan

| Risiko | Mitigasi |
|--------|----------|
| XSS | Tidak ada `innerHTML` dengan data mutable; hanya `textContent` |
| Code Injection | Tidak ada `eval()`, `Function()`, atau remote script |
| Prototype Pollution | Own-prop check; `__proto__`/`constructor` diblokir eksplisit |
| CSS Injection | Nilai custom property disanitasi (`/[<>"'\`;\\{}()[\]]/g`) |
| Message Spoofing | `sender.id === WBC.runtime.id` pada setiap pesan masuk |
| Storage Tampering | Semua data dari storage divalidasi via `SchemaValidator` |
| Memory Leak | `WeakSet` untuk referensi elemen DOM |
| Shadow DOM | Notifikasi UI dalam shadow root `mode: 'closed'` |
| Path Injection | Jalur `data-setting` divalidasi terhadap `ALLOWED_PATHS` whitelist |
| Double Injection | Guard via atribut read-only di `document.documentElement` |
| Double Resolution | Flag `settled` di semua Promise wrappers WBC |
| Remote Code | CSP: `connect-src 'none'`, `script-src 'self'` |

---

## Izin yang Diperlukan

| Izin | Alasan |
|------|--------|
| `storage` | Menyimpan pengaturan di `browser.storage.sync` / `chrome.storage.sync` |
| `activeTab` | Berkomunikasi dengan tab WhatsApp Web yang aktif dari popup |
| `host_permissions: web.whatsapp.com` | Mengizinkan injeksi content script |

Ekstensi ini **tidak** meminta: `tabs`, `history`, `cookies`,
`webRequest`, `downloads`, `clipboardRead`, `clipboardWrite`,
atau akses ke situs lain.

---

## Pemecahan Masalah

### Blur tidak muncul setelah update WhatsApp Web
WhatsApp memperbarui DOM-nya secara berkala. Periksa selector di
`ELEMENT_SELECTORS` dalam `content/content.js` dan sesuaikan dengan
`data-testid` atau class terbaru melalui DevTools.

### Ekstensi hilang setelah Firefox di-restart
Normal untuk instalasi sementara (`about:debugging`). Gunakan Firefox
Developer Edition dengan `xpinstall.signatures.required = false` untuk
instalasi permanen lokal.

### Samsung Internet — beberapa fitur tidak berfungsi
Samsung Internet mendukung subset Chrome Extension API. Fungsi utama
(blur, hover, keyboard shortcut) tetap bekerja. Badge dan beberapa API
background mungkin terbatas.

### Safari — izin ditolak
Di Safari, ekstensi perlu diberi izin eksplisit per-situs. Buka
Safari → Settings → Extensions → WhatsApp Privacy Guard → izinkan
akses ke `web.whatsapp.com`.

### Alt+X tidak merespons
Browser atau ekstensi lain mungkin sudah menggunakan Alt+X. Ubah
shortcut di `KeyboardHandler.SHORTCUT` dalam `content/content.js`.

---

## Lisensi

MIT License — bebas digunakan, dimodifikasi, dan didistribusikan.

---

> **Disclaimer:** Ekstensi ini bukan produk resmi WhatsApp/Meta.
> Selector DOM dapat berubah seiring pembaruan WhatsApp Web.
> Periksa kembali kompatibilitas setelah pembaruan besar WAWeb.
