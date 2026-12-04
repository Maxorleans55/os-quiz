/* ============================================================
   Kernel / Exam — quiz engine
   ============================================================ */
(function () {
  'use strict';

  var SETS = window.QUIZ_SETS || [];
  var STORE = 'kernel-exam/v1';
  var LETTERS = 'ABCDEFGH';

  var $ = function (id) { return document.getElementById(id); };

  var S = null;            // active session
  var tick = null;         // clock interval
  var saveTimer = null;    // debounce for localStorage
  var reviewFilter = 'all';

  /* ------------------------------------------------------------
     Text helpers
     ------------------------------------------------------------ */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function norm(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .replace(/[\u2018\u2019\u02bc]/g, '')
      .replace(/[\/\\\-\u2013\u2014_]/g, ' ')
      .replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^the /, '');
  }

  function squeeze(s) {
    return norm(s).replace(/\s+/g, '');
  }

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

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function setQuestionText(node, text) {
    node.innerHTML = esc(text)
      .replace(/_{3,}/g, '<span class="blank" aria-hidden="true"></span><span class="sr-only">blank</span>');
  }

  /* ------------------------------------------------------------
     Question model
     ------------------------------------------------------------ */

  function modeLabel(mode) {
    if (mode === 'fill') return 'Fill-in only';
    if (mode === 'multi') return 'Multiple selection';
    return 'Full exam';
  }

  function countFor(set, mode) {
    return (mode !== 'multi' ? set.fill.length : 0) + (mode !== 'fill' ? set.multi.length : 0);
  }

  function tagFor(setId, type, i) {
    if (setId !== 'ch1-3') return 'Ch. 6';
    if (type === 'fill') return i <= 13 ? 'Ch. 1' : i <= 26 ? 'Ch. 2' : 'Ch. 3';
    return i <= 6 ? 'Ch. 1' : i <= 12 ? 'Ch. 2' : 'Ch. 3';
  }

  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function buildQuestions(set, mode, shuffled) {
    var out = [];
    if (mode !== 'multi') {
      set.fill.forEach(function (q, i) {
        out.push({
          type: 'fill',
          id: 'fill:' + i,
          q: q.q,
          a: q.a,
          d: q.d,
          note: q.note,
          tag: tagFor(set.id, 'fill', i)
        });
      });
    }
    if (mode !== 'fill') {
      set.multi.forEach(function (q, i) {
        out.push({
          type: 'multi',
          id: 'multi:' + i,
          q: q.q,
          options: q.options,
          correct: q.correct,
          note: q.note,
          tag: tagFor(set.id, 'multi', i)
        });
      });
    }
    return shuffled ? shuffle(out) : out;
  }

  function hasAnswer(q, a) {
    if (q.type === 'fill') return !!(a && String(a).trim());
    return !!(a && a.length);
  }

  function isCorrect(q, ans) {
    if (q.type === 'fill') return answerMatches(q.a, ans);
    var given = (ans || []).slice().sort().join('');
    var key = q.correct.slice().sort().join('');
    return given === key;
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
    if (!hasAnswer(q, ans)) return '—';
    if (q.type === 'fill') return String(ans);
    return ans.slice().sort().join(', ');
  }

  /* ------------------------------------------------------------
     Persistence
     ------------------------------------------------------------ */

  function keyFor(setId, mode) { return STORE + ':' + setId + ':' + mode; }

  function readSaved(setId, mode) {
    try {
      return JSON.parse(localStorage.getItem(keyFor(setId, mode)) || 'null');
    } catch (e) {
      return null;
    }
  }

  function save() {
    if (!S) return;
    var data = {
      ids: S.questions.map(function (q) { return q.id; }),
      answers: S.answers,
      checked: S.checked,
      idx: S.idx,
      elapsed: S.finished ? S.elapsed : Math.round(elapsedNow()),
      finished: S.finished,
      study: S.study,
      shuffle: S.shuffle
    };
    try {
      localStorage.setItem(keyFor(S.setId, S.mode), JSON.stringify(data));
    } catch (e) { /* storage may be unavailable */ }
  }

  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 400);
  }

  function clearSaved(setId, mode) {
    try { localStorage.removeItem(keyFor(setId, mode)); } catch (e) { /* ignore */ }
  }

  function resumeNote(setId) {
    var modes = ['full', 'fill', 'multi'];
    for (var i = 0; i < modes.length; i++) {
      var saved = readSaved(setId, modes[i]);
      if (!saved || !saved.ids || !saved.ids.length) continue;
      if (saved.finished) return 'Last attempt graded — start fresh';
      var n = 0;
      (saved.answers || []).forEach(function (a) {
        if (a && (typeof a === 'string' ? a.trim() : a.length)) n++;
      });
      if (n) return 'Resume · ' + n + ' of ' + saved.ids.length + ' answered';
    }
    return null;
  }

  /* ------------------------------------------------------------
     Screen + rail
     ------------------------------------------------------------ */

  function showScreen(name) {
    ['home', 'quiz', 'result'].forEach(function (n) {
      $('screen-' + n).hidden = n !== name;
    });
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  }

  function railLog(lines) {
    var box = $('rail-log');
    box.innerHTML = '';
    lines.forEach(function (l) {
      var d = el('div', 'log-line' + (l.cmd ? ' is-cmd' : ''));
      if (l.tag) {
        d.appendChild(el('span', 'log-tag' + (l.warn ? ' warn' : ''), '[' + l.tag + ']'));
      }
      d.appendChild(document.createTextNode(l.text));
      box.appendChild(d);
    });
  }

  function homeLog() {
    railLog([
      { cmd: true, text: '$ exam --list' },
      { tag: 'ok', text: SETS.length + ' sets · ' + SETS.reduce(function (n, s) { return n + countFor(s, 'full'); }, 0) + ' items' },
      { tag: 'ok', text: 'answer key sealed' },
      { text: 'select a paper to begin.' }
    ]);
  }

  /* ------------------------------------------------------------
     Home
     ------------------------------------------------------------ */

  function renderHome() {
    var wrap = $('sets');
    wrap.innerHTML = '';

    SETS.forEach(function (set, i) {
      var card = el('article', 'set-card');
      card.setAttribute('data-set', set.id);
      card.setAttribute('data-num', pad(i + 1));

      card.appendChild(el('p', 'set-eyebrow', set.eyebrow));
      card.appendChild(el('h2', 'set-title', set.title));
      card.appendChild(el('p', 'set-blurb', set.blurb));

      var meta = el('ul', 'set-meta');
      meta.appendChild(el('li', null, set.fill.length + ' fill-in'));
      meta.appendChild(el('li', null, set.multi.length + ' multi-select'));
      meta.appendChild(el('li', null, Math.round(countFor(set, 'full') * 0.75) + ' min'));
      card.appendChild(meta);

      var note = resumeNote(set.id);
      if (note) card.appendChild(el('p', 'set-resume', note));

      var actions = el('div', 'set-actions');

      var primary = el('button', 'btn', 'Full exam · ' + countFor(set, 'full'));
      primary.type = 'button';
      primary.setAttribute('data-start', 'full');
      actions.appendChild(primary);

      var row = el('div', 'set-actions-row');
      [['fill', 'Fill-in · ' + set.fill.length], ['multi', 'Multi · ' + set.multi.length]]
        .forEach(function (pair) {
          var b = el('button', 'btn ghost sm', pair[1]);
          b.type = 'button';
          b.setAttribute('data-start', pair[0]);
          row.appendChild(b);
        });
      actions.appendChild(row);

      card.appendChild(actions);
      wrap.appendChild(card);
    });
  }

  /* ------------------------------------------------------------
     Session lifecycle
     ------------------------------------------------------------ */

  function findSet(id) {
    for (var i = 0; i < SETS.length; i++) if (SETS[i].id === id) return SETS[i];
    return null;
  }

  function start(setId, mode, opts) {
    var set = findSet(setId);
    if (!set) return;
    opts = opts || {};

    var study = opts.study != null ? !!opts.study : $('opt-study').checked;
    var shuf = opts.shuffle != null ? !!opts.shuffle : $('opt-shuffle').checked;

    var saved = readSaved(setId, mode);
    var qs, answers = [], checked = [], idx = 0, elapsed = 0;

    var restorable = saved && !saved.finished && Array.isArray(saved.ids) &&
      saved.ids.length === countFor(set, mode);

    if (restorable) {
      var base = buildQuestions(set, mode, false);
      var map = {};
      base.forEach(function (q) { map[q.id] = q; });
      qs = saved.ids.map(function (id) { return map[id]; }).filter(Boolean);
      if (qs.length !== base.length) qs = base;
      answers = Array.isArray(saved.answers) ? saved.answers : [];
      checked = Array.isArray(saved.checked) ? saved.checked : [];
      idx = Math.min(Math.max(saved.idx || 0, 0), qs.length - 1);
      elapsed = saved.elapsed || 0;
      if (typeof saved.study === 'boolean') study = saved.study;
      shuf = !!saved.shuffle;
    } else {
      qs = buildQuestions(set, mode, shuf);
    }

    S = {
      setId: setId,
      mode: mode,
      set: set,
      study: study,
      shuffle: shuf,
      questions: qs,
      answers: answers,
      checked: checked,
      idx: idx,
      elapsed: elapsed,
      finished: false,
      startedAt: Date.now()
    };

    $('opt-study').checked = study;
    $('opt-shuffle').checked = shuf;

    showScreen('quiz');
    $('qgrid-wrap').hidden = false;
    $('btn-restart').hidden = false;

    $('quiz-set').textContent = set.eyebrow;
    $('quiz-mode').textContent = modeLabel(mode);
    $('quiz-title').textContent = set.title;
    $('stat-score-label').textContent = study ? 'Marked' : 'Score';
    $('stat-score').textContent = '—';

    buildGrid();
    startClock();
    renderQuestion();
    updateProgress();
    updateGrid();

    railLog([
      { cmd: true, text: '$ exam --start ' + setId },
      { tag: 'ok', text: qs.length + ' questions loaded' },
      { tag: 'ok', text: 'mode: ' + mode },
      { tag: 'ok', text: 'timer running' }
    ]);

    save();
  }

  function elapsedNow() {
    if (!S) return 0;
    return S.elapsed + (Date.now() - S.startedAt) / 1000;
  }

  function startClock() {
    if (tick) clearInterval(tick);
    S.startedAt = Date.now();
    updateClock();
    tick = setInterval(updateClock, 1000);
  }

  function updateClock() {
    if (!S) return;
    $('stat-time').textContent = mmss(elapsedNow());
  }

  function grade() {
    if (!S) return;
    S.elapsed = Math.round(elapsedNow());
    S.finished = true;
    if (tick) { clearInterval(tick); tick = null; }
    save();
    renderResult();
  }

  function retake() {
    if (!S) return;
    var setId = S.setId, mode = S.mode, study = S.study, shuf = S.shuffle;
    clearSaved(setId, mode);
    start(setId, mode, { study: study, shuffle: shuf });
  }

  function restart() {
    if (!S) return;
    if (!window.confirm('Discard this attempt and start over?')) return;
    retake();
  }

  function showHome() {
    if (tick) { clearInterval(tick); tick = null; }
    S = null;
    showScreen('home');
    $('qgrid-wrap').hidden = true;
    $('btn-restart').hidden = true;
    homeLog();
    renderHome();
  }

  /* ------------------------------------------------------------
     Question rendering
     ------------------------------------------------------------ */

  function renderQuestion() {
    if (!S) return;
    var q = S.questions[S.idx];
    var n = S.questions.length;
    var locked = !!(S.study && S.checked[S.idx]);

    $('q-index').textContent = 'Q ' + pad(S.idx + 1);
    $('q-type').textContent = q.type === 'fill' ? 'Fill in the blank' : 'Multiple selection';
    $('q-tag').textContent = q.tag;
    setQuestionText($('q-text'), q.q);

    var isFill = q.type === 'fill';
    $('fill-form').hidden = !isFill;
    $('multi-form').hidden = isFill;

    if (isFill) {
      var input = $('fill-input');
      input.value = S.answers[S.idx] || '';
      input.readOnly = locked;
      if (!locked && window.matchMedia && window.matchMedia('(pointer: fine)').matches) {
        setTimeout(function () { try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); } }, 30);
      }
    } else {
      renderOptions(q, locked);
    }

    renderFeedback(q, locked);
    updateNav();

    var card = $('qcard');
    card.style.animation = 'none';
    void card.offsetWidth;
    card.style.animation = '';
  }

  function renderOptions(q, locked) {
    var list = $('multi-list');
    list.innerHTML = '';
    var chosen = S.answers[S.idx] || [];

    q.options.forEach(function (opt, i) {
      var letter = LETTERS[i];
      var label = el('label', 'opt');

      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = letter;
      cb.checked = chosen.indexOf(letter) >= 0;
      cb.disabled = locked;

      var box = el('span', 'box');
      box.setAttribute('aria-hidden', 'true');
      var ltr = el('span', 'opt-letter', letter);
      var txt = el('span', 'opt-text', opt);

      label.appendChild(cb);
      label.appendChild(box);
      label.appendChild(ltr);
      label.appendChild(txt);

      if (locked) {
        var isKey = q.correct.indexOf(letter) >= 0;
        var picked = chosen.indexOf(letter) >= 0;
        if (picked && isKey) label.className += ' is-right';
        else if (!picked && isKey) label.className += ' is-missing';
        else if (picked && !isKey) label.className += ' is-wrong';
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

    fb.appendChild(el('p', 'fb-head', ok ? '✓ Correct' : '✗ Not quite'));

    if (!ok) {
      var ans = el('p', 'fb-answer');
      ans.appendChild(el('span', 'fb-label', 'Answer'));
      ans.appendChild(el('strong', null, correctText(q)));
      fb.appendChild(ans);
    }

    if (q.note) fb.appendChild(el('p', 'fb-note', q.note));
  }

  function updateNav() {
    var last = S.idx === S.questions.length - 1;
    var unchecked = !!(S.study && !S.checked[S.idx]);

    $('btn-prev').disabled = S.idx === 0;
    $('btn-check').hidden = !unchecked;
    $('btn-next').textContent = last ? 'Grade exam' : 'Next →';
    $('btn-next').classList.toggle('red', last);
    $('hint-action').textContent = unchecked ? 'check' : last ? 'grade' : 'continue';
  }

  function buildGrid() {
    var g = $('qgrid');
    g.innerHTML = '';
    S.questions.forEach(function (q, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'qbtn';
      b.textContent = pad(i + 1);
      b.addEventListener('click', function () { go(i); });
      g.appendChild(b);
    });
  }

  function updateGrid() {
    if (!S) return;
    var g = $('qgrid');
    for (var i = 0; i < g.children.length; i++) {
      var b = g.children[i];
      var q = S.questions[i];
      var a = S.answers[i];
      var has = hasAnswer(q, a);
      var cls = 'qbtn';
      if (has) cls += ' is-answered';
      if (S.study && S.checked[i]) cls += isCorrect(q, a) ? ' is-ok' : ' is-bad';
      if (i === S.idx) cls += ' is-current';
      b.className = cls;

      var state = has ? 'answered' : 'unanswered';
      if (S.study && S.checked[i]) state = isCorrect(q, a) ? 'correct' : 'incorrect';
      b.setAttribute('aria-label', 'Question ' + (i + 1) + ', ' + state);
      if (i === S.idx) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    }
  }

  function updateProgress() {
    if (!S) return;
    var n = S.questions.length;
    var answered = 0;
    for (var i = 0; i < n; i++) if (hasAnswer(S.questions[i], S.answers[i])) answered++;

    $('progress-bar').style.width = ((S.idx + 1) / n * 100) + '%';
    $('progress-text').textContent =
      'Question ' + (S.idx + 1) + ' of ' + n + ' · ' + answered + ' answered';

    if (S.study) {
      var marked = 0, ok = 0;
      for (var j = 0; j < n; j++) {
        if (S.checked[j]) {
          marked++;
          if (isCorrect(S.questions[j], S.answers[j])) ok++;
        }
      }
      $('stat-score').textContent = marked ? ok + '/' + marked : '—';
    }
  }

  function go(i) {
    if (!S) return;
    S.idx = Math.max(0, Math.min(S.questions.length - 1, i));
    renderQuestion();
    updateProgress();
    updateGrid();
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
      toast('Write an answer first — there is nothing to check.');
      return;
    }
    S.checked[S.idx] = true;
    renderQuestion();
    updateProgress();
    updateGrid();
    save();
  }

  /* ------------------------------------------------------------
     Result
     ------------------------------------------------------------ */

  function resultsArray() {
    return S.questions.map(function (q, i) { return isCorrect(q, S.answers[i]); });
  }

  function renderResult() {
    if (!S) return;
    showScreen('result');
    $('qgrid-wrap').hidden = true;
    $('btn-restart').hidden = false;

    var res = resultsArray();
    var n = S.questions.length;
    var right = res.filter(Boolean).length;
    var pct = n ? Math.round(right / n * 100) : 0;

    $('res-set').textContent = S.set.title;
    $('res-mode').textContent = modeLabel(S.mode) + (S.study ? ' · instant feedback' : '');
    $('res-line').textContent =
      'You answered ' + right + ' of ' + n + ' correctly in ' + mmss(S.elapsed) + '. ' +
      (pct >= 80 ? 'Strong pass.' : pct >= 60 ? 'A pass, with room to tighten.' :
        'Below the pass line — read the key, then retake.');
    $('res-pct').textContent = pct + '%';

    renderBreakdown(res);
    reviewFilter = 'all';
    syncFilters();
    renderReview(res, 'all');

    railLog([
      { cmd: true, text: '$ exam --mark' },
      { tag: 'ok', text: right + ' / ' + n + ' correct' },
      { tag: 'ok', text: pct + '%' }
    ]);
  }

  function renderBreakdown(res) {
    var box = $('res-breakdown');
    box.innerHTML = '';

    function row(label, got, max) {
      var r = el('div', 'bd-row');
      r.appendChild(el('span', 'bd-label', label));

      var bar = el('span', 'bd-bar');
      var fill = document.createElement('i');
      var ratio = max ? got / max : 0;
      fill.style.width = Math.round(ratio * 100) + '%';
      if (ratio < 0.6) fill.className = 'is-bad';
      bar.appendChild(fill);
      r.appendChild(bar);

      r.appendChild(el('span', 'bd-val', got + '/' + max));
      box.appendChild(r);
    }

    function tally(type) {
      var got = 0, max = 0;
      S.questions.forEach(function (q, i) {
        if (q.type !== type) return;
        max++;
        if (res[i]) got++;
      });
      return { got: got, max: max };
    }

    if (S.mode !== 'multi') {
      var f = tally('fill');
      row('Fill in the blank', f.got, f.max);
    }
    if (S.mode !== 'fill') {
      var m = tally('multi');
      row('Multiple selection', m.got, m.max);
    }

    var tags = {}, order = [];
    S.questions.forEach(function (q, i) {
      if (!tags[q.tag]) { tags[q.tag] = { got: 0, max: 0 }; order.push(q.tag); }
      tags[q.tag].max++;
      if (res[i]) tags[q.tag].got++;
    });

    if (order.length > 1) {
      order.forEach(function (t) { row(t, tags[t].got, tags[t].max); });
    }
  }

  function renderReview(res, filter) {
    var wrap = $('review');
    wrap.innerHTML = '';
    var shown = 0;

    S.questions.forEach(function (q, i) {
      var ok = res[i];
      if (filter === 'wrong' && ok) return;
      shown++;

      var d = document.createElement('details');
      d.className = 'rev ' + (ok ? 'is-ok' : 'is-bad');
      if (!ok && filter === 'wrong') d.open = true;

      var sum = document.createElement('summary');
      sum.appendChild(el('span', 'rev-num', pad(i + 1)));
      sum.appendChild(el('span', 'rev-state', ok ? 'Correct' : 'Missed'));
      sum.appendChild(el('span', 'rev-q', q.q.replace(/\s+/g, ' ')));
      d.appendChild(sum);

      var body = el('div', 'rev-body');
      body.appendChild(el('p', 'rev-question', q.q));

      var dl = el('dl', 'rev-answers');
      addAnswerRow(dl, 'Your answer', answerText(q, S.answers[i]), !hasAnswer(q, S.answers[i]));
      addAnswerRow(dl, 'Answer', correctText(q), false);
      body.appendChild(dl);

      if (q.type === 'multi') body.appendChild(optionReview(q, S.answers[i]));

      if (q.note) body.appendChild(el('p', 'rev-note', q.note));

      d.appendChild(body);
      wrap.appendChild(d);
    });

    if (!shown) {
      wrap.appendChild(el('p', 'empty-note', 'Nothing missed. Clean sheet.'));
    }
  }

  function addAnswerRow(dl, label, value, empty) {
    var row = el('div', 'rev-ans');
    row.appendChild(el('dt', null, label));
    row.appendChild(el('dd', empty ? 'is-empty' : null, value));
    dl.appendChild(row);
  }

  function optionReview(q, ans) {
    var ul = el('ul', 'rev-options');
    var chosen = ans || [];
    q.options.forEach(function (opt, i) {
      var L = LETTERS[i];
      var key = q.correct.indexOf(L) >= 0;
      var picked = chosen.indexOf(L) >= 0;
      var cls = 'rev-opt';
      if (key) cls += ' is-key';
      if (picked && !key) cls += ' is-wrong';
      if (picked) cls += ' is-chosen';
      ul.appendChild(el('li', cls, L + '. ' + opt));
    });
    return ul;
  }

  function syncFilters() {
    var btns = $('res-filters').querySelectorAll('.chip-btn');
    Array.prototype.forEach.call(btns, function (b) {
      b.classList.toggle('is-on', b.getAttribute('data-filter') === reviewFilter);
    });
  }

  /* ------------------------------------------------------------
     Toast
     ------------------------------------------------------------ */

  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('is-on'); }, 2800);
  }

  /* ------------------------------------------------------------
     Events
     ------------------------------------------------------------ */

  $('sets').addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('[data-start]') : null;
    if (!btn) return;
    var card = btn.closest('.set-card');
    if (!card) return;
    start(card.getAttribute('data-set'), btn.getAttribute('data-start'));
  });

  $('btn-prev').addEventListener('click', function () {
    if (S && S.idx > 0) go(S.idx - 1);
  });

  $('btn-next').addEventListener('click', nextOrGrade);
  $('btn-check').addEventListener('click', checkCurrent);
  $('btn-restart').addEventListener('click', restart);
  $('btn-again').addEventListener('click', retake);
  $('btn-home').addEventListener('click', showHome);

  $('fill-input').addEventListener('input', function () {
    if (!S) return;
    S.answers[S.idx] = this.value;
    updateProgress();
    updateGrid();
    saveSoon();
  });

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
    if (!cb || cb.type !== 'checkbox') return;

    var arr = (S.answers[S.idx] || []).slice();
    var letter = cb.value;
    var at = arr.indexOf(letter);
    if (cb.checked && at < 0) arr.push(letter);
    if (!cb.checked && at >= 0) arr.splice(at, 1);

    S.answers[S.idx] = arr.sort();
    updateProgress();
    updateGrid();
    saveSoon();
  });

  $('res-filters').addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('.chip-btn') : null;
    if (!btn || !S) return;
    reviewFilter = btn.getAttribute('data-filter');
    syncFilters();
    renderReview(resultsArray(), reviewFilter);
  });

  document.addEventListener('keydown', function (e) {
    if (!S || $('screen-quiz').hidden) return;
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (S.idx < S.questions.length - 1) go(S.idx + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (S.idx > 0) go(S.idx - 1);
    }
  });

  /* ------------------------------------------------------------
     Boot
     ------------------------------------------------------------ */

  renderHome();
  homeLog();
  showScreen('home');
})();
