/* ============================================================
   Install DCIT Prep as an app
   - registers the service worker (sw.js), so the app opens and
     the built-in papers work offline once it has been visited
   - invites people to install it, the way their browser allows:
     Chrome, Edge, Samsung Internet (Android and computers): the
       browser's own install prompt, from our banner or button
     iPhone and iPad: Share, then Add to Home Screen, step by step
     other Android browsers: the menu steps, or the Android app
   - a banner at the top of the papers page and an Install app
     button in the top bar; Ada can open it too
   - never shown inside the installed app, the Android/iOS app, or
     during a paper; "Not now" hides the banner for two weeks
   - offered again after the app is uninstalled: the browser's own
     prompt (or, on Chrome for Android, getInstalledRelatedApps)
     outranks our note that it was installed
   ============================================================ */
(function () {
  'use strict';

  const KEY = 'kernel-exam/v2:install';
  const APK_URL = 'https://github.com/Maxorleans55/os-quiz/releases/download/android/dcit-prep.apk';
  const HOME = 'https://os-quiz-sage.vercel.app';   // the address in the manifest's related_applications
  const SNOOZE_DAYS = 14;

  const cap = window.Capacitor;
  const native = !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  const ua = navigator.userAgent || '';
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  const inAppBrowser = /FBAN|FBAV|Instagram|Line\/|Twitter|TikTok|Snapchat|; wv\)/i.test(ua);   // can't install from these
  const standalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;

  let deferred = null;     // the browser's own install prompt, when it offers one

  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  function save(patch) { try { localStorage.setItem(KEY, JSON.stringify(Object.assign(load(), patch))); } catch (e) { /* private mode */ } }
  function snoozed() { const u = load().until; return !!u && Date.now() < u; }
  const toast = (msg, kind) => { const a = window.KernelApp; if (a && a.toast) a.toast(msg, kind); };

  // how this browser installs, or null when it can't (or already has)
  function mode() {
    if (native || standalone()) return null;
    if (deferred) return 'prompt';            // the browser itself says it isn't installed
    if (load().installed || inAppBrowser) return null;
    if (ios) return 'ios';
    if (android) return 'android';
    return null;
  }

  /* ---------------- offline: the service worker ---------------- */

  const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if ('serviceWorker' in navigator && secure && !native) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => { /* not allowed here */ }); });
    // the installed app opens from its saved copy; when a newer version has been saved, say so
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (!e.data || e.data.type !== 'kernel-exam:updated') return;
      const launch = window.KernelLaunch;
      (launch ? launch.done : Promise.resolve()).then(() => {
        setTimeout(() => toast('DCIT Prep has been updated. Close and reopen it to get the new version.', 'update'), 600);
      });
    });
  }

  /* ---------------- pieces of the page ---------------- */

  const icon = (name) => '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  const btnTop = document.getElementById('btn-install');

  let banner = null;
  function buildBanner() {
    banner = document.createElement('aside');
    banner.className = 'install-banner';
    banner.setAttribute('aria-labelledby', 'install-banner-title');
    banner.innerHTML =
      '<img src="img/icons/icon-192.png" alt="" width="48" height="48">' +
      '<div class="ib-text">' +
        '<strong id="install-banner-title">Install DCIT Prep</strong>' +
        '<p>Open it from your home screen, and practise the built-in papers even offline.</p>' +
      '</div>' +
      '<div class="ib-actions">' +
        '<button type="button" class="btn quiet sm" data-i="later">Not now</button>' +
        '<button type="button" class="btn sm" data-i="install">' + icon('download') + 'Install</button>' +
      '</div>';
    banner.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      if (b.getAttribute('data-i') === 'install') open();
      else { save({ until: Date.now() + SNOOZE_DAYS * 864e5 }); refresh(); }
    });
    const home = document.getElementById('screen-home');
    if (home) home.insertBefore(banner, home.firstChild);
  }

  let sheet = null;
  function buildSheet() {
    sheet = document.createElement('dialog');
    sheet.className = 'ask install-sheet';
    sheet.setAttribute('aria-labelledby', 'install-sheet-title');
    document.body.appendChild(sheet);
    sheet.addEventListener('click', (e) => {
      if (e.target === sheet || e.target.closest('[data-i="close"]')) sheet.close();
    });
  }

  function sheetHTML(m) {
    const head =
      '<header class="is-head"><img src="img/icons/apple-touch-icon.png" alt="" width="52" height="52">' +
      '<div><h2 id="install-sheet-title">Install DCIT Prep</h2><p>It takes a few seconds and works offline afterwards.</p></div></header>';
    let steps;
    if (m === 'ios') {
      steps =
        '<li><span class="is-glyph">' + icon('share') + '</span><span>Tap the <strong>Share</strong> button: at the bottom of Safari on iPhone, at the top on iPad.</span></li>' +
        '<li><span class="is-glyph">' + icon('square-plus') + '</span><span>Scroll down the list and choose <strong>Add to Home Screen</strong>.</span></li>' +
        '<li><span class="is-glyph">' + icon('check') + '</span><span>Tap <strong>Add</strong>. DCIT Prep now opens from your home screen like an app.</span></li>';
    } else {
      steps =
        '<li><span class="is-glyph">' + icon('ellipsis-vertical') + '</span><span>Open your browser\'s <strong>menu</strong>, usually the three dots at the top right.</span></li>' +
        '<li><span class="is-glyph">' + icon('smartphone') + '</span><span>Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</span></li>' +
        '<li><span class="is-glyph">' + icon('check') + '</span><span>Confirm. DCIT Prep now opens from your home screen like an app.</span></li>';
    }
    const apk = m === 'android'
      ? '<p class="is-apk">Prefer a regular Android app? <a href="' + APK_URL + '" rel="noopener">Download the APK</a> and open it (your phone may ask you to allow installs from your browser first).</p>'
      : '';
    return head + '<ol class="is-steps">' + steps + '</ol>' + apk +
      '<div class="ask-actions"><button type="button" class="btn" data-i="close">Got it</button></div>';
  }

  /* ---------------- installing ---------------- */

  function open() {
    const m = mode();
    if (m === 'prompt') {
      const e = deferred;
      deferred = null;
      e.prompt();
      e.userChoice.then((choice) => {
        if (choice && choice.outcome === 'accepted') save({ installed: true });
        refresh();
      }).catch(refresh);
      return true;
    }
    if (m === 'ios' || m === 'android') {
      if (!sheet) buildSheet();
      sheet.innerHTML = sheetHTML(m);
      if (typeof sheet.showModal === 'function') sheet.showModal(); else sheet.setAttribute('open', '');
      return true;
    }
    toast(standalone() || native ? 'DCIT Prep is already installed here.' : 'This browser can\'t install apps. Try Chrome, Edge or Safari.',
      standalone() || native ? 'ok' : 'warn');
    return false;
  }

  function refresh() {
    const m = mode();
    if (btnTop) btnTop.hidden = !m;
    if (m && !snoozed()) {
      if (!banner) buildBanner();
      banner.hidden = false;
    } else if (banner) banner.hidden = true;
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();            // we show our own banner and button instead of the browser's mini bar
    deferred = e;
    if (load().installed) save({ installed: false });   // it was uninstalled since
    refresh();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    save({ installed: true });
    refresh();
    toast('DCIT Prep is installed. Open it from your home screen or app list.', 'ok');
  });
  if (btnTop) btnTop.addEventListener('click', open);

  // other browsers know straight away; Chromium tells us with beforeinstallprompt
  refresh();

  // Chrome for Android can also say whether the app is still on the phone, so someone who
  // uninstalled it sees the offer again even before the browser's prompt is ready
  if (load().installed && !native && !standalone() && location.origin === HOME && navigator.getInstalledRelatedApps) {
    navigator.getInstalledRelatedApps().then((apps) => {
      if (!(apps || []).some((a) => a.platform === 'webapp')) { save({ installed: false }); refresh(); }
    }).catch(() => { /* not supported here */ });
  }

  window.KernelInstall = { available: () => !!mode(), mode, open, apk: APK_URL };
})();
