/* Kernel Exam: the launch screen.

   When Kernel Exam opens as an installed app (from the home screen, as a desktop app, or as the
   Android and iOS builds), a short launch screen covers the page while it gets ready: the logo's
   three bars are drawn like processes on a CPU scheduler's Gantt chart, with the app's name
   underneath. When the page is ready, the run in progress finishes on the full logo and the
   screen lifts; the home page's own chart of papers then draws itself as it goes.

   In a normal browser tab nothing is shown. Add ?launch to the address to see it there.

   This file is loaded in <head>, before the stylesheet, so the page is marked as launching before
   anything is drawn. The markup is the first thing in <body> (#launch); the look and the motion
   are in styles.css (LAUNCH SCREEN). Other scripts can wait for it through window.KernelLaunch:
     active    true when the launch screen is showing
     lifting   resolves as it starts to fade (time for the page's own entrance)
     done      resolves once it is gone */
(function () {
  'use strict';

  var html = document.documentElement;
  var started = Date.now();

  function media(q) { try { return window.matchMedia(q).matches; } catch (e) { return false; } }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  var cap = window.Capacitor;
  var native = !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  var installed = navigator.standalone === true || media('(display-mode: standalone)') ||
    media('(display-mode: fullscreen)') || media('(display-mode: minimal-ui)') ||
    /[?&]source=app(?:&|$)/.test(location.search);          // the manifest's start_url
  var asked = /[?&]launch(?:[=&]|$)/.test(location.search);
  var active = native || installed || asked;

  var lift, end;
  window.KernelLaunch = {
    active: active,
    lifting: new Promise(function (r) { lift = r; }),
    done: new Promise(function (r) { end = r; })
  };
  if (!active) { lift(); end(); return; }

  html.classList.add('is-launching');

  var gone = false;
  function remove(screen) {
    if (gone) return;
    gone = true;
    lift();
    html.classList.remove('is-launching');
    if (screen && screen.parentNode) screen.parentNode.removeChild(screen);
    end();
  }

  function leave(screen) {
    if (gone || screen.classList.contains('is-leaving')) return;
    lift();
    screen.classList.add('is-leaving');
    screen.addEventListener('transitionend', function (e) {
      if (e.target === screen && e.propertyName === 'opacity') remove(screen);
    });
    setTimeout(function () { remove(screen); }, 900);
  }

  // The page is ready once its first screen is built (always waited for), with its type and
  // pictures in place (waited for briefly: a slow picture shouldn't hold the app back).
  var built = new Promise(function (r) {
    if (document.readyState !== 'loading') r();
    else document.addEventListener('DOMContentLoaded', function () { r(); });
  });
  var loaded = new Promise(function (r) {
    if (document.readyState === 'complete') r();
    else window.addEventListener('load', function () { r(); });
  });
  var ready = built.then(function () {
    var fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    return Promise.race([Promise.all([loaded, fonts]), wait(1500)]);
  });

  // Let the run in progress end on the full logo rather than cutting it off mid-stroke.
  function finishRun(screen) {
    var runs = screen.getAnimations ? screen.getAnimations({ subtree: true }).filter(function (a) {
      return /^lx-/.test(a.animationName || '');
    }) : [];
    if (!runs.length) return wait(Math.max(0, 600 - (Date.now() - started)));   // a still screen (reduced motion): no flash
    return Promise.race([
      Promise.all(runs.map(function (a) {
        try {
          var at = a.effect.getComputedTiming().currentIteration;
          a.effect.updateTiming({ iterations: (at == null ? 0 : at) + 1 });
          return a.finished.then(null, function () {});
        } catch (e) { return null; }
      })),
      wait(1800)
    ]);
  }

  ready.then(function () {
    var screen = document.getElementById('launch');
    if (!screen) { remove(null); return null; }
    return finishRun(screen).then(function () { return wait(120); }).then(function () { leave(screen); });
  }).then(null, function () { remove(document.getElementById('launch')); });

  // never left standing: whatever happens, the app shows after 10 s (styles.css has a last resort too)
  setTimeout(function () {
    var screen = document.getElementById('launch');
    if (screen) leave(screen); else remove(null);
  }, 10000);
})();
