/* ============================================================
   DCIT Prep — quiz engine
   - One app, several DCIT courses (courses.js). Each course has its own
     papers, exam format and history; the home page shows the chosen one.
   - Every attempt draws a fresh set from the bank, least-seen first,
     with multiple-choice options shuffled.
   - Finished attempts are kept as history and can be reopened.
   ============================================================ */
(function () {
  'use strict';

  var COURSES = (window.DCIT_COURSES || []).filter(function (c) { return c.sets && c.sets.length; });
  var STORE = 'kernel-exam/v2';        // named before the app was DCIT Prep; kept so saved work stays
  var LETTERS = 'ABCDEFGH';
  var HISTORY_MAX = 40;

  // The course on screen (useCourse). Its papers, format and scope.
  var COURSE = null;
  var SETS = [];
  var FORMAT = null;                   // { minutes, sections: [{ type, n, label, what, short }] }

  // DCIT 301: the exam scope TA Alex gave in class; the built-in papers cover exactly these chapters.
  // Students can change their own scope (prefs.scope), with a caution that this is the class's.
  var CLASS_SCOPE = [];
  // Operating System Concepts, 9th edition, for choosing a scope before a PDF is loaded
  var BOOK = ['Introduction', 'Operating-System Structures', 'Processes', 'Threads', 'Process Synchronization',
    'CPU Scheduling', 'Deadlocks', 'Main Memory', 'Virtual Memory', 'Mass-Storage Structure',
    'File-System Interface', 'File-System Implementation', 'I/O Systems', 'Protection', 'Security',
    'Virtual Machines', 'Distributed Systems', 'The Linux System', 'Windows 7', 'Influential Operating Systems'];

  var $ = function (id) { return document.getElementById(id); };
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var S = null;            // active session (quiz or reopened attempt)
  var GEN = [];            // papers Gemini wrote (DCIT 301 from the PDF, DCIT 323 from the weeks), shaped like built-in sets
  var GENSTATE = { book: null, key: null, file: false, reading: false, busy: false };
  var genAbort = null;     // AbortController of the generation in progress
  var genScope = null;     // what is being generated, for "Try again"
  var tick = null;         // clock interval
  var saveTimer = null;    // debounce for localStorage
  var reviewFilter = 'all';

  /* ------------------------------------------------------------
     Small helpers
     ------------------------------------------------------------ */

  function firstChapter(set) {
    var m = /(\d+)/.exec(set.eyebrow || '');
    return m ? +m[1] : 99;
  }

  function chapterRange(set) {
    var nums = (set.eyebrow || '').match(/\d+/g) || [];
    var a = +nums[0], b = nums.length > 1 ? +nums[nums.length - 1] : a;
    return [a, b];
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function norm(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .replace(/[‘’ʼ]/g, '')
      .replace(/[\/\\\-–—_]/g, ' ')
      .replace(/[^a-z0-9À-ɏ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^the /, '');
  }

  function squeeze(s) { return norm(s).replace(/\s+/g, ''); }

  function answerMatches(accepted, given) {
    var g = norm(given);
    if (!g) return false;
    var gs = squeeze(given);
    for (var i = 0; i < accepted.length; i++) {
      if (norm(accepted[i]) === g || squeeze(accepted[i]) === gs) return true;
    }
    return false;
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function mmss(total) {
    var s = Math.max(0, Math.floor(total));
    return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
  }

  function iconEl(name) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-' + name);
    svg.appendChild(use);
    return svg;
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function range(n) { var a = []; for (var i = 0; i < n; i++) a.push(i); return a; }

  function setQuestionText(node, text) {
    node.innerHTML = esc(text)
      .replace(/_{3,}/g, '<span class="blank" aria-hidden="true"></span><span class="sr-only">blank</span>');
  }

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function fmtDate(ts) {
    try {
      return new Date(ts).toLocaleString(undefined, {
        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
      });
    } catch (e) { return ''; }
  }

  /* ------------------------------------------------------------
     Storage
     ------------------------------------------------------------ */

  function readJSON(key, fallback) {
    try {
      var v = JSON.parse(localStorage.getItem(STORE + ':' + key) || 'null');
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }

  function writeJSON(key, value) {
    try { localStorage.setItem(STORE + ':' + key, JSON.stringify(value)); } catch (e) { /* unavailable */ }
  }

  function removeKey(key) {
    try { localStorage.removeItem(STORE + ':' + key); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------
     Question model
     A question in a session is a descriptor { s: 'fill:3' },
     { s: 'multi:2', o: [2,0,3,1] } (option order) or
     { s: 'single:w2-07', o: [1,3,0,2] }. Descriptors are what gets
     saved, so an attempt can be rebuilt exactly. Single-answer
     questions are found by id, so papers can share them and new
     questions can be added without upsetting saved attempts.
     ------------------------------------------------------------ */

  function fmtOf(set) { return (set && set.format) || FORMAT; }

  function sectionOf(type, set) {
    var secs = fmtOf(set).sections;
    for (var i = 0; i < secs.length; i++) if (secs[i].type === type) return secs[i];
    return null;
  }

  function fullCount(set) {
    return fmtOf(set).sections.reduce(function (a, s) { return a + s.n; }, 0);
  }

  function modeLabel(mode) {
    var sec = mode && mode !== 'full' ? sectionOf(mode) : null;
    if (sec) return sec.label.charAt(0).toLowerCase() + sec.label.slice(1) + ' only';   // "section A only"
    return 'full paper';
  }

  function tagFor(setId, type, i) {
    if (setId === 'threads') return 'Ch. 4';
    if (setId !== 'ch1-3') return 'Ch. 6';
    if (type === 'fill') return i <= 13 ? 'Ch. 1' : i <= 26 ? 'Ch. 2' : 'Ch. 3';
    return i <= 6 ? 'Ch. 1' : i <= 12 ? 'Ch. 2' : 'Ch. 3';
  }

  function poolOf(set, type) { return set[type] || []; }

  function poolSize(set, mode) {
    return fmtOf(set).sections.reduce(function (a, s) {
      return a + (mode === 'full' || mode === s.type ? (set.pick ? poolIds(set, s.type) : poolOf(set, s.type)).length : 0);
    }, 0);
  }

  function qAt(set, type, key) {
    if (type !== 'single') return poolOf(set, type)[+key];
    if (!set._byId) {
      set._byId = {};
      poolOf(set, 'single').forEach(function (q) { set._byId[q.id] = q; });
    }
    return set._byId[key];
  }

  function idsOf(set, type) {
    return poolOf(set, type).map(function (q, i) { return type + ':' + (type === 'single' ? q.id : i); });
  }

  function splitId(id) {
    var at = id.indexOf(':');
    return { type: id.slice(0, at), key: id.slice(at + 1) };
  }

  function materialize(set, d) {
    var p = splitId(d.s);
    var type = p.type, i = +p.key;
    if (type === 'fill') {
      var f = set.fill[i];
      if (!f) return null;
      return { type: 'fill', id: d.s, q: f.q, a: acceptedFor(f), d: f.d, note: f.note,
        tag: f.ch ? 'Ch. ' + f.ch : tagFor(set.id, 'fill', i) };
    }
    var m = qAt(set, type, p.key);
    if (!m) return null;
    var order = (d.o && d.o.length === m.options.length) ? d.o : range(m.options.length);
    var correctIdx = [].concat(m.correct).map(function (L) { return LETTERS.indexOf(L); });
    return {
      type: type,
      id: d.s,
      q: m.q,
      options: order.map(function (k) { return m.options[k]; }),
      correct: order.reduce(function (acc, k, pos) {
        if (correctIdx.indexOf(k) >= 0) acc.push(LETTERS[pos]);
        return acc;
      }, []),
      note: m.note,
      tag: m.wk ? 'Week ' + m.wk : m.ch ? 'Ch. ' + m.ch : tagFor(set.id, 'multi', i)
    };
  }

  // The answer shown in the key must always be accepted when typed, along with
  // its parts: "Long-term (job) scheduler" also accepts "Long-term scheduler" and "job".
  function acceptedFor(f) {
    var out = f.a.slice();
    if (f.d) {
      out.push(f.d);
      var bare = f.d.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
      if (bare) out.push(bare);
      var inner = /\(([^)]*)\)/.exec(f.d);
      if (inner) out.push(inner[1]);
    }
    return out;
  }

  function descFor(set, id) {
    var p = splitId(id);
    if (p.type === 'fill') return { s: id };
    var m = qAt(set, p.type, p.key);
    var n = m ? m.options.length : 0;
    return { s: id, o: m && m.keep ? range(n) : shuffle(range(n)) };
  }

  // Least-seen first, random among equals.
  function pick(ids, k, seen) {
    return shuffle(ids.slice())
      .sort(function (a, b) { return (seen[a] || 0) - (seen[b] || 0); })
      .slice(0, k);
  }

  // Share k questions out equally over the weeks (set.spread names the field), like the IA:
  // 50 over five weeks is 10 each. A week with too few passes its leftover on. Within a week
  // the least-seen questions come first.
  function spread(set, type, ids, k, seen) {
    var groups = {}, order = [];
    ids.forEach(function (id) {
      var q = qAt(set, type, splitId(id).key);
      var g = String((q && q[set.spread]) || 0);
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(id);
    });
    var got = order.map(function () { return 0; });
    var left = k;
    while (left > 0) {
      var open = shuffle(order.map(function (g, i) { return i; }).filter(function (i) { return got[i] < groups[order[i]].length; }));
      if (!open.length) break;
      var each = Math.max(1, Math.floor(left / open.length));
      open.forEach(function (i) {
        var add = Math.min(each, groups[order[i]].length - got[i], left);
        got[i] += add;
        left -= add;
      });
    }
    var out = [];
    order.forEach(function (g, i) { out = out.concat(pick(groups[g], got[i], seen)); });
    return out;
  }

  function seenKey(set) { return 'seen:' + (set.seenKey || set.id); }

  /* A paper whose weeks the student picks (set.pick). The set holds every question, so saved
     attempts still open after the choice changes; only drawing is limited to the picked weeks. */

  function picked(set) {
    if (!set.pick) return [];
    var have = set.pick.units.map(function (u) { return u.n; });
    var p = prefs()['pick:' + set.id];
    return (Array.isArray(p) ? p : []).filter(function (n) { return have.indexOf(n) >= 0; })
      .sort(function (a, b) { return a - b; });
  }

  function poolIds(set, type) {
    var ids = idsOf(set, type);
    if (!set.pick) return ids;
    var ns = picked(set), field = set.pick.field;
    return ids.filter(function (id) {
      var q = qAt(set, type, splitId(id).key);
      return q && ns.indexOf(q[field]) >= 0;
    });
  }

  // [2, 4] → "Weeks 2 and 4"; [1, 2, 3, 5] → "Weeks 1–3 and 5"
  function unitsText(ns, unit) {
    var parts = [], i = 0;
    while (i < ns.length) {
      var j = i;
      while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) j++;
      if (j - i >= 2) parts.push(ns[i] + '–' + ns[j]);
      else for (var k = i; k <= j; k++) parts.push(String(ns[k]));
      i = j + 1;
    }
    return (ns.length === 1 ? unit + ' ' : unit + 's ') + listJoin(parts);
  }

  // What the session calls the paper: the picked weeks for "Your own test", else its eyebrow.
  function eyebrowOf(set, s) {
    if (s && s.eyebrow) return s.eyebrow;
    return set.pick ? unitsText(picked(set), set.pick.unit) : set.eyebrow;
  }

  function drawSet(set, mode, len) {
    var seen = readJSON(seenKey(set), {});
    var ids = [];
    // sections in paper order: for DCIT 301, section A (fill-in) first, then section B
    fmtOf(set).sections.forEach(function (sec) {
      if (mode !== 'full' && mode !== sec.type) return;
      var pool = poolIds(set, sec.type);
      var k = Math.min(sec.n, pool.length);
      ids = ids.concat(set.spread ? spread(set, sec.type, pool, k, seen) : pick(pool, k, seen));
    });
    if (set.mix) shuffle(ids);
    return ids.map(function (id) { return descFor(set, id); });
  }

  function markSeen(set, descs) {
    var seen = readJSON(seenKey(set), {});
    descs.forEach(function (d) { seen[d.s] = (seen[d.s] || 0) + 1; });
    writeJSON(seenKey(set), seen);
  }

  function hasAnswer(q, a) {
    if (q.type === 'fill') return !!(a && String(a).trim());
    return !!(a && a.length);
  }

  function isCorrect(q, ans) {
    if (q.type === 'fill') return answerMatches(q.a, ans);
    var given = (ans || []).slice().sort().join('');
    return given === q.correct.slice().sort().join('');
  }

  function correctText(q) {
    if (q.type === 'fill') {
      if (q.d) return q.d;
      var s = q.a[0];
      return s.charAt(0).toUpperCase() + s.slice(1);
    }
    return q.correct.join(', ');
  }

  function answerText(q, ans) {
    if (!hasAnswer(q, ans)) return 'No answer';
    if (q.type === 'fill') return String(ans);
    return ans.slice().sort().join(', ');
  }

  /* ------------------------------------------------------------
     Preferences + in-progress runs + history
     ------------------------------------------------------------ */

  function prefs() { return readJSON('prefs', { study: false }); }

  function savePrefs(extra) {
    var p = prefs();
    p.study = $('opt-study').checked;
    if (extra) for (var k in extra) p[k] = extra[k];
    writeJSON('prefs', p);
  }

  function applyPrefs() { $('opt-study').checked = !!prefs().study; }

  function save() {
    if (!S || S.readOnly || S.finished) return;
    writeJSON('run:' + S.setId, {
      mode: S.mode, len: S.len, study: S.study, desc: S.desc,
      answers: S.answers, checked: S.checked, idx: S.idx,
      elapsed: Math.round(elapsedNow()), retry: !!S.retry, limit: S.limit, savedAt: Date.now(), eyebrow: S.eyebrow
    });
  }

  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 300);
  }

  function readRun(setId) {
    var r = readJSON('run:' + setId, null);
    if (!r || !Array.isArray(r.desc) || !r.desc.length) return null;
    return r;
  }

  // Each course keeps its own past attempts. DCIT 301's stay under the original key.
  function histKey() { return (COURSE && COURSE.history) || 'history'; }

  function history() { return readJSON(histKey(), []); }

  function pushHistory(rec) {
    var h = history();
    h.unshift(rec);
    writeJSON(histKey(), h.slice(0, HISTORY_MAX));
  }

  /* ------------------------------------------------------------
     Courses
     ------------------------------------------------------------ */

  function courseById(id) {
    for (var i = 0; i < COURSES.length; i++) if (COURSES[i].id === id) return COURSES[i];
    return null;
  }

  // Whole days from today to an ISO date, in local time: 0 today, 1 tomorrow, negative once past.
  function daysUntil(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return -1;
    var day = new Date(+m[1], +m[2] - 1, +m[3]);
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((day - today) / 864e5);
  }

  function examWhen(ex) {
    var n = ex ? daysUntil(ex.date) : -1;
    if (n < 0) return '';
    if (n === 0) return ex.label + ' today';
    if (n === 1) return ex.label + ' tomorrow';
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ex.date);
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    try {
      return ex.label + ' on ' + d.toLocaleDateString(undefined, n < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short' });
    } catch (e) { return ex.label + ' on ' + ex.date; }
  }

  // With nothing chosen yet: the course whose exam comes first, else the first course.
  function defaultCourse() {
    var soon = COURSES.filter(function (c) { return c.exam && daysUntil(c.exam.date) >= 0; })
      .sort(function (a, b) { return daysUntil(a.exam.date) - daysUntil(b.exam.date); })[0];
    return soon || COURSES[0];
  }

  function useCourse(id) {
    COURSE = courseById(id) || defaultCourse();
    SETS = COURSE.sets.slice();
    if (COURSE.unit === 'chapter') SETS.sort(function (a, b) { return firstChapter(a) - firstChapter(b); });
    FORMAT = COURSE.format;
    CLASS_SCOPE = COURSE.scope ? COURSE.scope.chapters.slice() : [];
    document.body.setAttribute('data-course', COURSE.id);
    renderCourseCopy();
    renderCourses();
  }

  function setCourse(id) {
    if (!courseById(id) || (COURSE && COURSE.id === id)) return;
    useCourse(id);
    savePrefs({ course: COURSE.id });
    $('gen').open = genOpenAtStart();
    renderHeroGantt();
    renderHome();
    // the chart draws itself again for the new course
    document.body.classList.remove('gantt-played');
    clearTimeout(setCourse.t);
    setCourse.t = setTimeout(function () { document.body.classList.add('gantt-played'); }, 2200);
    try { document.dispatchEvent(new CustomEvent('kernel:course', { detail: courseInfo() })); } catch (e) { /* old browser */ }
  }

  function courseInfo() {
    if (!COURSE) return null;
    return {
      id: COURSE.id, code: COURSE.code, name: COURSE.name, unit: COURSE.unit,
      exam: COURSE.exam ? { label: COURSE.exam.label, date: COURSE.exam.date, covers: COURSE.exam.covers, when: examWhen(COURSE.exam) } : null,
      scope: COURSE.scope ? { chapters: CLASS_SCOPE.slice(), by: COURSE.scope.by } : null,
      generate: genKind(),           // 'book' (from the PDF), 'weeks' (just a key) or null
      genReady: genSetUp(),
      minutes: FORMAT.minutes,
      sections: FORMAT.sections.map(function (s) { return { type: s.type, n: s.n, label: s.label, what: s.what }; }),
      papers: SETS.map(function (s) { return { id: s.id, title: s.title, eyebrow: s.eyebrow }; })
    };
  }

  // At midnight "IA tomorrow" becomes "IA today", and the day after the tag goes, even with the
  // app left open. Timers sleep in background tabs, so coming back to the page checks again too.
  function onNewDay() {
    var now = new Date();
    var next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2);
    clearTimeout(onNewDay.t);
    onNewDay.t = setTimeout(function () { renderCourses(); onNewDay(); }, Math.max(1000, next - now));
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { renderCourses(); onNewDay(); }
  });

  // The course tabs at the top of the home page.
  function renderCourses() {
    var nav = $('courses');
    if (!nav) return;
    nav.hidden = COURSES.length < 2;
    nav.innerHTML = '';
    COURSES.forEach(function (c) {
      var on = c === COURSE;
      var b = el('button', 'course' + (on ? ' is-on' : ''));
      b.type = 'button';
      b.setAttribute('data-course', c.id);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.appendChild(el('span', 'course-code', c.code));
      b.appendChild(el('span', 'course-name', c.name));
      var when = examWhen(c.exam);
      if (when) b.appendChild(el('span', 'course-exam', when));
      nav.appendChild(b);
    });
  }

  // Course wording: hero, format, chart caption and footer. The copy is static text from courses.js.
  function renderCourseCopy() {
    var c = COURSE.copy || {};
    $('hero-title').textContent = c.title || COURSE.name;
    $('hero-lede').innerHTML = c.lede || '';
    $('gantt-caption').textContent = c.gantt || '';
    $('colophon').innerHTML = c.colophon || '';
    var dl = $('format');
    dl.innerHTML = '';
    function row(dt, dd) {
      var d = el('div');
      d.appendChild(el('dt', null, dt));
      d.appendChild(el('dd', null, dd));
      dl.appendChild(d);
    }
    var secs = FORMAT.sections;
    secs.forEach(function (s) { row(secs.length > 1 ? s.label : 'Questions', s.n + ' ' + s.what); });
    row('Time', (FORMAT.minutes === 60 ? '1 hour' : FORMAT.minutes + ' minutes') + ', marked automatically when it runs out');
    if (COURSE.exam) row('Scope', COURSE.exam.covers.charAt(0).toUpperCase() + COURSE.exam.covers.slice(1));
    document.title = 'DCIT Prep: ' + COURSE.code + ' ' + COURSE.name;
  }

  /* ------------------------------------------------------------
     Screens
     ------------------------------------------------------------ */

  var current = 'home';

  function showScreen(name, after) {
    function swap() {
      ['home', 'quiz', 'result'].forEach(function (n) { $('screen-' + n).hidden = n !== name; });
      $('topnav-home').hidden = name !== 'home';
      $('topnav-quiz').hidden = name !== 'quiz';
      document.body.setAttribute('data-screen', name);
      try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
      if (after) after();
      try { document.dispatchEvent(new CustomEvent('kernel:screen', { detail: { name: name } })); } catch (e) { /* old browser */ }
    }
    var changing = current !== name;
    current = name;
    if (changing && !reduceMotion && document.startViewTransition) {
      document.startViewTransition(swap);
    } else {
      swap();
      if (changing && !reduceMotion) {
        var s = $('screen-' + name);
        s.classList.remove('is-entering');
        void s.offsetWidth;
        s.classList.add('is-entering');
      }
    }
  }

  /* ------------------------------------------------------------
     Home
     ------------------------------------------------------------ */

  function renderHeroGantt() {
    var g = $('hero-gantt'), axis = $('hero-axis');
    g.innerHTML = '';
    axis.innerHTML = '';
    // papers spanning the whole course (the DCIT 323 IA paper) stay off the chart
    var items = papers().filter(function (it) { return !it.set || it.set.gantt !== false; });
    var maxCh = 0;
    items.forEach(function (it) { maxCh = Math.max(maxCh, it.to); });
    var Unit = COURSE.unit === 'week' ? 'Week' : 'Chapter';

    var cursor = 1, step = 0;
    function addIdle(from, to) {
      var idle = el('div', 'burst is-idle');
      idle.style.gridColumn = 'span ' + (to - from + 1);
      idle.style.setProperty('--i', step++);
      idle.appendChild(el('span', 'burst-title', 'Idle'));
      idle.appendChild(el('span', 'burst-short', from === to ? String(from) : from + '–' + to));
      idle.appendChild(el('span', 'burst-sub', from === to ? Unit + ' ' + from : Unit + 's ' + from + '–' + to));
      idle.title = 'No paper covers this yet';
      idle.setAttribute('aria-hidden', 'true');
      g.appendChild(idle);
    }

    items.forEach(function (it) {
      if (it.from > cursor) addIdle(cursor, it.from - 1);
      var b = el('button', it.set ? 'burst' : 'burst is-gen');
      var title = it.set ? it.set.title : chapterTitle(it.chapter);
      var label = it.set ? it.set.eyebrow : 'Chapter ' + it.chapter;
      b.type = 'button';
      b.style.gridColumn = 'span ' + (it.to - it.from + 1);
      b.style.setProperty('--i', step++);
      if (it.set) b.setAttribute('data-hue', SETS.indexOf(it.set) % 3);
      b.setAttribute('data-goto', it.set ? it.set.id : 'ch-' + it.chapter);
      b.appendChild(el('span', 'burst-title', title));
      b.appendChild(el('span', 'burst-sub', label));
      b.appendChild(el('span', 'burst-short', label.replace(/^(Chapters?|Weeks?)\s*/i, '')));
      b.setAttribute('aria-label', title + ', ' + label + (it.set ? '' : ', outside TA Alex\'s scope') + '. Go to paper');
      g.appendChild(b);
      cursor = it.to + 1;
    });

    g.style.gridTemplateColumns = 'repeat(' + maxCh + ', minmax(0, 1fr))';
    for (var c = 0; c <= maxCh; c++) {
      var t = el('span', 'tick', String(c));
      t.style.left = (c / maxCh * 100) + '%';
      axis.appendChild(t);
    }
  }

  function lastScore(baseId) {
    var ids = familyIds(baseId);
    var h = history();
    for (var i = 0; i < h.length; i++) if (ids.indexOf(h[i].setId) >= 0) return h[i];
    return null;
  }

  function renderHome() {
    var wrap = $('sets');
    wrap.innerHTML = '';
    renderCourses();                     // the exam tag ("IA tomorrow") follows the date
    renderScope();
    papers().forEach(function (it) {
      var i = it.set ? SETS.indexOf(it.set) : 0;
      wrap.appendChild(!it.set ? chapterCard(it.chapter) : it.set.pick ? pickCard(it.set, i) : paperCard(it.set, i));
    });
    if (genKind() === 'book') wrap.appendChild(customCard(SETS.length));
    renderGenPanel();
    renderHistory();
  }

  // The papers on the home page: for a course with a chapter scope (DCIT 301) the ones in scope,
  // otherwise every paper in the order courses.js lists them.
  function papers() {
    if (COURSE.scope) return papersInScope();
    return SETS.map(function (set) { var r = chapterRange(set); return { set: set, from: r[0], to: r[1] }; });
  }

  /* ------------------------------------------------------------
     Chapter scope: TA Alex's by default, the student's own if they change it
     ------------------------------------------------------------ */

  function scope() {
    var s = prefs().scope;
    var own = Array.isArray(s) ? s.filter(function (n) { return n >= 1 && n <= BOOK.length; }) : [];
    return (own.length ? own : CLASS_SCOPE).slice().sort(function (a, b) { return a - b; });
  }

  function sameChapters(a, b) {
    return a.length === b.length && a.every(function (n, i) { return n === b[i]; });
  }

  function isClassScope() { return sameChapters(scope(), CLASS_SCOPE); }

  // [1, 2, 3, 4, 6] → "chapters 1–4 and 6"
  function chaptersText(chs) {
    var parts = [], i = 0;
    while (i < chs.length) {
      var j = i;
      while (j + 1 < chs.length && chs[j + 1] === chs[j] + 1) j++;
      if (j - i >= 2) parts.push(chs[i] + '–' + chs[j]);
      else for (var k = i; k <= j; k++) parts.push(String(chs[k]));
      i = j + 1;
    }
    return (chs.length === 1 ? 'chapter ' : 'chapters ') + listJoin(parts);
  }

  // The home page for a scope: the built-in papers that touch it, plus a chapter paper (written
  // by Gemini from the PDF) for each chapter in it that no built-in paper covers. In chapter order.
  function papersInScope() {
    var sc = scope(), items = [];
    SETS.forEach(function (set) {
      var r = chapterRange(set);
      if (sc.some(function (n) { return n >= r[0] && n <= r[1]; })) items.push({ set: set, from: r[0], to: r[1] });
    });
    sc.forEach(function (n) {
      var covered = SETS.some(function (set) { var r = chapterRange(set); return n >= r[0] && n <= r[1]; });
      if (!covered) items.push({ chapter: n, from: n, to: n });
    });
    return items.sort(function (a, b) { return a.from - b.from; });
  }

  // A chapter added to the scope. There is no built-in bank for it, so its papers come from the PDF.
  function chapterCard(n) {
    var id = 'ch-' + n;
    var card = el('article', 'paper paper-chapter');
    card.id = 'paper-' + id;
    card.setAttribute('data-set', id);

    var head = el('div', 'paper-head');
    head.appendChild(artFor('custom'));
    head.appendChild(el('p', 'paper-ch', 'Chapter ' + n));
    head.appendChild(el('h3', 'paper-title', chapterTitle(n)));
    card.appendChild(head);

    var body = el('div', 'paper-body');
    var note = el('p', 'paper-scope-note');
    note.appendChild(iconEl('triangle-alert'));
    note.appendChild(el('span', null, 'Outside the scope TA Alex gave in class. You added it to practise.'));
    body.appendChild(note);
    var gens = gensFor(id);
    body.appendChild(el('p', 'paper-blurb',
      'There are no built-in questions for this chapter, so Gemini writes each paper from your PDF: ' +
      '40 fill-in and 20 multiple choice, in an hour.' +
      (gens.length ? ' You have ' + plural(gens.length, 'paper', 'papers') + ' for it so far.' : '')));
    lastLine(body, id);
    card.appendChild(body);

    var actions = el('div', 'paper-actions');
    var fam = latestRun(id);
    if (fam) actions.appendChild(resumeButton(fam));
    var ready = genReady() && bookHas([n]);
    actions.appendChild(button((fam ? 'btn ghost' : 'btn') + ' gen-btn',
      ready ? 'Generate a paper' : 'Generate from your PDF', 'data-generate', null, 'sparkles'));
    if (gens.length) {
      var row = el('div', 'paper-actions-row');
      row.appendChild(button('btn quiet sm', 'Retake the last generated paper', 'data-start-set', gens[0].id, 'repeat'));
      actions.appendChild(row);
    }
    card.appendChild(actions);
    return card;
  }

  function renderScope() {
    var bar = $('scope-bar');
    if (!bar) return;
    bar.hidden = false;
    if (!COURSE.scope) { renderExamBar(bar); return; }
    var own = !isClassScope();
    bar.className = 'scope-bar' + (own ? ' is-own' : '');
    bar.innerHTML = '';
    bar.appendChild(iconEl(own ? 'triangle-alert' : 'graduation-cap'));
    var p = el('p', 'scope-text');
    if (own) {
      p.appendChild(el('strong', null, 'Your scope: ' + chaptersText(scope()) + '.'));
      p.appendChild(document.createTextNode(' TA Alex gave ' + chaptersText(CLASS_SCOPE) + ' as the exam scope in class.'));
    } else {
      p.appendChild(el('strong', null, 'Exam scope: ' + chaptersText(CLASS_SCOPE) + '.'));
      p.appendChild(document.createTextNode(' This is the scope TA Alex gave in class.'));
    }
    bar.appendChild(p);
    var acts = el('div', 'scope-actions');
    acts.appendChild(button('btn quiet sm', own ? 'Change' : 'Change scope', 'data-scope', 'change', 'settings-2'));
    if (own) acts.appendChild(button('btn quiet sm', 'Use TA Alex\'s scope', 'data-scope', 'reset', 'rotate-ccw'));
    bar.appendChild(acts);
  }

  // A course without a chapter scope says what its exam covers instead.
  function renderExamBar(bar) {
    var ex = COURSE.exam;
    bar.hidden = !ex;
    bar.className = 'scope-bar';
    bar.innerHTML = '';
    if (!ex) return;
    bar.appendChild(iconEl('graduation-cap'));
    var p = el('p', 'scope-text');
    p.appendChild(el('strong', null, ex.label + ' scope: ' + ex.covers + '.'));
    if (ex.note) p.appendChild(document.createTextNode(' ' + ex.note));
    bar.appendChild(p);
  }

  function pickedScope() {
    var picked = [];
    Array.prototype.forEach.call($('scope-picker').querySelectorAll('input[data-scope-ch]'), function (x) {
      if (x.checked) picked.push(+x.value);
    });
    return picked.sort(function (a, b) { return a - b; });
  }

  // How the ticked chapters differ from TA Alex's scope, said plainly.
  function scopeDiff() {
    var picked = pickedScope();
    var added = picked.filter(function (n) { return CLASS_SCOPE.indexOf(n) < 0; });
    var dropped = CLASS_SCOPE.filter(function (n) { return picked.indexOf(n) < 0; });
    var line = $('scope-diff');
    $('scope-save').disabled = !picked.length;
    line.classList.toggle('is-off', !!(added.length || dropped.length));
    if (!picked.length) { line.textContent = 'Tick at least one chapter.'; return; }
    if (!added.length && !dropped.length) { line.textContent = 'This is TA Alex\'s scope.'; return; }
    var bits = [];
    if (added.length) bits.push('adds ' + chaptersText(added) + ', which TA Alex didn\'t include');
    if (dropped.length) bits.push('leaves out ' + chaptersText(dropped) + ', which TA Alex said the exam covers');
    line.textContent = 'This ' + bits.join(', and ') + '.';
  }

  function openScope() {
    var d = $('scope-dialog');
    $('scope-caution-text').textContent = 'TA Alex said in class that the exam covers ' + chaptersText(CLASS_SCOPE) +
      ', so that is the scope here. You can change it to practise other chapters, but questions from outside ' +
      'TA Alex\'s scope may not come up in the exam.';
    var box = $('scope-picker');
    box.querySelectorAll('.chip').forEach(function (c) { c.remove(); });
    var sc = scope();
    BOOK.forEach(function (_, i) {
      var n = i + 1;
      var lab = el('label', 'chip');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = String(n);
      cb.setAttribute('data-scope-ch', String(n));
      cb.checked = sc.indexOf(n) >= 0;
      lab.appendChild(cb);
      lab.appendChild(el('span', CLASS_SCOPE.indexOf(n) >= 0 ? 'is-class' : null, n + '. ' + chapterTitle(n)));
      box.appendChild(lab);
    });
    scopeDiff();
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
  }

  function setScope(chs) {
    var own = chs && chs.length && !sameChapters(chs, CLASS_SCOPE);
    savePrefs({ scope: own ? chs : null });
    renderHeroGantt();
    renderHome();
    toast(own
      ? 'Scope saved: ' + chaptersText(chs) + '. TA Alex\'s exam scope is still ' + chaptersText(CLASS_SCOPE) + '.'
      : 'Back to TA Alex\'s scope: ' + chaptersText(CLASS_SCOPE) + '.', 'ok');
  }

  function button(cls, text, attr, value, icon) {
    var b = el('button', cls);
    if (icon) b.appendChild(iconEl(icon));
    b.appendChild(el('span', 'btn-label', text));
    b.type = 'button';
    if (attr) b.setAttribute(attr, value == null ? '1' : value);
    return b;
  }

  function resumeButton(fam) {
    var done = 0;
    (fam.run.answers || []).forEach(function (a) {
      if (a && (typeof a === 'string' ? a.trim() : a.length)) done++;
    });
    return button('btn', 'Resume, ' + done + ' of ' + fam.run.desc.length + ' answered', 'data-resume-set', fam.id, 'rotate-ccw');
  }

  function lastLine(body, baseId) {
    var last = lastScore(baseId);
    if (!last) return;
    var ls = el('p', 'paper-last');
    ls.appendChild(document.createTextNode('Last attempt: '));
    ls.appendChild(el('strong', null, Math.round(last.right / last.n * 100) + '%'));
    ls.appendChild(document.createTextNode(' (' + last.right + ' of ' + last.n + '), ' + fmtDate(last.date)));
    body.appendChild(ls);
  }

  function gensFor(baseId) { return GEN.filter(function (g) { return g.base === baseId; }); }

  // Small illustrations for each paper (inline SVG, drawn for this app).
  var ART = {
    'ch1-3':
      '<svg class="paper-art" viewBox="0 0 132 96" aria-hidden="true">' +
      '<path d="M14 66 66 88 118 66 66 44Z" fill="#2A3359"/><path d="M14 66v7l52 22v-7Z" fill="#141B34"/><path d="M118 66v7L66 95v-7Z" fill="#1C2445"/>' +
      '<path d="M14 50 66 72 118 50 66 28Z" fill="#3346D3"/><path d="M14 50v7l52 22v-7Z" fill="#2536A6"/><path d="M118 50v7L66 79v-7Z" fill="#2C3EC0"/>' +
      '<path d="M14 34 66 56 118 34 66 12Z" fill="#F2A33C"/><path d="M14 34v7l52 22v-7Z" fill="#C97A16"/><path d="M118 34v7L66 63v-7Z" fill="#DB8A1F"/>' +
      '<path d="M44 30 58 36 72 30 58 24Z" fill="#fff" opacity=".9"/><path d="M62 38 76 44 90 38 76 32Z" fill="#fff" opacity=".6"/><path d="M66 22 80 28 94 22 80 16Z" fill="#fff" opacity=".75"/>' +
      '</svg>',
    'threads':
      '<svg class="paper-art" viewBox="0 0 132 96" aria-hidden="true">' +
      '<rect x="8" y="14" width="116" height="70" rx="14" fill="#141B34"/><rect x="8" y="14" width="116" height="10" rx="5" fill="#2A3359"/>' +
      '<circle cx="18" cy="19" r="2.2" fill="#C8323E"/><circle cx="25" cy="19" r="2.2" fill="#E2A01A"/><circle cx="32" cy="19" r="2.2" fill="#0F8A68"/>' +
      '<path d="M16 42c14-10 24 10 38 0s24-10 38 0 18 6 24 2" fill="none" stroke="#5568E8" stroke-width="4" stroke-linecap="round"/>' +
      '<path d="M16 56c14 8 24-10 38 0s24 10 38 0 18-6 24-2" fill="none" stroke="#2FBF8F" stroke-width="4" stroke-linecap="round"/>' +
      '<path d="M16 70c14-8 24 8 38 0s24-8 38 0 18 6 24 2" fill="none" stroke="#F2A33C" stroke-width="4" stroke-linecap="round"/>' +
      '<circle cx="92" cy="42" r="5" fill="#fff"/><circle cx="54" cy="56" r="5" fill="#fff"/><circle cx="74" cy="70" r="5" fill="#fff"/>' +
      '</svg>',
    'cpu-scheduling':
      '<svg class="paper-art" viewBox="0 0 132 96" aria-hidden="true">' +
      '<rect x="6" y="20" width="96" height="66" rx="12" fill="#141B34"/>' +
      '<rect x="14" y="30" width="38" height="12" rx="4" fill="#7A3FC0"/><rect x="54" y="30" width="20" height="12" rx="4" fill="#3346D3"/>' +
      '<rect x="30" y="47" width="30" height="12" rx="4" fill="#0F8A68"/><rect x="62" y="47" width="30" height="12" rx="4" fill="#7A3FC0"/>' +
      '<rect x="14" y="64" width="16" height="12" rx="4" fill="#F2A33C"/><rect x="76" y="64" width="18" height="12" rx="4" fill="#3346D3"/>' +
      '<circle cx="104" cy="28" r="22" fill="#fff"/><circle cx="104" cy="28" r="18" fill="#F2A33C"/>' +
      '<path d="M104 16v12l8 6" fill="none" stroke="#141B34" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</svg>',
    'custom':
      '<svg class="paper-art" viewBox="0 0 132 96" aria-hidden="true">' +
      '<path d="M66 26C52 18 30 16 14 20v58c16-4 38-2 52 6Z" fill="#fff"/><path d="M66 26c14-8 36-10 52-6v58c-16-4-38-2-52 6Z" fill="#EEF1F8"/>' +
      '<path d="M66 26v58" stroke="#B7C0D3" stroke-width="2"/>' +
      '<path d="M24 34c10-2 22-1 32 3M24 44c10-2 22-1 32 3M24 54c10-2 22-1 32 3M76 37c10-4 22-5 32-3M76 47c10-4 22-5 32-3" stroke="#B7C0D3" stroke-width="3" stroke-linecap="round" fill="none"/>' +
      '<path d="M94 18h12v30l-6-5-6 5Z" fill="#3346D3"/>' +
      '<path d="M112 60l3 7 7 3-7 3-3 7-3-7-7-3 7-3Z" fill="#F2A33C"/><path d="M98 74l1.6 3.6 3.6 1.6-3.6 1.6L98 84l-1.6-3.6-3.6-1.6 3.6-1.6Z" fill="#E2821A"/>' +
      '</svg>'
  };

  function artFor(id) {
    var wrap = el('div', 'paper-art-wrap');
    wrap.innerHTML = ART[id] || ART.custom;     // static markup defined above, no user text
    return wrap;
  }

  function paperCard(set, i) {
    var card = el('article', 'paper');
    card.id = 'paper-' + set.id;
    card.setAttribute('data-set', set.id);
    card.setAttribute('data-hue', i % 3);

    var head = el('div', 'paper-head');
    head.appendChild(artFor(set.id));
    head.appendChild(el('p', 'paper-ch', set.eyebrow));
    head.appendChild(el('h3', 'paper-title', set.title));
    card.appendChild(head);

    var body = el('div', 'paper-body');
    body.appendChild(el('p', 'paper-blurb', set.blurb));
    var gens = gensFor(set.id);
    body.appendChild(el('p', 'paper-facts', factsLine(set, gens)));
    lastLine(body, set.id);
    card.appendChild(body);

    var actions = el('div', 'paper-actions');
    var fam = latestRun(set.id);
    if (fam) actions.appendChild(resumeButton(fam));
    var kind = genKind();
    var ready = kind === 'book' && genReady() && bookHas(chaptersOf(set));
    var lead = fam ? 'btn ghost' : 'btn';
    var noun = set.noun || 'paper';
    if (ready) {
      actions.appendChild(button(lead + ' gen-btn', 'Generate a new paper', 'data-generate', null, 'sparkles'));
      actions.appendChild(button('btn ghost', 'Use the built-in questions', 'data-start', 'full', 'book-open'));
    } else {
      actions.appendChild(button(lead, fam ? 'Start a new ' + noun : 'Start the ' + noun, 'data-start', 'full', 'play'));
      if (kind === 'book') actions.appendChild(button('btn ghost gen-btn', 'Generate from your PDF', 'data-generate', null, 'sparkles'));
      // DCIT 323: the built-in questions stay first; Gemini writes new ones on the same weeks
      if (kind === 'weeks') actions.appendChild(button('btn ghost gen-btn', 'Generate with Gemini', 'data-generate', null, 'sparkles'));
    }
    var secs = fmtOf(set).sections;
    if (secs.length > 1 || gens.length) {
      var row = el('div', 'paper-actions-row');
      if (secs.length > 1) {
        secs.forEach(function (sec, k) {
          row.appendChild(button('btn quiet sm', sec.label + ' only', 'data-start', sec.type, k === 0 ? 'pencil-line' : 'list-checks'));
        });
      }
      if (gens.length) row.appendChild(button('btn quiet sm', 'Retake the last generated ' + noun, 'data-start-set', gens[0].id, 'repeat'));
      actions.appendChild(row);
    }
    card.appendChild(actions);
    return card;
  }

  // ", plus 2 papers generated from your PDF." / ", plus 1 test generated with Gemini."
  function gensLine(set, gens) {
    if (!gens || !gens.length) return '.';
    var noun = set.noun || 'paper';
    return ', plus ' + plural(gens.length, noun, noun + 's') + ' generated ' +
      (genKind() === 'weeks' ? 'with Gemini.' : 'from your PDF.');
  }

  // "Section A: 40 fill-in. Section B: 20 multiple choice. 60 minutes. Built-in bank of 168 questions."
  function factsLine(set, gens) {
    var f = fmtOf(set), count = 0;
    var parts = f.sections.map(function (s) {
      var n = Math.min(s.n, (set.pick ? poolIds(set, s.type) : poolOf(set, s.type)).length);
      count += n;
      return (f.sections.length > 1 ? s.label + ': ' : '') + n + ' ' + s.short + '.';
    });
    var minutes = Math.round(f.minutes * Math.min(1, count / fullCount(set)));
    if (set.pick) {
      return parts.join(' ') + ' ' + minutes + ' minutes. Drawn from the ' + poolSize(set, 'full') + ' questions on ' +
        unitsText(picked(set), set.pick.unit).toLowerCase() + gensLine(set, gens);
    }
    return parts.join(' ') + ' ' + minutes + ' minutes. Built-in bank of ' + poolSize(set, 'full') + ' questions' + gensLine(set, gens);
  }

  // "Your own test": tick the weeks, then start a paper on just those.
  function pickCard(set, i) {
    var card = el('article', 'paper paper-custom');
    card.id = 'paper-' + set.id;
    card.setAttribute('data-set', set.id);
    card.setAttribute('data-hue', i % 3);

    var head = el('div', 'paper-head');
    head.appendChild(artFor('custom'));
    head.appendChild(el('p', 'paper-ch', set.eyebrow));
    head.appendChild(el('h3', 'paper-title', set.title));
    card.appendChild(head);

    var body = el('div', 'paper-body');
    body.appendChild(el('p', 'paper-blurb', set.blurb));
    var ns = picked(set);
    var fs = el('fieldset', 'chap-picker');
    fs.appendChild(el('legend', 'sr-only', set.pick.unit + 's to be tested on'));
    set.pick.units.forEach(function (u) {
      var lab = el('label', 'chip');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = String(u.n);
      cb.setAttribute('data-pick', String(u.n));
      cb.checked = ns.indexOf(u.n) >= 0;
      lab.appendChild(cb);
      lab.appendChild(el('span', null, set.pick.unit + ' ' + u.n + ': ' + u.title));
      fs.appendChild(lab);
    });
    body.appendChild(fs);
    var gens = gensFor(set.id);
    body.appendChild(el('p', 'paper-facts', ns.length ? factsLine(set, gens) : 'Tick at least one ' + set.pick.unit.toLowerCase() + ' to start.'));
    lastLine(body, set.id);
    card.appendChild(body);

    var actions = el('div', 'paper-actions');
    var fam = latestRun(set.id);
    if (fam) actions.appendChild(resumeButton(fam));
    var go = button(fam ? 'btn ghost' : 'btn',
      ns.length ? 'Start a test on ' + unitsText(ns, set.pick.unit).toLowerCase() : 'Start a test', 'data-start', 'full', 'play');
    go.disabled = !ns.length;
    actions.appendChild(go);
    if (genKind() === 'weeks') {
      var gen = button('btn ghost gen-btn', 'Generate with Gemini', 'data-generate', null, 'sparkles');
      gen.disabled = !ns.length;
      actions.appendChild(gen);
    }
    if (gens.length) {
      var row = el('div', 'paper-actions-row');
      row.appendChild(button('btn quiet sm', 'Retake: ' + gens[0].title + ' (' + gens[0].eyebrow + ')', 'data-start-set', gens[0].id, 'repeat'));
      actions.appendChild(row);
    }
    card.appendChild(actions);
    return card;
  }

  function customCard(i) {
    var card = el('article', 'paper paper-custom');
    card.id = 'paper-custom';
    card.setAttribute('data-set', 'custom');
    card.setAttribute('data-hue', i % 3);

    var head = el('div', 'paper-head');
    head.appendChild(artFor('custom'));
    head.appendChild(el('p', 'paper-ch', 'Any chapter'));
    head.appendChild(el('h3', 'paper-title', 'Your own paper'));
    card.appendChild(head);

    var body = el('div', 'paper-body');
    body.appendChild(el('p', 'paper-blurb',
      'Pick up to four chapters from your PDF. Gemini writes a paper in the same format: 40 fill-in and 20 multiple choice, in an hour.'));
    var picked = selectedChapters();
    if (GENSTATE.book) {
      var fs = el('fieldset', 'chap-picker');
      fs.appendChild(el('legend', 'sr-only', 'Chapters to include'));
      GENSTATE.book.chapters.forEach(function (c) {
        var lab = el('label', 'chip');
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = String(c.n);
        cb.setAttribute('data-ch', String(c.n));
        cb.checked = picked.indexOf(c.n) >= 0;
        lab.appendChild(cb);
        lab.appendChild(el('span', null, c.n + '. ' + c.title));
        fs.appendChild(lab);
      });
      body.appendChild(fs);
    } else {
      body.appendChild(el('p', 'paper-facts', 'Load your PDF in the setup above to choose chapters.'));
    }
    lastLine(body, 'custom');
    card.appendChild(body);

    var actions = el('div', 'paper-actions');
    var fam = latestRun('custom');
    if (fam) actions.appendChild(resumeButton(fam));
    var gen = button((fam ? 'btn ghost' : 'btn') + ' gen-btn',
      picked.length ? 'Generate a paper from ' + (picked.length === 1 ? 'chapter ' + picked[0] : plural(picked.length, 'chapter', 'chapters')) : 'Generate a paper',
      'data-generate', null, 'sparkles');
    if (GENSTATE.book && !picked.length) gen.disabled = true;
    actions.appendChild(gen);
    var gens = gensFor('custom');
    if (gens.length) {
      var row = el('div', 'paper-actions-row');
      row.appendChild(button('btn quiet sm', 'Retake: ' + gens[0].title, 'data-start-set', gens[0].id, 'repeat'));
      actions.appendChild(row);
    }
    card.appendChild(actions);
    return card;
  }

  function renderHistory() {
    var box = $('history-list');
    box.innerHTML = '';
    var h = history();
    $('btn-clear-history').hidden = !h.length;

    if (!h.length) {
      box.appendChild(el('p', 'empty-note', 'Finish a paper and it will appear here, with every answer, so you can go back over it.'));
      return;
    }

    var list = el('ol', 'attempts');
    h.forEach(function (rec) {
      var set = findSet(rec.setId);
      if (!set) return;
      var pct = Math.round(rec.right / rec.n * 100);
      var li = el('li', 'attempt');
      var b = el('button', 'attempt-btn');
      b.type = 'button';
      b.setAttribute('data-attempt', rec.id);

      var score = el('span', 'attempt-score ' + (pct >= 60 ? 'is-pass' : 'is-fail'), pct + '%');
      b.appendChild(score);

      var main = el('span', 'attempt-main');
      main.appendChild(el('span', 'attempt-title', set.title + (rec.eyebrow ? ' (' + rec.eyebrow + ')' : '') +
        (set.generated ? ', generated ' + fmtDate(set.createdAt) : '') + (rec.retry ? ', missed questions' : '')));
      main.appendChild(el('span', 'attempt-sub',
        rec.right + ' of ' + rec.n + ' correct in ' + mmss(rec.elapsed) + ', ' + modeLabel(rec.mode)));
      b.appendChild(main);

      var bar = el('span', 'attempt-bar');
      bar.setAttribute('aria-hidden', 'true');
      (rec.res || []).forEach(function (ok) { bar.appendChild(el('i', ok ? 'ok' : 'bad')); });
      b.appendChild(bar);

      b.appendChild(el('span', 'attempt-date', fmtDate(rec.date)));
      li.appendChild(b);
      list.appendChild(li);
    });
    box.appendChild(list);
  }

  /* ------------------------------------------------------------
     Papers generated from the PDF
     ------------------------------------------------------------ */

  function genReady() { return !!(GENSTATE.book && GENSTATE.key); }

  // How the course on screen makes new questions with Gemini: 'book' (DCIT 301, from the textbook
  // PDF the student loads), 'weeks' (DCIT 323, from the notes behind the built-in questions, so
  // only a key is needed), or null.
  function genKind() { return !COURSE || !COURSE.generate ? null : COURSE.generate === 'weeks' ? 'weeks' : 'book'; }

  // Everything this course needs to generate is in place.
  function genSetUp() { return genKind() === 'weeks' ? !!GENSTATE.key : genReady(); }

  // DCIT 301 opens its setup until the PDF and key are in. DCIT 323 keeps it folded: the
  // built-in tests come first there, and Generate with Gemini opens it when a key is missing.
  function genOpenAtStart() { return genKind() === 'book' && !genReady(); }

  /* DCIT 323: new questions on the lecture weeks */

  // The weeks a paper covers: those its questions come from, or the ones ticked on Your own test.
  function weeksOf(set) {
    if (set.weeks) return set.weeks.slice();
    if (set.pick) return picked(set);
    var ns = [];
    poolOf(set, 'single').forEach(function (q) { if (q.wk && ns.indexOf(q.wk) < 0) ns.push(q.wk); });
    return ns.sort(function (a, b) { return a - b; });
  }

  // What Gemini is given for each week: its title and topics, and every built-in question
  // with its answer and note. The slides themselves are not in the app.
  function weekNotes(ns) {
    var bank = COURSE.bank || { weeks: [], questions: [] };
    return ns.map(function (n) {
      var w = bank.weeks.filter(function (x) { return x.n === n; })[0] || { n: n, title: 'Week ' + n };
      return {
        n: n, title: w.title, topics: w.blurb || '',
        facts: bank.questions.filter(function (q) { return q.wk === n; }).map(function (q) {
          return { q: q.q, a: q.options[LETTERS.indexOf([].concat(q.correct)[0])], note: q.note || '' };
        })
      };
    });
  }

  // Questions Gemini must not repeat: the built-in ones for these weeks and the ones generated lately.
  function avoidWeeks(ns) {
    var bank = COURSE.bank || { questions: [] };
    var out = bank.questions.filter(function (q) { return ns.indexOf(q.wk) >= 0; })
      .map(function (q) { return { wk: q.wk, q: q.q }; });
    GEN.filter(function (g) { return g.weeks && g.weeks.some(function (n) { return ns.indexOf(n) >= 0; }); })
      .slice(0, 6).forEach(function (g) {
        g.single.forEach(function (q) { if (ns.indexOf(q.wk) >= 0) out.push({ wk: q.wk, q: q.q, gen: true }); });
      });
    return out;
  }

  // What Generate with Gemini makes on a DCIT 323 card: the card's format, on its weeks.
  function weekScope(base, ns) {
    var set = findSet(base);
    if (!set || set.generated) return null;
    var ws = (ns && ns.length ? ns : weeksOf(set)).slice().sort(function (a, b) { return a - b; });
    if (!ws.length) return null;
    return {
      kind: 'weeks', base: set.id, weeks: ws, count: fullCount(set), format: fmtOf(set),
      title: set.title, eyebrow: unitsText(ws, 'Week'), blurb: set.blurb, noun: set.noun || 'paper',
      picked: !!set.pick              // from Your own test: its weeks belong in the title
    };
  }

  function bookHas(chs) {
    if (!GENSTATE.book || !chs || !chs.length) return false;
    return chs.every(function (n) {
      return GENSTATE.book.chapters.some(function (c) { return c.n === n; });
    });
  }

  // Chapters a paper covers. A single-chapter paper is matched to the PDF by title first,
  // so a different edition (CPU Scheduling is chapter 5 in the 10th) still gets the right text.
  function chaptersOf(set) {
    if (set.chapters) return set.chapters.slice();
    var r = chapterRange(set), out = [];
    for (var n = r[0]; n <= r[1]; n++) out.push(n);
    if (out.length === 1 && GENSTATE.book) {
      var t = norm(set.title);
      var hit = GENSTATE.book.chapters.filter(function (c) {
        var ct = norm(c.title);
        return ct === t || ct.indexOf(t) >= 0 || t.indexOf(ct) >= 0;
      })[0];
      if (hit) return [hit.n];
    }
    return out;
  }

  function chapterTitle(n) {
    var c = GENSTATE.book && GENSTATE.book.chapters.filter(function (x) { return x.n === n; })[0];
    return c ? c.title : (BOOK[n - 1] || 'Chapter ' + n);
  }

  function listJoin(items) {
    if (items.length < 2) return items.join('');
    return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
  }

  function selectedChapters() {
    var p = prefs().custom || [];
    return p.filter(function (n) { return !GENSTATE.book || bookHas([n]); }).sort(function (a, b) { return a - b; });
  }

  function genSetFromPaper(p) {
    return {
      id: p.id, base: p.base, generated: true, title: p.title, eyebrow: p.eyebrow, blurb: p.blurb || '',
      fill: p.fill || [], multi: p.multi || [], single: p.single || [],
      format: p.format || null,                 // DCIT 323 tests carry theirs; DCIT 301 papers use the course's
      createdAt: p.createdAt, model: p.model, chapters: p.chapters, weeks: p.weeks, noun: p.noun, picked: !!p.picked
    };
  }

  // What a Generate button makes: the chapters (or weeks), title and labels of the paper.
  function scopeFor(base, chapters) {
    if (genKind() === 'weeks') return weekScope(base, chapters);
    if (base === 'custom') {
      var chs = (chapters && chapters.length ? chapters : selectedChapters()).slice().sort(function (a, b) { return a - b; });
      if (!chs.length) return null;
      var contiguous = chs[chs.length - 1] - chs[0] === chs.length - 1;
      return {
        base: 'custom', chapters: chs,
        title: listJoin(chs.map(chapterTitle)),
        eyebrow: chs.length === 1 ? 'Chapter ' + chs[0]
          : 'Chapters ' + (contiguous ? chs[0] + '–' + chs[chs.length - 1] : listJoin(chs.map(String))),
        blurb: 'Your own paper.'
      };
    }
    var only = /^ch-(\d+)$/.exec(base);          // a chapter added to the scope
    if (only) {
      var n = +only[1];
      return { base: base, chapters: [n], title: chapterTitle(n), eyebrow: 'Chapter ' + n,
        blurb: 'Written by Gemini from chapter ' + n + ' of your PDF.' };
    }
    var set = findSet(base);
    if (!set) return null;
    var chs = chaptersOf(set);
    return {
      base: set.id, chapters: chs, title: set.title, blurb: set.blurb,
      eyebrow: chs.length === 1 ? 'Chapter ' + chs[0] : set.eyebrow
    };
  }

  function chOfTag(tag) { var m = /(\d+)/.exec(tag || ''); return m ? +m[1] : 0; }
  function secOfNote(note) { var m = /§\s?(\d+\.\d+(?:\.\d+)?)/.exec(note || ''); return m ? m[1] : ''; }

  // Questions Gemini must not repeat: the built-in bank and recent papers for these chapters.
  function avoidFor(chs) {
    var out = [];
    function overlaps(list) { return (list || []).some(function (n) { return chs.indexOf(n) >= 0; }); }
    SETS.forEach(function (set) {
      if (!overlaps(chaptersOf(set))) return;
      set.fill.forEach(function (f, i) { out.push({ ch: chOfTag(tagFor(set.id, 'fill', i)), q: f.q, sec: secOfNote(f.note) }); });
      set.multi.forEach(function (m, i) { out.push({ ch: chOfTag(tagFor(set.id, 'multi', i)), q: m.q, sec: secOfNote(m.note) }); });
    });
    GEN.filter(function (g) { return overlaps(g.chapters); }).slice(0, 6).forEach(function (g) {
      g.fill.concat(g.multi).forEach(function (q) { out.push({ ch: q.ch || 0, q: q.q, sec: q.sec || '' }); });
    });
    return out;
  }

  function openSetup(msg) {
    var gen = $('gen');
    gen.open = true;
    gen.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    gen.classList.remove('flash');
    void gen.offsetWidth;
    gen.classList.add('flash');
    if (msg) toast(msg, /key/i.test(msg) ? 'key' : 'warn');
  }

  function generateFor(base, chapters) {
    if (GENSTATE.busy) return;
    if (genKind() === 'weeks') { generateWeeks(base, chapters); return; }
    var scope = scopeFor(base, chapters);
    if (!scope) { toast('Pick at least one chapter first.', 'warn'); return; }
    if (scope.chapters.length > 4) { toast('Pick up to four chapters for one paper.', 'warn'); return; }
    if (!GENSTATE.book) { openSetup('Load your PDF of the textbook first.'); return; }
    if (!GENSTATE.key) { openSetup('Add your Gemini API key first.'); return; }
    if (!bookHas(scope.chapters)) { toast('Your PDF does not have chapter ' + scope.chapters.join(', ') + '.', 'warn'); return; }
    if (latestRun(scope.base)) {
      ask('Your unfinished attempt on ' + scope.title + ' will be discarded when the new paper starts.',
        'Generate anyway', function () { runGeneration(scope); }, 'Keep it');
      return;
    }
    runGeneration(scope);
  }

  // DCIT 323: needs only a key; the notes for the weeks are built in.
  function generateWeeks(base, ns) {
    var scope = weekScope(base, ns);
    if (!scope) { toast('Tick at least one week first.', 'warn'); return; }
    if (!GENSTATE.key) { openSetup('Add your Gemini API key first.'); return; }
    if (latestRun(scope.base)) {
      ask('Your unfinished attempt on ' + scope.title + ' will be discarded when the new ' + scope.noun + ' starts.',
        'Generate anyway', function () { runGeneration(scope); }, 'Keep it');
      return;
    }
    runGeneration(scope);
  }

  var genClock = null;
  function runGeneration(scope) {
    GENSTATE.busy = true;
    genScope = scope;
    genAbort = window.AbortController ? new AbortController() : null;
    openGenDialog(scope);
    var weekly = scope.kind === 'weeks';
    var signal = genAbort && genAbort.signal;
    var job = weekly
      ? window.KernelGen.generateQuestions({
          weeks: weekNotes(scope.weeks), count: scope.count, subject: COURSE.code + ' ' + COURSE.name,
          avoid: avoidWeeks(scope.weeks), signal: signal
        }, onGenProgress)
      : window.KernelGen.generatePaper({ chapters: scope.chapters, avoid: avoidFor(scope.chapters), signal: signal }, onGenProgress);
    job.then(function (paper) {
      var rec = {
        id: 'gen-' + scope.base + '-' + Date.now().toString(36), base: scope.base, title: scope.title,
        eyebrow: scope.eyebrow, blurb: scope.blurb, model: paper.model, createdAt: paper.createdAt
      };
      if (weekly) {
        rec.course = COURSE.id;
        rec.weeks = scope.weeks;
        rec.single = paper.single;
        rec.format = scope.format;
        rec.noun = scope.noun;
        rec.picked = scope.picked;
      } else {
        rec.chapters = scope.chapters;
        rec.fill = paper.fill;
        rec.multi = paper.multi;
      }
      var keep = history().map(function (h) { return h.setId; });
      return window.KernelGen.savePaper(rec, keep).then(function () { return rec; }, function () { return rec; });
    }).then(function (rec) {
      GENSTATE.busy = false;
      GEN = [genSetFromPaper(rec)].concat(GEN.filter(function (g) { return g.id !== rec.id; }));
      closeGenDialog();
      start(rec.id, 'full');
      if (weekly) {
        toast(rec.single.length >= scope.count
          ? 'New ' + scope.noun + ' ready: ' + rec.single.length + ' questions written by Gemini.'
          : 'New ' + scope.noun + ' ready with ' + rec.single.length + ' questions. Gemini did not write ' +
            scope.count + ' that passed the checks.', 'gen');
        return;
      }
      toast(rec.fill.length === FORMAT.fill && rec.multi.length === FORMAT.multi
        ? 'New paper ready: 40 fill-in and 20 multiple-choice questions.'
        : 'New paper ready with ' + rec.fill.length + ' fill-in and ' + rec.multi.length +
          ' multiple-choice questions. Gemini did not write enough that passed the checks.', 'gen');
    }).catch(function (e) {
      GENSTATE.busy = false;
      if (e && e.kind === 'abort') { closeGenDialog(); toast('Stopped. No ' + (scope.noun || 'paper') + ' was made.', 'info'); return; }
      showGenError(e);
    });
  }

  function openGenDialog(scope) {
    var d = $('gen-dialog');
    d.classList.remove('is-error');
    $('gen-d-title').textContent = 'Writing a new ' + (scope.noun || 'paper') + ': ' + scope.title +
      (scope.kind === 'weeks' ? ' (' + scope.eyebrow + ')' : '');
    $('gen-d-stage').textContent = scope.kind === 'weeks' ? 'Preparing the notes for ' + scope.eyebrow.toLowerCase() + '.' : 'Preparing the chapter text.';
    $('gen-d-note').textContent = '';
    $('gen-d-bar').style.width = '6%';
    $('gen-d-meter').classList.add('is-wait');
    $('gen-d-cancel').textContent = 'Stop';
    $('gen-d-retry').hidden = true;
    $('gen-d-setup').hidden = true;
    $('gen-d-studio').hidden = true;
    var t0 = Date.now();
    $('gen-d-time').textContent = '0:00';
    clearInterval(genClock);
    genClock = setInterval(function () {
      var s = Math.floor((Date.now() - t0) / 1000);
      $('gen-d-time').textContent = Math.floor(s / 60) + ':' + pad(s % 60);
    }, 1000);
    try { d.showModal(); } catch (e) { d.setAttribute('open', ''); }
  }

  function closeGenDialog() {
    clearInterval(genClock);
    var d = $('gen-dialog');
    try { d.close(); } catch (e) { d.removeAttribute('open'); }
  }

  function onGenProgress(p) {
    if (p.note) { $('gen-d-note').textContent = p.note; return; }
    var bar = $('gen-d-bar');
    if (p.stage === 'write') {
      bar.style.width = (8 + 80 * p.done / Math.max(1, p.total)) + '%';
      $('gen-d-stage').textContent = p.done === 0
        ? 'Gemini (' + (p.model || 'model') + ') is writing the questions in ' + plural(p.total, 'part', 'parts') + '. ' +
          (genScope && genScope.kind === 'weeks' ? 'This usually takes about a minute.' : 'This usually takes one to three minutes.')
        : p.done + ' of ' + p.total + ' parts written.';
    } else if (p.stage === 'topup') {
      bar.style.width = '90%';
      var bits = [];
      if (p.needFill) bits.push(p.needFill + ' fill-in');
      if (p.needMulti) bits.push(p.needMulti + ' multiple-choice');
      if (p.need) bits.push(String(p.need));
      $('gen-d-stage').textContent = 'Some questions failed the checks. Asking for ' + listJoin(bits) + ' more.';
    } else if (p.stage === 'check') {
      bar.style.width = '98%';
      $('gen-d-stage').textContent = 'Checking the questions.';
    }
  }

  function showGenError(e) {
    clearInterval(genClock);
    var kind = (e && e.kind) || 'error';
    var d = $('gen-dialog');
    if (!d.open) { try { d.showModal(); } catch (x) { d.setAttribute('open', ''); } }
    d.classList.add('is-error');
    $('gen-d-title').textContent = 'The ' + ((genScope && genScope.noun) || 'paper') + ' could not be made';
    $('gen-d-stage').textContent = (e && e.message) || 'Something went wrong.';
    $('gen-d-note').textContent = kind === 'rate' || kind === 'server' ? 'Wait a minute, then try again.' : '';
    $('gen-d-meter').classList.remove('is-wait');
    $('gen-d-cancel').textContent = 'Close';
    var setupKinds = { key: 1, nokey: 1, nobook: 1, model: 1, nochapter: 1 };
    $('gen-d-setup').hidden = !setupKinds[kind];
    $('gen-d-studio').hidden = !(kind === 'key' || kind === 'nokey');
    $('gen-d-retry').hidden = !!setupKinds[kind] || kind === 'daily' || kind === 'file';
  }

  // The setup panel's wording for each way of generating. Static text, no user input.
  var GEN_COPY = {
    book: {
      title: 'New questions from your textbook',
      lede: 'Load your PDF of <cite>Operating System Concepts</cite> once and add a free Gemini API key. ' +
        'Each time you press Generate, Gemini writes a new paper from the chapter text: 40 fill-in ' +
        'and 20 multiple-choice questions, checked before you see them, and different from the ' +
        'questions you already have.',
      fine: 'Your key is saved in this browser only. Each paper uses two to four requests, and Google may ' +
        'use free-tier requests to improve its products.'
    },
    weeks: {
      title: 'New questions with Gemini',
      lede: 'Add a free Gemini API key, then press Generate with Gemini on any test. Gemini writes new ' +
        'questions on that test’s weeks in the IA’s style, four options with one right answer, each ' +
        'checked before you see it and different from the built-in questions. There is nothing to upload: ' +
        'Gemini works from the notes behind the built-in questions.',
      fine: 'Your key is saved in this browser only. A week test takes two requests and the IA paper five, ' +
        'and Google may use free-tier requests to improve its products.'
    }
  };

  function renderGenPanel() {
    var st = GENSTATE;
    var kind = genKind();
    $('gen').hidden = !kind;
    if (!kind) return;
    var copy = GEN_COPY[kind];
    if ($('gen-sum-text').textContent !== copy.title) {
      $('gen-sum-text').textContent = copy.title;
      $('gen-lede').innerHTML = copy.lede;
      $('key-fine').textContent = copy.fine;
    }
    $('gen').classList.toggle('is-key-only', kind === 'weeks');   // DCIT 323 needs no PDF
    $('step-book').hidden = kind === 'weeks';
    $('gen-file-warning').hidden = !st.file || kind === 'weeks';
    if (!st.reading) {
      $('book-meter').hidden = true;
      if (st.book) {
        setStatus('book-status', st.book.name + ': ' + st.book.pages + ' pages, ' +
          plural(st.book.chapters.length, 'chapter', 'chapters') + ' found.', 'ok');
      } else {
        setStatus('book-status', 'No PDF loaded yet.', '');
      }
      $('book-forget').hidden = !st.book;
      $('book-file-text').textContent = st.book ? 'Choose another PDF' : 'Choose PDF';
    }
    var help = document.querySelector('.key-help');
    if (help) help.hidden = !!st.key;
    if (st.key) {
      setStatus('key-status', 'The key ending in ' + st.key.tail + ' is saved in this browser.', 'ok');
      $('key-model-row').hidden = false;
      var sel = $('key-model');
      sel.innerHTML = '';
      var ids = st.key.models.map(function (m) { return m.id; });
      if (ids.indexOf(st.key.model) < 0) ids.unshift(st.key.model);
      ids.forEach(function (id) {
        var o = document.createElement('option');
        o.value = id; o.textContent = id;
        if (id === st.key.model) o.selected = true;
        sel.appendChild(o);
      });
      $('key-input').placeholder = 'Paste a new key to replace it';
    } else {
      if (!$('key-status').classList.contains('is-bad')) setStatus('key-status', 'No key saved.', '');
      $('key-model-row').hidden = true;
      $('key-input').placeholder = 'Paste your key';
    }
    var ready = genSetUp();
    if (kind === 'weeks') {
      $('gen-sum-status').textContent = ready ? 'Ready: ' + st.key.model : 'Add a Gemini key';
    } else {
      $('gen-sum-status').textContent = ready
        ? 'Ready: ' + plural(st.book.chapters.length, 'chapter', 'chapters') + ', ' + st.key.model
        : st.book ? 'Add a Gemini key' : st.key ? 'Load your PDF' : 'Not set up';
    }
    $('gen').classList.toggle('is-ready', ready);
  }

  function setStatus(id, text, kind) {
    var node = $(id);
    node.textContent = text;
    node.className = 'step-status' + (kind ? ' is-' + kind : '');
  }

  function readBookFile(file) {
    if (!file || GENSTATE.reading) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      setStatus('book-status', file.name + ' is not a PDF.', 'bad');
      return;
    }
    GENSTATE.reading = true;
    $('book-meter').hidden = false;
    $('book-bar').style.width = '2%';
    setStatus('book-status', 'Opening ' + file.name + '.', 'busy');
    window.KernelGen.readPdf(file, function (k, n) {
      $('book-bar').style.width = Math.round(k / n * 100) + '%';
      setStatus('book-status', 'Reading page ' + k + ' of ' + n + '.', 'busy');
    }).then(function (sum) {
      var wasReady = genReady();
      GENSTATE.reading = false;
      GENSTATE.book = sum;
      renderHome();
      if (genReady() && !wasReady) $('gen').open = false;
      toast('Found ' + plural(sum.chapters.length, 'chapter', 'chapters') + ' in your PDF.', 'ok');
    }).catch(function (e) {
      GENSTATE.reading = false;
      $('book-meter').hidden = true;
      setStatus('book-status', e.message, 'bad');
    });
  }

  /* ------------------------------------------------------------
     Session lifecycle
     ------------------------------------------------------------ */

  function findSet(id) {
    for (var i = 0; i < SETS.length; i++) if (SETS[i].id === id) return SETS[i];
    for (var j = 0; j < GEN.length; j++) if (GEN[j].id === id) return GEN[j];
    return null;
  }

  // A built-in paper and the papers generated for it form one family (base id).
  function baseOf(set) { return set.base || set.id; }

  function familyIds(baseId) {
    return [baseId].concat(GEN.filter(function (g) { return g.base === baseId; }).map(function (g) { return g.id; }));
  }

  function latestRun(baseId) {
    var best = null;
    familyIds(baseId).forEach(function (id) {
      var r = readRun(id);
      if (r && findSet(id) && (!best || (r.savedAt || 0) > (best.run.savedAt || 0))) best = { id: id, run: r };
    });
    return best;
  }

  function clearRuns(baseId) {
    familyIds(baseId).forEach(function (id) { removeKey('run:' + id); });
  }

  function buildSession(set, o) {
    var qs = o.desc.map(function (d) { return materialize(set, d); });
    var desc = o.desc.filter(function (_, i) { return !!qs[i]; });
    qs = qs.filter(Boolean);
    return {
      setId: set.id, set: set, mode: o.mode, len: o.len, study: !!o.study,
      desc: desc, questions: qs,
      answers: o.answers || [], checked: o.checked || [],
      idx: Math.min(Math.max(o.idx || 0, 0), qs.length - 1),
      elapsed: o.elapsed || 0, startedAt: Date.now(),
      finished: !!o.finished, readOnly: !!o.readOnly, retry: !!o.retry,
      res: null, dir: 0,
      limit: o.limit || limitFor(qs.length, set),
      eyebrow: o.eyebrow || (set.pick || set.picked ? eyebrowOf(set) : null)      // "Weeks 2 and 4" for Your own test
    };
  }

  function start(setId, mode, opts) {
    var set = findSet(setId);
    if (!set) return;
    opts = opts || {};
    var len = 'paper';
    var desc = opts.desc || drawSet(set, mode, len);
    clearRuns(baseOf(set));
    S = buildSession(set, {
      mode: mode, len: len, desc: desc,
      study: opts.study != null ? opts.study : $('opt-study').checked,
      retry: !!opts.retry
    });
    enterQuiz();
  }

  function resume(setId) {
    var set = findSet(setId);
    var run = readRun(setId);
    if (!set || !run) return;
    S = buildSession(set, run);
    if (!S.questions.length) { removeKey('run:' + setId); renderHome(); return; }
    enterQuiz();
  }

  function enterQuiz() {
    var set = S.set;
    showScreen('quiz', function () {
      $('quiz-set').textContent = COURSE.code + ', ' + eyebrowOf(set, S);
      $('quiz-mode').textContent = S.retry ? 'missed questions'
        : set.generated ? (set.weeks ? 'new questions from Gemini' : 'new paper from your PDF') : modeLabel(S.mode);
      $('quiz-title').textContent = set.title;
      $('quiz-score').hidden = !S.study;
      document.body.classList.toggle('is-study', S.study);
      buildStrip($('qstrip'), S.questions.length, go);
      startClock();
      renderQuestion();
      updateProgress();
    });
    save();
  }

  // A full paper gets the course's time; a shorter one (a retry, a small week) gets its share.
  function limitFor(n, set) {
    return Math.round(fmtOf(set).minutes * 60 * Math.min(1, n / fullCount(set)));
  }

  function remaining() {
    return S ? Math.max(0, S.limit - elapsedNow()) : 0;
  }

  function elapsedNow() {
    if (!S) return 0;
    if (S.finished || S.readOnly) return S.elapsed;
    return S.elapsed + (Date.now() - S.startedAt) / 1000;
  }

  function startClock() {
    if (tick) clearInterval(tick);
    S.startedAt = Date.now();
    updateClock();
    tick = setInterval(updateClock, 1000);
  }

  function stopClock() {
    if (tick) { clearInterval(tick); tick = null; }
  }

  function updateClock() {
    if (!S) return;
    var left = remaining();
    var clock = $('stat-time');
    clock.textContent = mmss(left);
    clock.setAttribute('aria-label', 'Time left ' + mmss(left));
    clock.classList.toggle('is-low', left <= 300);
    if (left <= 300 && !S.warned && left > 0) {
      S.warned = true;
      toast('Five minutes left. The paper is marked automatically at 00:00.', 'time');
    }
    if (left <= 0 && !S.finished && !S.readOnly) {
      toast('Time is up. Your paper has been marked.', 'time');
      grade(true);
    }
  }

  function grade(timeUp, confirmed) {
    if (!S || S.finished) return;
    var unanswered = 0;
    S.questions.forEach(function (q, i) { if (!hasAnswer(q, S.answers[i])) unanswered++; });
    if (!timeUp && !confirmed && unanswered) {
      ask(plural(unanswered, 'question is', 'questions are') + ' still blank and will be marked wrong.',
        'Mark the paper', function () { grade(false, true); }, 'Keep answering');
      return;
    }

    S.elapsed = Math.min(S.limit, Math.round(elapsedNow()));
    S.finished = true;
    stopClock();
    clearTimeout(saveTimer);
    removeKey('run:' + S.setId);

    var res = resultsArray();
    S.res = res;
    if (!S.set.generated) markSeen(S.set, S.desc);
    var rec = {
      id: String(Date.now()), setId: S.setId, mode: S.mode, len: S.len, study: S.study,
      retry: S.retry, date: Date.now(), elapsed: S.elapsed, limit: S.limit, timeUp: !!timeUp, desc: S.desc,
      answers: S.answers, res: res, right: res.filter(Boolean).length, n: res.length
    };
    if (S.eyebrow) rec.eyebrow = S.eyebrow;
    pushHistory(rec);
    S.recordId = rec.id;
    S.timeUp = !!timeUp;
    renderResult(true);
  }

  function openAttempt(id) {
    var rec = null;
    history().forEach(function (r) { if (r.id === id) rec = r; });
    if (!rec) return;
    var set = findSet(rec.setId);
    if (!set) return;
    stopClock();
    S = buildSession(set, {
      mode: rec.mode, len: rec.len, study: rec.study, desc: rec.desc,
      answers: rec.answers, elapsed: rec.elapsed, finished: true, readOnly: true, retry: rec.retry, eyebrow: rec.eyebrow
    });
    S.recordId = rec.id;
    S.date = rec.date;
    S.timeUp = rec.timeUp;
    S.res = resultsArray();
    renderResult(false);
  }

  function newSet() {
    if (!S) return;
    start(S.setId, S.mode, { len: S.len, study: S.study });
  }

  function retryMissed() {
    if (!S || !S.res) return;
    var missed = S.desc.filter(function (_, i) { return !S.res[i]; });
    if (!missed.length) { toast('Nothing to retry. Every answer was right.', 'ok'); return; }
    var set = S.set;
    var desc = missed.map(function (d) { return descFor(set, d.s); });
    start(S.setId, S.mode, { desc: desc, len: S.len, study: S.study, retry: true });
  }

  function leave() {
    if (S && !S.finished && !S.readOnly) save();
    showHome();
  }

  function showHome() {
    stopClock();
    S = null;
    document.body.classList.remove('is-study');
    showScreen('home', function () {
      renderHome();
    });
  }

  /* ------------------------------------------------------------
     Strip (Gantt chart of questions)
     ------------------------------------------------------------ */

  function buildStrip(box, n, onPick) {
    box.innerHTML = '';
    box.style.setProperty('--n', n);
    for (var i = 0; i < n; i++) {
      (function (i) {
        var b = el('button', 'slice');
        b.type = 'button';
        b.style.setProperty('--i', i);
        b.appendChild(el('span', 'slice-num', String(i + 1)));
        b.addEventListener('click', function () { onPick(i); });
        box.appendChild(b);
      })(i);
    }
  }

  function updateStrip() {
    if (!S) return;
    var box = $('qstrip');
    for (var i = 0; i < box.children.length; i++) {
      var b = box.children[i];
      var q = S.questions[i];
      var a = S.answers[i];
      var has = hasAnswer(q, a);
      var state = 'is-ready', label = 'not answered';
      if (has) { state = 'is-wait'; label = 'answered'; }
      if (S.study && S.checked[i]) {
        var ok = isCorrect(q, a);
        state = ok ? 'is-ok' : 'is-bad';
        label = ok ? 'correct' : 'missed';
      }
      b.className = 'slice ' + state + (i === S.idx ? ' is-run' : '') +
        (i > 0 && q.type !== S.questions[i - 1].type ? ' section-start' : '');
      b.setAttribute('aria-label', 'Question ' + (i + 1) + ', ' + label);
      if (i === S.idx) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
    }
  }

  /* ------------------------------------------------------------
     Question rendering
     ------------------------------------------------------------ */

  function renderQuestion() {
    if (!S) return;
    var q = S.questions[S.idx];
    var locked = !!(S.study && S.checked[S.idx]);

    $('q-index').textContent = 'Question ' + (S.idx + 1) + ' of ' + S.questions.length;
    var mixed = S.questions[0].type !== S.questions[S.questions.length - 1].type;
    var typeName = q.type === 'fill' ? 'Fill in the blank'
      : q.type === 'single' ? 'Multiple choice, one answer' : 'Multiple choice, two or three answers';
    var sec = sectionOf(q.type, S.set);
    $('q-type').textContent = (mixed && sec ? sec.label + ': ' : '') + typeName;
    $('q-tag').textContent = q.tag;
    setQuestionText($('q-text'), q.q);

    var isFill = q.type === 'fill';
    $('fill-form').hidden = !isFill;
    $('multi-form').hidden = isFill;
    $('hint-keys').hidden = isFill;
    if (!isFill) {
      var one = q.type === 'single';
      $('opt-hint').textContent = one ? 'Select the one correct option.' : 'Select every correct option. Two or three are right.';
      $('opt-legend').textContent = one ? 'Select the correct option' : 'Select all correct options';
    }

    var card = $('qcard');
    card.classList.remove('is-correct', 'is-wrong');
    card.classList.toggle('is-locked', locked);
    if (locked) card.classList.add(isCorrect(q, S.answers[S.idx]) ? 'is-correct' : 'is-wrong');

    if (isFill) {
      var input = $('fill-input');
      input.value = S.answers[S.idx] || '';
      input.readOnly = locked;
      if (!locked && window.matchMedia && window.matchMedia('(pointer: fine)').matches) {
        setTimeout(function () { try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); } }, 40);
      }
    } else {
      renderOptions(q, locked);
    }

    renderFeedback(q, locked);
    updateNav();

    if (!reduceMotion) {
      card.classList.remove('enter-next', 'enter-prev', 'enter-fade');
      void card.offsetWidth;
      card.classList.add(S.dir > 0 ? 'enter-next' : S.dir < 0 ? 'enter-prev' : 'enter-fade');
    }
  }

  function renderOptions(q, locked) {
    var list = $('multi-list');
    list.innerHTML = '';
    var chosen = S.answers[S.idx] || [];
    var one = q.type === 'single';         // one right option: radio buttons

    q.options.forEach(function (opt, i) {
      var letter = LETTERS[i];
      var label = el('label', 'opt');
      label.style.setProperty('--i', i);

      var cb = document.createElement('input');
      cb.type = one ? 'radio' : 'checkbox';
      if (one) cb.name = 'opt-one';
      cb.value = letter;
      cb.checked = chosen.indexOf(letter) >= 0;
      cb.disabled = locked;

      var box = el('span', one ? 'box is-radio' : 'box');
      box.setAttribute('aria-hidden', 'true');
      box.innerHTML = one ? '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="3.6"/></svg>'
        : '<svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7"/></svg>';

      label.appendChild(cb);
      label.appendChild(box);
      label.appendChild(el('span', 'opt-letter', letter));
      label.appendChild(el('span', 'opt-text', opt));

      if (locked) {
        var isKey = q.correct.indexOf(letter) >= 0;
        var picked = chosen.indexOf(letter) >= 0;
        if (picked && isKey) label.classList.add('is-right');
        else if (!picked && isKey) label.classList.add('is-missing');
        else if (picked && !isKey) label.classList.add('is-wrong');
      }
      list.appendChild(label);
    });
  }

  function renderFeedback(q, locked) {
    var fb = $('feedback');
    fb.innerHTML = '';
    if (!locked) { fb.hidden = true; return; }

    var ok = isCorrect(q, S.answers[S.idx]);
    fb.hidden = false;
    fb.className = 'feedback ' + (ok ? 'is-ok' : 'is-bad');
    fb.appendChild(el('p', 'fb-head', ok ? 'Correct' : 'Not quite'));

    if (!ok) {
      var ans = el('p', 'fb-answer');
      ans.appendChild(el('span', 'fb-label', 'Answer: '));
      ans.appendChild(el('strong', null, q.type === 'fill' ? correctText(q) : q.correct.join(', ')));
      fb.appendChild(ans);
    }
    if (q.note) fb.appendChild(el('p', 'fb-note', q.note));
  }

  function updateNav() {
    var last = S.idx === S.questions.length - 1;
    var unchecked = !!(S.study && !S.checked[S.idx]);

    $('btn-prev').disabled = S.idx === 0;
    $('btn-check').hidden = !unchecked;
    $('btn-next').querySelector('.btn-label').textContent = last ? 'Mark the paper' : 'Next question';
    $('btn-next').querySelector('use').setAttribute('href', last ? '#i-flag' : '#i-arrow-right');
    $('btn-next').classList.toggle('is-final', last);
    $('hint-action').textContent = unchecked ? 'check your answer' : last ? 'mark the paper' : 'go to the next question';
  }

  function updateProgress() {
    if (!S) return;
    var n = S.questions.length;
    var answered = 0;
    for (var i = 0; i < n; i++) if (hasAnswer(S.questions[i], S.answers[i])) answered++;
    $('progress-text').textContent = answered + ' of ' + n + ' answered';

    if (S.study) {
      var marked = 0, ok = 0;
      for (var j = 0; j < n; j++) {
        if (S.checked[j]) {
          marked++;
          if (isCorrect(S.questions[j], S.answers[j])) ok++;
        }
      }
      $('stat-score').textContent = ok + '/' + marked;
    }
    updateStrip();
  }

  function go(i) {
    if (!S) return;
    var to = Math.max(0, Math.min(S.questions.length - 1, i));
    if (to === S.idx) return;
    S.dir = to > S.idx ? 1 : -1;
    S.idx = to;
    renderQuestion();
    updateProgress();
    saveSoon();
  }

  function nextOrGrade() {
    if (!S) return;
    if (S.idx >= S.questions.length - 1) grade();
    else go(S.idx + 1);
  }

  function checkCurrent() {
    if (!S) return;
    var q = S.questions[S.idx];
    if (!hasAnswer(q, S.answers[S.idx])) {
      toast(q.type === 'fill' ? 'Type an answer first, then check it.'
        : q.type === 'single' ? 'Select an option first, then check it.' : 'Select at least one option, then check it.', 'warn');
      return;
    }
    S.checked[S.idx] = true;
    S.dir = 0;
    renderQuestion();
    var card = $('qcard');
    card.classList.remove('enter-next', 'enter-prev', 'enter-fade');
    if (!reduceMotion) {
      card.classList.remove('pulse');
      void card.offsetWidth;
      card.classList.add('pulse');
    }
    updateProgress();
    save();
    $('btn-next').focus({ preventScroll: true });
  }

  /* ------------------------------------------------------------
     Result
     ------------------------------------------------------------ */

  function resultsArray() {
    return S.questions.map(function (q, i) { return isCorrect(q, S.answers[i]); });
  }

  function renderResult(fresh) {
    var res = S.res || resultsArray();
    var n = S.questions.length;
    var right = res.filter(Boolean).length;
    var pct = n ? Math.round(right / n * 100) : 0;

    showScreen('result', function () {
      $('res-meta').textContent = COURSE.code + ', ' + eyebrowOf(S.set, S) + ', ' +
        (S.retry ? 'missed questions' : S.set.generated ? (S.set.noun || 'paper') + ' generated ' + fmtDate(S.set.createdAt) : modeLabel(S.mode)) +
        (S.study ? ', instant feedback' : '') + (S.readOnly && S.date ? '. Taken ' + fmtDate(S.date) : '');
      $('res-set').textContent = 'on ' + S.set.title;
      $('res-line').textContent =
        right + ' of ' + n + ' correct' +
        (S.timeUp ? ', marked when the ' + (S.limit === 3600 ? 'hour' : 'time') + ' ran out' : ' in ' + mmss(S.elapsed)) + '. ' +
        (pct >= 80 ? 'A strong pass.' : pct >= 60 ? 'A pass, with room to tighten up.' :
          'Below the pass mark. Go through the answers below, then retry the ones you missed.');
      $('btn-missed').hidden = right === n;
      var gscope = genKind() ? scopeFor(baseOf(S.set), S.set.weeks || S.set.chapters) : null;
      var weekly = gscope && gscope.kind === 'weeks';
      $('btn-generate').hidden = !(gscope && (weekly ? GENSTATE.key : genReady() && bookHas(gscope.chapters)));
      $('btn-generate').querySelector('.btn-label').textContent = weekly ? 'Generate new questions' : 'Generate a new paper';

      var strip = $('res-strip');
      buildStrip(strip, n, function (i) { openReviewItem(i); });
      for (var i = 0; i < strip.children.length; i++) {
        strip.children[i].className = 'slice ' + (res[i] ? 'is-ok' : 'is-bad') +
          (i > 0 && S.questions[i].type !== S.questions[i - 1].type ? ' section-start' : '');
        strip.children[i].setAttribute('aria-label', 'Question ' + (i + 1) + ', ' + (res[i] ? 'correct' : 'missed'));
      }
      strip.classList.toggle('is-drawing', fresh && !reduceMotion);

      renderBreakdown(res);
      reviewFilter = 'all';
      syncFilters();
      renderReview(res, 'all');
      countUp($('res-pct'), pct, fresh);
      if (fresh) announceResult(res, right, n, pct);
    });
  }

  function announceResult(res, right, n, pct) {
    var ids = familyIds(baseOf(S.set));
    var prev = null;
    history().some(function (h) {
      if (h.id === S.recordId || h.retry || ids.indexOf(h.setId) < 0) return false;
      prev = Math.round(h.right / h.n * 100);
      return true;
    });
    var groups = {};
    var types = fmtOf(S.set).sections.length;
    S.questions.forEach(function (q, i) {
      var key = types < 2 ? null : q.type === 'fill' ? 'fill-in answers' : 'multiple-choice answers';
      [key, q.tag ? q.tag.replace('Ch.', 'Chapter') + ' answers' : null].forEach(function (k) {
        if (!k) return;
        var g = groups[k] || (groups[k] = { label: k, got: 0, max: 0 });
        g.max++; if (res[i]) g.got++;
      });
    });
    var best = null;
    Object.keys(groups).forEach(function (k) {
      var g = groups[k];
      if (g.max < 4) return;
      if (!best || g.got / g.max > best.got / best.max) best = g;
    });
    var detail = {
      pct: pct, right: right, n: n, title: S.set.title, retry: !!S.retry, timeUp: !!S.timeUp,
      prevPct: prev, best: best, generated: !!S.set.generated
    };
    try { document.dispatchEvent(new CustomEvent('kernel:result', { detail: detail })); } catch (e) { /* old browser */ }
  }

  function countUp(node, to, animate) {
    if (!animate || reduceMotion || !window.requestAnimationFrame) { node.textContent = to + '%'; return; }
    var t0 = null, dur = 900;
    node.textContent = '0%';
    function step(t) {
      if (t0 == null) t0 = t;
      var p = Math.min(1, (t - t0) / dur);
      var eased = 1 - Math.pow(1 - p, 3);
      node.textContent = Math.round(to * eased) + '%';
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function renderBreakdown(res) {
    var box = $('res-breakdown');
    box.innerHTML = '';
    var k = 0;

    function row(label, got, max) {
      var r = el('div', 'bd-row');
      r.style.setProperty('--i', k++);
      r.appendChild(el('span', 'bd-label', label));
      var bar = el('span', 'bd-bar');
      var fill = document.createElement('i');
      var ratio = max ? got / max : 0;
      fill.style.setProperty('--w', ratio);
      if (ratio < 0.6) fill.className = 'is-bad';
      bar.appendChild(fill);
      r.appendChild(bar);
      r.appendChild(el('span', 'bd-val', got + ' of ' + max));
      box.appendChild(r);
    }

    function tally(test) {
      var got = 0, max = 0;
      S.questions.forEach(function (q, i) {
        if (!test(q)) return;
        max++;
        if (res[i]) got++;
      });
      return { got: got, max: max };
    }

    // by question type, when the course has more than one; then by chapter or week
    if (fmtOf(S.set).sections.length > 1) {
      var f = tally(function (q) { return q.type === 'fill'; });
      var m = tally(function (q) { return q.type === 'multi'; });
      if (f.max) row('Fill in the blank', f.got, f.max);
      if (m.max) row('Select all that apply', m.got, m.max);
    }

    var tags = [];
    S.questions.forEach(function (q) { if (tags.indexOf(q.tag) < 0) tags.push(q.tag); });
    if (tags.length > 1) {
      tags.sort(function (a, b) { return chOfTag(a) - chOfTag(b) || (a < b ? -1 : 1); }).forEach(function (t) {
        var x = tally(function (q) { return q.tag === t; });
        row(t.replace('Ch.', 'Chapter'), x.got, x.max);
      });
    }
  }

  // Answer as shown on a collapsed review row: multi-select spells out the options.
  function keyLines(q) {
    if (q.type === 'fill') return [correctText(q)];
    return q.correct.map(function (L) { return L + '. ' + q.options[LETTERS.indexOf(L)]; });
  }

  function renderReview(res, filter) {
    var wrap = $('review');
    wrap.innerHTML = '';
    var shown = 0;

    S.questions.forEach(function (q, i) {
      var ok = res[i];
      if (filter === 'wrong' && ok) return;

      var d = document.createElement('details');
      d.className = 'rev ' + (ok ? 'is-ok' : 'is-bad');
      d.id = 'rev-' + i;
      d.style.setProperty('--i', Math.min(shown, 12));
      shown++;

      var sum = document.createElement('summary');
      sum.appendChild(el('span', 'rev-num', String(i + 1)));

      var main = el('span', 'rev-main');
      main.appendChild(el('span', 'rev-q', q.q.replace(/\s+/g, ' ')));

      var key = el('span', 'rev-key');
      key.appendChild(el('span', 'rev-key-label', 'Answer'));
      var vals = el('span', 'rev-key-vals');
      keyLines(q).forEach(function (line) { vals.appendChild(el('span', 'rev-key-val', line)); });
      key.appendChild(vals);
      main.appendChild(key);

      if (!ok) {
        var mine = el('span', 'rev-key rev-mine');
        mine.appendChild(el('span', 'rev-key-label', 'Yours'));
        var has = hasAnswer(q, S.answers[i]);
        mine.appendChild(el('span', has ? 'rev-key-val' : 'rev-key-val is-empty', answerText(q, S.answers[i])));
        main.appendChild(mine);
      }
      sum.appendChild(main);
      var state = el('span', 'rev-state');
      state.appendChild(iconEl(ok ? 'circle-check' : 'circle-x'));
      state.appendChild(el('span', null, ok ? 'Correct' : 'Missed'));
      sum.appendChild(state);
      d.appendChild(sum);

      var body = el('div', 'rev-body');
      if (q.type === 'multi') body.appendChild(optionReview(q, S.answers[i]));
      if (q.note) body.appendChild(el('p', 'rev-note', q.note));
      if (!body.children.length) body.appendChild(el('p', 'rev-note', 'No further notes.'));
      d.appendChild(body);
      wrap.appendChild(d);
    });

    if (!shown) wrap.appendChild(el('p', 'empty-note', 'Nothing missed. Every answer was right.'));
  }

  function optionReview(q, ans) {
    var list = el('ul', 'rev-opts');
    var picked = ans || [];
    q.options.forEach(function (opt, i) {
      var L = LETTERS[i];
      var key = q.correct.indexOf(L) >= 0;
      var mine = picked.indexOf(L) >= 0;
      var cls = 'rev-opt';
      if (key) cls += ' is-key';
      if (mine && !key) cls += ' is-wrong';
      var li = el('li', cls);
      li.appendChild(el('span', 'opt-letter', L));
      li.appendChild(el('span', 'rev-opt-text', opt));
      var flag = key && mine ? 'You picked this, correct' : key ? 'Correct, you missed it' : mine ? 'You picked this, wrong' : '';
      if (flag) li.appendChild(el('span', 'rev-flag', flag));
      list.appendChild(li);
    });
    return list;
  }

  function openReviewItem(i) {
    if (reviewFilter === 'wrong' && S.res[i]) {
      reviewFilter = 'all';
      syncFilters();
      renderReview(S.res, 'all');
    }
    var d = $('rev-' + i);
    if (!d) return;
    d.open = true;
    d.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    d.classList.remove('flash');
    void d.offsetWidth;
    d.classList.add('flash');
    var s = d.querySelector('summary');
    if (s) s.focus({ preventScroll: true });
  }

  function syncFilters() {
    var btns = $('res-filters').querySelectorAll('.chip-btn');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-filter') === reviewFilter;
      btns[i].classList.toggle('is-on', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  /* ------------------------------------------------------------
     In-page confirmation (browser confirm() is blocked in sandboxed frames)
     ------------------------------------------------------------ */

  var askCb = null;
  function ask(msg, okLabel, onOk, cancelLabel) {
    var d = $('ask');
    $('ask-msg').textContent = msg;
    $('ask-ok').textContent = okLabel;
    $('ask-cancel').textContent = cancelLabel || 'Cancel';
    askCb = onOk;
    try { d.showModal(); } catch (e) { d.setAttribute('open', ''); }
    $('ask-cancel').focus();
  }
  function closeAsk() {
    var d = $('ask');
    try { d.close(); } catch (e) { d.removeAttribute('open'); }
  }
  $('ask-cancel').addEventListener('click', function () { askCb = null; closeAsk(); });
  $('ask-ok').addEventListener('click', function () {
    var cb = askCb; askCb = null; closeAsk();
    if (cb) cb();
  });
  $('ask').addEventListener('cancel', function () { askCb = null; });

  /* ------------------------------------------------------------
     Notifications
     A card that drops in under the top bar: an icon for the kind of news, the first part of
     the message in bold with the rest below it, and a bar along its foot that runs down while
     it stays up. toast('Key saved. Using gemini-flash-latest.', 'ok') shows "Key saved" over
     "Using gemini-flash-latest." The message splits at its first ". " or ": ".
     ------------------------------------------------------------ */

  var TOAST_ICON = {
    ok: 'circle-check', gen: 'sparkles', warn: 'triangle-alert', time: 'timer',
    key: 'key-round', update: 'refresh-cw', info: 'info'
  };
  var toastTimer = null;

  function toastParts(msg) {
    var s = String(msg == null ? '' : msg).trim();
    var m = /[.:]\s/.exec(s);
    if (!m || m.index > 48) return { title: s.replace(/\.$/, ''), text: '' };
    var rest = s.slice(m.index + 2).trim();
    return { title: s.slice(0, m.index), text: rest.charAt(0).toUpperCase() + rest.slice(1) };
  }

  function toast(msg, kind) {
    var t = $('toast');
    var m = toastParts(msg);
    kind = TOAST_ICON[kind] ? kind : 'info';
    t.setAttribute('data-kind', kind);
    t.innerHTML = '';
    var icon = el('span', 'toast-icon');
    icon.appendChild(iconEl(TOAST_ICON[kind]));
    t.appendChild(icon);
    var body = el('span', 'toast-body');
    body.appendChild(el('strong', 'toast-title', m.title));
    if (m.text) body.appendChild(el('span', 'toast-text', m.text));
    t.appendChild(body);
    t.appendChild(el('span', 'toast-time'));
    // long enough to read: about 60 ms a character, from 3 to 7 seconds
    var ms = Math.max(3000, Math.min(7000, 1600 + (m.title.length + m.text.length) * 60));
    t.style.setProperty('--toast-ms', ms + 'ms');
    var bar = document.querySelector('.topbar');
    t.style.top = Math.max(0, bar ? bar.getBoundingClientRect().bottom : 0) + 12 + 'px';
    if (!t.classList.contains('is-on')) { void t.offsetWidth; t.classList.add('is-on'); }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('is-on'); }, ms);
  }

  /* ------------------------------------------------------------
     Events
     ------------------------------------------------------------ */

  $('sets').addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('button') : null;
    if (!btn) return;
    var card = btn.closest('.paper');
    if (!card) return;
    var base = card.getAttribute('data-set');
    if (btn.hasAttribute('data-resume-set')) { resume(btn.getAttribute('data-resume-set')); return; }
    if (btn.hasAttribute('data-generate')) { generateFor(base); return; }
    var target = btn.getAttribute('data-start-set') || base;
    var mode = btn.getAttribute('data-start') || (btn.hasAttribute('data-start-set') ? 'full' : null);
    if (!mode || !findSet(target)) return;
    var fam = latestRun(base);
    if (fam) {
      ask('Your unfinished attempt on ' + findSet(fam.id).title + ' will be discarded.',
        'Discard and start', function () { start(target, mode); }, 'Keep it');
      return;
    }
    start(target, mode);
  });

  $('scope-bar').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-scope]') : null;
    if (!b) return;
    if (b.getAttribute('data-scope') === 'reset') setScope(null);
    else openScope();
  });
  $('scope-picker').addEventListener('change', scopeDiff);
  $('scope-cancel').addEventListener('click', function () { $('scope-dialog').close(); });
  $('scope-reset').addEventListener('click', function () {
    Array.prototype.forEach.call($('scope-picker').querySelectorAll('input[data-scope-ch]'), function (x) {
      x.checked = CLASS_SCOPE.indexOf(+x.value) >= 0;
    });
    scopeDiff();
  });
  $('scope-save').addEventListener('click', function () {
    var picked = pickedScope();
    if (!picked.length) return;
    $('scope-dialog').close();
    setScope(picked);
  });

  $('sets').addEventListener('change', function (e) {
    var cb = e.target;
    if (cb && cb.hasAttribute && cb.hasAttribute('data-pick')) {        // "Your own test": the weeks
      var card = cb.closest('.paper');
      var pset = card && findSet(card.getAttribute('data-set'));
      if (!pset) return;
      var ns = [];
      Array.prototype.forEach.call(card.querySelectorAll('input[data-pick]'), function (x) { if (x.checked) ns.push(+x.value); });
      var extra = {};
      extra['pick:' + pset.id] = ns;
      savePrefs(extra);
      var fresh = pickCard(pset, SETS.indexOf(pset));
      card.parentNode.replaceChild(fresh, card);
      var again = fresh.querySelector('input[data-pick="' + cb.value + '"]');
      if (again) again.focus();
      return;
    }
    if (!cb || !cb.hasAttribute || !cb.hasAttribute('data-ch')) return;
    var picked = [];
    Array.prototype.forEach.call($('sets').querySelectorAll('input[data-ch]'), function (x) {
      if (x.checked) picked.push(+x.value);
    });
    if (picked.length > 4) {
      cb.checked = false;
      toast('Pick up to four chapters for one paper.', 'warn');
      return;
    }
    savePrefs({ custom: picked });
    var card = $('paper-custom');
    var gen = card && card.querySelector('[data-generate]');
    if (gen) {
      gen.disabled = !picked.length;
      gen.querySelector('.btn-label').textContent = picked.length
        ? 'Generate a paper from ' + (picked.length === 1 ? 'chapter ' + picked[0] : plural(picked.length, 'chapter', 'chapters'))
        : 'Generate a paper';
    }
  });

  // ---- setup panel ----
  $('book-file').addEventListener('change', function () {
    readBookFile(this.files && this.files[0]);
    this.value = '';
  });
  ['dragenter', 'dragover'].forEach(function (ev) {
    $('book-drop').addEventListener(ev, function (e) { e.preventDefault(); this.classList.add('is-over'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    $('book-drop').addEventListener(ev, function (e) { e.preventDefault(); this.classList.remove('is-over'); });
  });
  $('book-drop').addEventListener('drop', function (e) {
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    readBookFile(f);
  });
  $('book-forget').addEventListener('click', function () {
    ask('The chapter text read from your PDF will be removed from this browser. Generated papers stay.',
      'Remove PDF', function () {
        window.KernelGen.forgetBook().then(function () { GENSTATE.book = null; renderHome(); });
      }, 'Keep it');
  });

  $('key-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var v = $('key-input').value.trim();
    if (!v) { setStatus('key-status', 'Paste your key first.', 'bad'); return; }
    setStatus('key-status', 'Checking the key with Gemini.', 'busy');
    $('key-save').disabled = true;
    window.KernelGen.saveKey(v).then(function (info) {
      var wasReady = genSetUp();
      GENSTATE.key = info;
      $('key-input').value = '';
      renderHome();
      if (genSetUp() && !wasReady) $('gen').open = false;
      toast('Key saved. Using ' + info.model + '.', 'ok');
    }).catch(function (err) {
      setStatus('key-status', err.message, 'bad');
    }).then(function () { $('key-save').disabled = false; });
  });
  $('key-model').addEventListener('change', function () {
    window.KernelGen.setModel(this.value);
    GENSTATE.key = window.KernelGen.keyInfo();
    renderGenPanel();
  });
  $('key-forget').addEventListener('click', function () {
    ask('Your Gemini API key will be removed from this browser.', 'Remove key', function () {
      window.KernelGen.forgetKey();
      GENSTATE.key = null;
      renderHome();
    }, 'Keep it');
  });

  // ---- generation dialog ----
  $('gen-d-cancel').addEventListener('click', function () {
    if (GENSTATE.busy && genAbort) { genAbort.abort(); return; }
    closeGenDialog();
  });
  $('gen-d-retry').addEventListener('click', function () {
    if (genScope && !GENSTATE.busy) runGeneration(genScope);
  });
  $('gen-d-setup').addEventListener('click', function () {
    closeGenDialog();
    openSetup();
  });
  $('gen-dialog').addEventListener('cancel', function (e) {
    if (GENSTATE.busy) { e.preventDefault(); if (genAbort) genAbort.abort(); }
  });
  $('btn-generate').addEventListener('click', function () {
    if (S) generateFor(baseOf(S.set), S.set.weeks || S.set.chapters);
  });

  $('hero-gantt').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-goto]') : null;
    if (!b) return;
    var card = $('paper-' + b.getAttribute('data-goto'));
    if (!card) return;
    card.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    card.classList.remove('flash');
    void card.offsetWidth;
    card.classList.add('flash');
  });

  $('history-list').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-attempt]') : null;
    if (b) openAttempt(b.getAttribute('data-attempt'));
  });

  $('btn-clear-history').addEventListener('click', function () {
    // each course keeps its own history: clear only the one on screen
    ask('All past attempts on ' + COURSE.code + ' will be deleted from this browser. This cannot be undone.',
      'Clear history', function () { removeKey(histKey()); renderHome(); }, 'Keep them');
  });

  $('opt-study').addEventListener('change', savePrefs);

  $('brand').addEventListener('click', function () { if (current === 'quiz') leave(); else showHome(); });
  $('btn-leave').addEventListener('click', leave);
  $('btn-prev').addEventListener('click', function () { if (S && S.idx > 0) go(S.idx - 1); });
  $('btn-next').addEventListener('click', nextOrGrade);
  $('btn-check').addEventListener('click', checkCurrent);
  $('btn-again').addEventListener('click', newSet);
  $('btn-missed').addEventListener('click', retryMissed);
  $('btn-home').addEventListener('click', showHome);

  $('fill-input').addEventListener('input', function () {
    if (!S) return;
    S.answers[S.idx] = this.value;
    updateProgress();
    saveSoon();
  });

  $('fill-form').addEventListener('submit', function (e) { e.preventDefault(); });

  $('fill-input').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!S) return;
    if (S.study && !S.checked[S.idx]) checkCurrent();
    else nextOrGrade();
  });

  $('multi-list').addEventListener('change', function (e) {
    if (!S) return;
    var cb = e.target;
    if (!cb || (cb.type !== 'checkbox' && cb.type !== 'radio')) return;
    if (cb.type === 'radio') {
      S.answers[S.idx] = cb.checked ? [cb.value] : [];
    } else {
      var arr = (S.answers[S.idx] || []).slice();
      var at = arr.indexOf(cb.value);
      if (cb.checked && at < 0) arr.push(cb.value);
      if (!cb.checked && at >= 0) arr.splice(at, 1);
      S.answers[S.idx] = arr.sort();
    }
    updateProgress();
    saveSoon();
  });

  $('courses').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-course]') : null;
    if (b) setCourse(b.getAttribute('data-course'));
  });

  $('res-filters').addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('.chip-btn') : null;
    if (!btn || !S) return;
    reviewFilter = btn.getAttribute('data-filter');
    syncFilters();
    renderReview(S.res, reviewFilter);
  });

  document.addEventListener('keydown', function (e) {
    if (!S || current !== 'quiz' || $('ask').open || $('gen-dialog').open) return;
    var t = e.target;
    if (t && (t.tagName === 'INPUT' && t.type === 'text' || t.tagName === 'TEXTAREA')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(S.idx + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(S.idx - 1); }
    else if (e.key === 'Enter' && t && t.tagName !== 'BUTTON') {
      e.preventDefault();
      if (S.study && !S.checked[S.idx]) checkCurrent();
      else nextOrGrade();
    }
    // A to E picks an option (or toggles one, where two or three are right)
    else if (/^[a-e]$/i.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      var q = S.questions[S.idx];
      if (q.type === 'fill' || S.readOnly || S.finished || (S.study && S.checked[S.idx])) return;
      var input = $('multi-list').querySelectorAll('input')[LETTERS.indexOf(e.key.toUpperCase())];
      if (!input) return;
      e.preventDefault();
      input.checked = input.type === 'radio' ? true : !input.checked;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      try { input.focus({ preventScroll: true }); } catch (x) { input.focus(); }
    }
  });

  window.addEventListener('beforeunload', function () { if (S && !S.finished && !S.readOnly) save(); });

  /* ------------------------------------------------------------
     Boot
     ------------------------------------------------------------ */

  window.KernelApp = { toast,
    goHome: function () { if (current === 'quiz') leave(); else showHome(); },
    screen: function () { return current; },
    scope: function () { if (current === 'home' && COURSE.scope) openScope(); },
    course: courseInfo,
    courses: function () { return COURSES.map(function (c) { return { id: c.id, code: c.code, name: c.name }; }); },
    setCourse: function (id) { if (current === 'home') setCourse(id); }
  };

  // ?course=dcit323 opens that course (and remembers it); otherwise the last one used
  applyPrefs();
  var asked = /[?&]course=([\w-]+)/.exec(location.search);
  var startCourse = asked && courseById(asked[1]) ? asked[1] : prefs().course;
  useCourse(startCourse);
  if (asked && courseById(asked[1])) savePrefs({ course: COURSE.id });
  renderHeroGantt();
  renderHome();
  onNewDay();
  if (window.KernelGen) {
    window.KernelGen.status().then(function (st) {
      GENSTATE.book = st.book;
      GENSTATE.key = st.key;
      GENSTATE.file = st.fileProtocol;
      return window.KernelGen.listPapers();
    }).then(function (papers) {
      GEN = papers.map(genSetFromPaper);
      $('gen').open = genOpenAtStart();
      if (current === 'home') renderHome();
    }).catch(function () { renderGenPanel(); });
  }
  document.body.setAttribute('data-screen', 'home');
  // in the installed app the launch screen plays first: the chart draws itself as it lifts
  var launch = window.KernelLaunch;
  (launch && launch.active ? launch.lifting : Promise.resolve()).then(function () {
    requestAnimationFrame(function () {
      document.body.classList.add('is-ready');
      // the chart draws itself once per visit, not every time home is shown again
      setTimeout(function () { document.body.classList.add('gantt-played'); }, 2200);
    });
  });
})();
