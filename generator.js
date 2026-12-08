/* ============================================================
   DCIT Prep — question generator
   DCIT 301, papers from the textbook PDF:
   1. Reads the user's own PDF of Operating System Concepts in the
      browser with pdf.js, finds chapters from the running headers
      ("184 Chapter 4 Threads", "4.6 Threading Issues 183") and keeps
      the chapter text in IndexedDB. The PDF never leaves the computer;
      only chapter text is sent to Gemini when a paper is generated.
   2. Asks Gemini for 40 fill-in + 20 multiple-choice questions, in
      parts, and checks every question before the quiz sees it.
   DCIT 323, tests from the lecture weeks (generateQuestions):
   Nothing to load. The app passes each week's notes, built from the
   question bank (every question, its answer and its note), and Gemini
   writes new single-answer questions on them, one request per part of
   a week, checked the same way.
   ============================================================ */
(function () {
  'use strict';

  var STORE = 'kernel-exam/v2';
  var API_DEFAULT = 'https://generativelanguage.googleapis.com/v1beta';
  var FALLBACK_MODEL = 'gemini-flash-latest';
  var FORMAT = { fill: 40, multi: 20 };
  var CONCURRENCY = 2;
  var WORDS_PER_PART = 30000;
  var MAX_PAPERS = 60;

  /* ---------------- helpers ---------------- */

  function lsGet(key, fallback) {
    try {
      var v = JSON.parse(localStorage.getItem(STORE + ':' + key) || 'null');
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function lsSet(key, value) {
    try { localStorage.setItem(STORE + ':' + key, JSON.stringify(value)); } catch (e) { /* unavailable */ }
  }
  function lsDel(key) {
    try { localStorage.removeItem(STORE + ':' + key); } catch (e) { /* ignore */ }
  }

  function str(v) { return v == null ? '' : String(v); }

  function norm(s) {
    return str(s).normalize('NFKC').toLowerCase()
      .replace(/[‘’ʼ']/g, '')
      .replace(/[\/\\\-–—_]/g, ' ')
      .replace(/[^a-z0-9À-ɏ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function squeeze(s) { return norm(s).replace(/\s+/g, ''); }
  function countWords(s) { return (str(s).match(/\S+/g) || []).length; }

  function fail(message, kind) {
    var e = new Error(message);
    e.kind = kind || 'error';
    return e;
  }
  function abortError() { return fail('Stopped.', 'abort'); }

  function sleep(ms, signal) {
    return new Promise(function (resolve, reject) {
      if (signal && signal.aborted) { reject(abortError()); return; }
      var t = setTimeout(resolve, ms);
      if (signal) signal.addEventListener('abort', function () { clearTimeout(t); reject(abortError()); }, { once: true });
    });
  }

  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* ---------------- IndexedDB (one key-value store) ---------------- */

  var dbPromise = null;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise(function (resolve, reject) {
        if (!window.indexedDB) { reject(fail('This browser cannot store the book (IndexedDB is unavailable).', 'storage')); return; }
        var req = indexedDB.open('kernel-exam', 1);
        req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(fail('This browser refused to store the book: ' + (req.error && req.error.message), 'storage')); };
      });
    }
    return dbPromise;
  }
  function idb(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        var tx = d.transaction('kv', mode);
        var out = fn(tx.objectStore('kv'));
        tx.oncomplete = function () { resolve(out && 'result' in out ? out.result : undefined); };
        tx.onerror = tx.onabort = function () { reject(fail('Storage error: ' + (tx.error && tx.error.message), 'storage')); };
      });
    });
  }
  function idbGet(key) { return idb('readonly', function (s) { return s.get(key); }); }
  function idbSet(key, val) { return idb('readwrite', function (s) { s.put(val, key); }); }
  function idbDel(key) { return idb('readwrite', function (s) { s.delete(key); }); }

  /* ---------------- PDF reading ---------------- */

  var pdfjsPromise = null;
  function pdfjs() {
    if (location.protocol === 'file:') {
      return Promise.reject(fail('Reading the PDF needs the site on a local server. In the os-quiz folder run: npx serve .', 'file'));
    }
    if (!pdfjsPromise) {
      var base = new URL('vendor/pdfjs/', document.baseURI);
      pdfjsPromise = import(new URL('pdf.min.js', base).href).then(function (lib) {
        lib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.js', base).href;
        return lib;
      }).catch(function (e) {
        pdfjsPromise = null;
        throw fail('The PDF reader (vendor/pdfjs) could not load. ' + (e && e.message ? e.message : ''), 'pdfjs');
      });
    }
    return pdfjsPromise;
  }

  // pdf.js gives positioned text fragments; rebuild the lines of one page, top to bottom.
  function toLines(items) {
    var rows = [], up = 0, down = 0, prevY = null;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it.str) continue;
      var x = it.transform[4], y = it.transform[5];
      var size = Math.hypot(it.transform[2], it.transform[3]) || it.height || 10;
      if (prevY !== null) { if (y - prevY > 2) up++; else if (prevY - y > 2) down++; }
      prevY = y;
      var row = null;
      for (var r = rows.length - 1; r >= 0 && r >= rows.length - 8; r--) {
        if (Math.abs(rows[r].y - y) <= Math.max(1.5, size * 0.3)) { row = rows[r]; break; }
      }
      if (!row) { row = { y: y, parts: [] }; rows.push(row); }
      row.parts.push({ x: x, end: x + (it.width || 0), s: it.str, size: size });
    }
    var flipped = up > down * 1.5;
    rows.sort(function (a, b) { return flipped ? a.y - b.y : b.y - a.y; });
    var out = [];
    rows.forEach(function (row) {
      row.parts.sort(function (a, b) { return a.x - b.x; });
      var line = '', end = null;
      row.parts.forEach(function (p) {
        if (end !== null && p.x - end > p.size * 0.15 && !/\s$/.test(line) && !/^\s/.test(p.s)) line += ' ';
        line += p.s;
        end = end === null ? p.end : Math.max(end, p.end);
      });
      line = line.replace(/\s+/g, ' ').trim();
      if (line) out.push(line);
    });
    return out;
  }

  var RE_EVEN = /^(\d{1,4})\s*Chapter\s+(\d{1,2})\s+(.+?)$/i;          // 184 Chapter 4 Threads
  var RE_EVEN2 = /^Chapter\s+(\d{1,2})\s+(.+?)\s+(\d{1,4})$/i;         // Chapter 4 Threads 184
  var RE_ODD = /^(\d{1,2})\.\d{1,2}(?:\.\d{1,2})?\s+(.+?)\s+(\d{1,4})$/; // 4.6 Threading Issues 183
  var RE_ODD2 = /^(\d{1,4})\s+(\d{1,2})\.\d{1,2}(?:\.\d{1,2})?\s+\S/;   // 183 4.6 Threading Issues

  function headerOf(lines) {
    var cands = [];
    if (lines[0]) cands.push([lines[0], 1]);
    if (lines[0] && lines[1]) cands.push([lines[0] + ' ' + lines[1], 2]);
    for (var i = 0; i < cands.length; i++) {
      var s = cands[i][0], n = cands[i][1], m;
      if ((m = RE_EVEN.exec(s))) return { ch: +m[2], title: m[3].trim(), strip: n };
      if ((m = RE_EVEN2.exec(s))) return { ch: +m[1], title: m[2].trim(), strip: n };
      if ((m = RE_ODD.exec(s))) return { ch: +m[1], title: null, strip: n };
      if ((m = RE_ODD2.exec(s))) return { ch: +m[2], title: null, strip: n };
    }
    return null;
  }

  function detectChapters(pages, heads) {
    var by = {};
    heads.forEach(function (h, i) {
      if (!h || h.ch < 1) return;
      var c = by[h.ch] || (by[h.ch] = { pages: [], titles: {} });
      c.pages.push(i);
      if (h.title) c.titles[h.title] = (c.titles[h.title] || 0) + 1;
    });
    var chapters = [];
    Object.keys(by).forEach(function (k) {
      var c = by[k];
      // keep the longest run of nearby pages, so a stray contents page cannot stretch a chapter
      var best = [], cur = [c.pages[0]];
      for (var i = 1; i < c.pages.length; i++) {
        if (c.pages[i] - c.pages[i - 1] <= 4) cur.push(c.pages[i]);
        else { if (cur.length > best.length) best = cur; cur = [c.pages[i]]; }
      }
      if (cur.length > best.length) best = cur;
      if (best.length < 3) return;
      var title = Object.keys(c.titles).sort(function (a, b) { return c.titles[b] - c.titles[a]; })[0] || ('Chapter ' + k);
      var first = best[0], last = best[best.length - 1];
      if (first > 0 && !heads[first - 1]) first -= 1; // the chapter's opening page has no running header
      chapters.push({ n: +k, title: title, first: first, last: last });
    });
    chapters.sort(function (a, b) { return a.first - b.first; });
    return chapters.filter(function (c, i) { return i === 0 || c.first > chapters[i - 1].last - 1; });
  }

  // Text of one chapter, without headers and end-of-chapter exercises, with numbered headings kept.
  function chapterText(pages, heads, ch) {
    var lines = [];
    for (var p = ch.first; p <= ch.last; p++) {
      var L = pages[p] || [];
      var h = heads[p];
      for (var i = h ? h.strip : 0; i < L.length; i++) lines.push(L[i].normalize('NFKC'));
    }
    var stops = [/^practice exercises$/i, /^exercises$/i, /^bibliographical notes$/i];
    var half = Math.floor(lines.length * 0.5);
    for (var s = 0; s < stops.length; s++) {
      var at = -1;
      for (var j = half; j < lines.length; j++) if (stops[s].test(lines[j])) { at = j; break; }
      if (at > 0) { lines = lines.slice(0, at); break; }
    }

    var head = new RegExp('^(' + ch.n + '\\.\\d{1,2}(?:\\.\\d{1,2})?)\\s+([A-Z].{1,80})$');
    var out = '', sections = [];
    lines.forEach(function (l) {
      if (/^\d{1,4}$/.test(l)) return;               // stray page numbers
      var m = head.exec(l);
      if (m && l.length < 90 && !/[.,;:]$/.test(l) && !/\s\d{1,4}$/.test(l)) {
        out = out.replace(/\s+$/, '') + '\n\n';
        sections.push({ id: m[1], title: m[2].trim(), at: out.length });
        out += l + '\n';
        return;
      }
      if (/^(chapter objectives|summary)$/i.test(l)) { out = out.replace(/\s+$/, '') + '\n\n' + l + '\n'; return; }
      if (/[a-z]-$/.test(out) && /^[a-z]/.test(l) && !/-\w+-$/.test(out)) out = out.slice(0, -1) + l;
      else out += (out && !/\n$/.test(out) ? ' ' : '') + l;
    });
    out = out.replace(/\bC H A P T E R\b\s*/g, '').trim();
    return { text: out, words: countWords(out), sections: sections };
  }

  var bookCache;   // undefined = not read yet, null = none stored

  function loadBook() {
    if (bookCache !== undefined) return Promise.resolve(bookCache);
    return idbGet('book').then(function (b) { bookCache = b || null; return bookCache; })
      .catch(function () { bookCache = null; return null; });
  }

  function summary(book) {
    if (!book) return null;
    return {
      name: book.name, pages: book.pages, readAt: book.readAt,
      chapters: book.chapters.map(function (c) {
        return { n: c.n, title: c.title, first: c.first, last: c.last, words: c.words, sections: c.sections.length };
      })
    };
  }

  function readPdf(file, onProgress, signal) {
    var doc = null;
    return pdfjs().then(function (lib) {
      return file.arrayBuffer().then(function (buf) {
        return lib.getDocument({
          data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true,
          useSystemFonts: false, verbosity: 0
        }).promise;
      });
    }).catch(function (e) {
      if (e && e.kind) throw e;
      if (e && e.name === 'PasswordException') throw fail('This PDF is password-protected. Use a copy without a password.', 'pdf');
      throw fail('This file could not be read as a PDF. ' + (e && e.message ? e.message : ''), 'pdf');
    }).then(function (d) {
      doc = d;
      var n = doc.numPages, pages = new Array(n), i = 0;
      function next() {
        if (signal && signal.aborted) return Promise.reject(abortError());
        if (i >= n) return Promise.resolve(pages);
        var k = ++i;
        return doc.getPage(k).then(function (page) {
          return page.getTextContent().then(function (tc) {
            pages[k - 1] = toLines(tc.items);
            page.cleanup();
            if (onProgress && (k % 4 === 0 || k === n)) onProgress(k, n);
            return next();
          });
        });
      }
      return next();
    }).then(function (pages) {
      var heads = pages.map(headerOf);
      var found = detectChapters(pages, heads);
      if (!found.length) {
        throw fail('No chapters were found in this PDF. The reader looks for page headers such as "184 Chapter 4 Threads", as in Operating System Concepts.', 'nochapters');
      }
      var chapters = found.map(function (c) {
        var t = chapterText(pages, heads, c);
        return { n: c.n, title: c.title, first: c.first + 1, last: c.last + 1, words: t.words, text: t.text, sections: t.sections };
      });
      var book = { name: file.name, size: file.size, pages: pages.length, chapters: chapters, readAt: Date.now() };
      return idbSet('book', book).then(function () { bookCache = book; return summary(book); });
    }).finally(function () {
      if (doc) { try { doc.destroy(); } catch (e) { /* ignore */ } }
    });
  }

  function forgetBook() {
    bookCache = null;
    return idbDel('book');
  }

  /* ---------------- Gemini settings ---------------- */

  function apiBase() { return lsGet('gemini-base', null) || API_DEFAULT; }   // overridable for local testing

  function keyInfo() {
    var k = lsGet('gemini', null);
    if (!k || !k.key) return null;
    return { hasKey: true, model: k.model || FALLBACK_MODEL, models: k.models || [], tail: k.key.slice(-4) };
  }

  function versionOf(id) {
    var m = /(\d+(?:\.\d+)?)/.exec(id);
    return m ? parseFloat(m[1]) : 0;
  }

  function pickDefault(models) {
    var ids = models.map(function (m) { return m.id; });
    if (ids.indexOf(FALLBACK_MODEL) >= 0) return FALLBACK_MODEL;
    var pools = [
      ids.filter(function (id) { return /flash/.test(id) && !/lite|preview|exp/.test(id); }),
      ids.filter(function (id) { return /flash/.test(id) && !/lite/.test(id); }),
      ids.filter(function (id) { return /flash/.test(id); }),
      ids
    ];
    for (var i = 0; i < pools.length; i++) {
      if (pools[i].length) return pools[i].sort(function (a, b) { return versionOf(b) - versionOf(a); })[0];
    }
    return FALLBACK_MODEL;
  }

  function apiError(status, data, raw, model) {
    var err = (data && data.error) || {};
    var msg = err.message || str(raw).slice(0, 240) || ('HTTP ' + status);
    var details = JSON.stringify(err.details || []);
    var e;
    if (/API key not valid|API_KEY_INVALID|API key expired/i.test(msg + details)) {
      e = fail('Gemini rejected this API key. Copy it again from Google AI Studio.', 'key');
    } else if (status === 429) {
      var daily = /PerDay/i.test(details + msg);
      e = fail(daily
        ? 'You have used today\'s free Gemini requests for ' + (model || 'this model') + '. The quota resets at midnight Pacific time, or choose another model in the settings.'
        : 'Gemini is rate-limiting requests.', daily ? 'daily' : 'rate');
      var m = /"retryDelay":"(\d+(?:\.\d+)?)s"/.exec(details);
      e.retryAfter = m ? Math.ceil(parseFloat(m[1]) * 1000) + 500 : 20000;
    } else if (status === 403) {
      e = fail('Gemini refused the request: ' + msg, 'forbidden');
    } else if (status === 404) {
      e = fail('Gemini does not offer the model "' + (model || '') + '" to this key. Choose another model in the settings.', 'model');
    } else if (status >= 500) {
      e = fail('Gemini had a server problem (' + status + ').', 'server');
    } else {
      e = fail('Gemini returned an error: ' + msg, 'bad');
    }
    e.status = status;
    e.detail = msg;
    return e;
  }

  // The key normally travels in the x-goog-api-key header. If that request cannot be
  // made at all, try once more with the key as a URL parameter, then remember what worked.
  var authMode = lsGet('gemini-auth', 'header');

  function gfetch(method, path, key, body, signal, model) {
    function send(mode) {
      var headers = {};
      if (body) headers['Content-Type'] = 'application/json';
      var url = apiBase() + path;
      if (mode === 'header') headers['x-goog-api-key'] = key;
      else url += (url.indexOf('?') >= 0 ? '&' : '?') + 'key=' + encodeURIComponent(key);
      return fetch(url, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined, signal: signal });
    }
    return send(authMode).catch(function (e) {
      if (signal && signal.aborted) throw e;
      var other = authMode === 'header' ? 'query' : 'header';
      return send(other).then(function (res) { authMode = other; lsSet('gemini-auth', other); return res; });
    }).catch(function () {
      if (signal && signal.aborted) throw abortError();
      throw fail('Could not reach Gemini. Check your internet connection. (The claude.ai preview cannot reach it; run the site locally.)', 'network');
    }).then(function (res) {
      return res.text().then(function (raw) {
        var data = null;
        try { data = JSON.parse(raw); } catch (e) { /* not JSON */ }
        if (!res.ok) throw apiError(res.status, data, raw, model);
        return data;
      });
    });
  }

  function listModels(key, signal) {
    return gfetch('GET', '/models?pageSize=1000', key, null, signal).then(function (data) {
      return ((data && data.models) || [])
        .filter(function (m) { return (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0; })
        .map(function (m) {
          return { id: str(m.name).replace(/^models\//, ''), label: m.displayName || m.name, out: m.outputTokenLimit || 0 };
        })
        .filter(function (m) {
          return /gemini/i.test(m.id) &&
            !/(image|tts|audio|live|embed|aqa|robotics|computer|transcribe|translate|banana|veo|imagen|omni)/i.test(m.id);
        });
    });
  }

  function saveKey(key, signal) {
    key = str(key).trim();
    if (!key) return Promise.reject(fail('Paste your Gemini API key first.', 'key'));
    return listModels(key, signal).then(function (models) {
      var info = { key: key, models: models, model: pickDefault(models) };
      lsSet('gemini', info);
      return keyInfo();
    });
  }

  function setModel(model) {
    var k = lsGet('gemini', null);
    if (!k) return;
    k.model = model;
    lsSet('gemini', k);
  }

  function forgetKey() { lsDel('gemini'); }

  /* ---------------- the request ---------------- */

  var SYSTEM =
    'You write exam questions for a university operating systems course. ' +
    'Base every question only on the textbook excerpt you are given. ' +
    'Write in your own words; never copy whole sentences from the excerpt. Reply with JSON only.';

  var SCHEMA = {
    type: 'object',
    properties: {
      fill: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            question: { type: 'string', description: 'One sentence with exactly one blank written as ________' },
            answer: { type: 'string', description: 'The missing term, spelled as the book spells it' },
            accept: { type: 'array', items: { type: 'string' }, description: 'Other forms that are also correct' },
            section: { type: 'string', description: 'Section number, such as 4.2.1' },
            note: { type: 'string', description: 'One sentence explaining the answer' }
          },
          required: ['question', 'answer', 'accept', 'section', 'note']
        }
      },
      multi: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            question: { type: 'string' },
            options: {
              type: 'array', minItems: 4, maxItems: 5,
              items: {
                type: 'object',
                properties: { text: { type: 'string' }, correct: { type: 'boolean' } },
                required: ['text', 'correct']
              }
            },
            section: { type: 'string' },
            note: { type: 'string' }
          },
          required: ['question', 'options', 'section', 'note']
        }
      }
    },
    required: ['fill', 'multi']
  };

  function buildPrompt(part, nf, nm, avoid) {
    var ex = part.sections.length ? part.sections[Math.min(1, part.sections.length - 1)].id : part.ch + '.1';
    var L = [];
    L.push('TEXTBOOK EXCERPT');
    L.push('Operating System Concepts, 9th edition (Silberschatz, Galvin and Gagne)');
    L.push('Chapter ' + part.ch + ': ' + part.title + (part.range ? ', ' + part.range : ''));
    L.push('<<<');
    L.push(part.text);
    L.push('>>>');
    L.push('');
    L.push('TASK');
    L.push('Write exactly ' + nf + ' fill-in-the-blank questions and exactly ' + nm + ' multiple-choice questions about the excerpt above.');
    L.push('');
    L.push('Fill-in-the-blank questions:');
    L.push('- One sentence with exactly one blank, written as ________ (eight underscores), standing for a key term from the excerpt.');
    L.push('- "answer" is the missing term, spelled as the book spells it. "accept" lists 0 to 4 other forms that should also be marked right, such as an abbreviation or the spelled-out form.');
    L.push('- The blank must have one clearly correct answer, and the answer must not appear anywhere else in the sentence.');
    L.push('Multiple-choice questions:');
    L.push('- A question and 4 or 5 options. Exactly 2 or 3 options are correct ("correct": true). The others must be plausible but clearly wrong according to the excerpt.');
    L.push('- Never use "all of the above", "none of the above", or options that refer to other options.');
    L.push('Every question:');
    L.push('- "section" is the number of the section it is based on, such as "' + ex + '".');
    L.push('- "note" is one sentence of at most 30 words that explains the answer. Never refer to options by letter or position.');
    L.push('- Spread the questions over all the sections of the excerpt and mix definitions, comparisons, mechanisms and worked numbers.');
    L.push('- Use your own words.');
    if (avoid.length) {
      L.push('- These questions already exist. Write different ones that test other facts or ask in a different way:');
      avoid.forEach(function (a) { L.push('  * ' + a); });
    }
    return L.join('\n');
  }

  // Optional request features, dropped one by one if the model rejects them.
  // The first step that worked is remembered so later requests skip the failures.
  var LADDER = [
    { schema: true, thinking: true },
    { schema: true, thinking: false },
    { schema: false, thinking: false }
  ];
  var floor = { model: null, step: 0 };

  function callGemini(ctx, prompt) {
    if (floor.model !== ctx.model) floor = { model: ctx.model, step: 0 };
    var i = floor.step;
    function attempt() {
      var cfg = LADDER[i];
      var gc = {
        responseMimeType: 'application/json',
        maxOutputTokens: ctx.maxOut,
        seed: Math.floor(Math.random() * 2147483647)
      };
      if (cfg.schema) gc.responseJsonSchema = ctx.schema || SCHEMA;
      if (cfg.thinking) gc.thinkingConfig = { thinkingLevel: 'LOW' };
      var body = {
        systemInstruction: { parts: [{ text: ctx.system || SYSTEM }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: gc
      };
      return gfetch('POST', '/models/' + encodeURIComponent(ctx.model) + ':generateContent', ctx.key, body, ctx.signal, ctx.model)
        .then(readCandidate)
        .catch(function (e) {
          if (e.kind === 'bad' && e.status === 400 && i < LADDER.length - 1) {
            i++;
            floor.step = Math.max(floor.step, i);
            return attempt();
          }
          throw e;
        });
    }
    return attempt();
  }

  function readCandidate(data) {
    if (data && data.promptFeedback && data.promptFeedback.blockReason) {
      throw fail('Gemini blocked the request (' + data.promptFeedback.blockReason + ').', 'blocked');
    }
    var c = data && data.candidates && data.candidates[0];
    if (!c) throw fail('Gemini returned an empty answer.', 'empty');
    var text = ((c.content && c.content.parts) || [])
      .filter(function (p) { return p.text && !p.thought; })
      .map(function (p) { return p.text; }).join('');
    var reason = c.finishReason || 'STOP';
    var json = parseJSON(text);
    if (json) return json;
    if (/RECITATION|SAFETY|BLOCKLIST|PROHIBITED/.test(reason)) throw fail('Gemini stopped this part (' + reason.toLowerCase() + ').', 'recitation');
    if (reason === 'MAX_TOKENS') throw fail('Gemini ran out of room for this part.', 'maxtokens');
    throw fail('Gemini returned text that was not valid JSON.', 'json');
  }

  function parseJSON(text) {
    if (!text) return null;
    var t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    try { return JSON.parse(t); } catch (e) { /* try the outer object */ }
    var a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { /* give up */ } }
    return null;
  }

  var FATAL = { abort: 1, key: 1, daily: 1, forbidden: 1, model: 1, nobook: 1, nokey: 1 };

  function runPart(ctx, part, nf, nm) {
    return runPrompt(ctx, buildPrompt(part, nf, nm, ctx.avoidFor(part)));
  }

  // One request, tried up to three times: a rate limit waits as long as Gemini asks.
  function runPrompt(ctx, prompt) {
    var tries = 0;
    function go() {
      tries++;
      return callGemini(ctx, prompt).catch(function (e) {
        if (FATAL[e.kind] || tries >= 3) throw e;
        var wait = e.kind === 'rate' ? (e.retryAfter || 20000) : 2500 * tries;
        ctx.note(e.kind === 'rate'
          ? 'Gemini asked to slow down. Waiting ' + Math.round(wait / 1000) + ' seconds.'
          : e.message + ' Trying that part again.');
        return sleep(wait, ctx.signal).then(go);
      });
    }
    return go();
  }

  /* ---------------- planning ---------------- */

  function allocate(parts, field, total) {
    var sum = parts.reduce(function (a, p) { return a + p.words; }, 0) || 1;
    var raw = parts.map(function (p) { return total * p.words / sum; });
    var got = raw.map(Math.floor);
    var left = total - got.reduce(function (a, b) { return a + b; }, 0);
    raw.map(function (r, i) { return [r - Math.floor(r), i]; })
      .sort(function (a, b) { return b[0] - a[0]; })
      .slice(0, left).forEach(function (x) { got[x[1]]++; });
    parts.forEach(function (p, i) { p[field] = got[i]; });
  }

  function rangeLabel(sections) {
    var tops = sections.filter(function (s) { return s.id.split('.').length === 2; });
    if (!tops.length) return '';
    var a = tops[0].id, b = tops[tops.length - 1].id;
    return a === b ? 'section ' + a : 'sections ' + a + ' to ' + b;
  }

  function nearestBreak(text, at) {
    var back = text.lastIndexOf('. ', at), fwd = text.indexOf('. ', at);
    if (back < 0 && fwd < 0) return at;
    if (back < 0) return fwd + 2;
    if (fwd < 0) return back + 2;
    return (at - back < fwd - at) ? back + 2 : fwd + 2;
  }

  function splitChapter(c, k) {
    var cuts = [0];
    var tops = c.sections.filter(function (s) { return s.id.split('.').length === 2 && s.at > 0; });
    for (var j = 1; j < k; j++) {
      var target = c.text.length * j / k, best = null;
      tops.forEach(function (s) { if (!best || Math.abs(s.at - target) < Math.abs(best.at - target)) best = s; });
      cuts.push(best && Math.abs(best.at - target) < c.text.length / (2 * k) ? best.at : nearestBreak(c.text, Math.round(target)));
    }
    cuts.push(c.text.length);
    cuts = cuts.filter(function (x, i, a) { return i === 0 || x > a[i - 1]; });
    var parts = [];
    for (var i = 0; i < cuts.length - 1; i++) {
      var text = c.text.slice(cuts[i], cuts[i + 1]).trim();
      var secs = c.sections.filter(function (s) { return s.at >= cuts[i] && s.at < cuts[i + 1]; });
      if (!secs.length) {   // a part that starts mid-section belongs to the section before it
        var before = c.sections.filter(function (s) { return s.at < cuts[i]; });
        if (before.length) secs = [before[before.length - 1]];
      }
      parts.push({ ch: c.n, title: c.title, text: text, words: countWords(text), sections: secs, range: rangeLabel(secs) });
    }
    return parts;
  }

  function planParts(chapters) {
    var pieces = chapters.map(function (c) { return Math.max(1, Math.ceil(c.words / WORDS_PER_PART)); });
    if (pieces.reduce(function (a, b) { return a + b; }, 0) < 2) pieces[0] += 1;   // two parts: faster, and both halves get covered
    var parts = [];
    chapters.forEach(function (c, i) { splitChapter(c, pieces[i]).forEach(function (p) { parts.push(p); }); });
    allocate(parts, 'nf', FORMAT.fill);
    allocate(parts, 'nm', FORMAT.multi);
    return parts;
  }

  function extra(n, min) { return n ? Math.max(min, Math.ceil(n * 0.2)) : 0; }

  /* ---------------- checking ---------------- */

  var LETTER_REF = /\b(?:[Oo]ptions?|[Cc]hoices?|[Aa]nswers?)\s+[A-E]\b|\b[A-E]\s*(?:,|and|or)\s*[A-E]\b|\([A-E]\)/;
  var BAD_OPTION = /\b(?:all|none|both) of the (?:above|options|following)\b|\b(?:options?|choices?)\s+[A-E]\b/i;

  function cleanSec(s, ctx) {
    var m = /(\d{1,2})\.(\d{1,2})(?:\.(\d{1,2}))?/.exec(str(s));
    if (!m || ctx.chapters.indexOf(+m[1]) < 0) return '';
    return m[0];
  }

  function cleanNote(note, sec) {
    var n = str(note).replace(/\s+/g, ' ').trim().replace(/\s*\(§[^)]*\)\s*$/, '');
    if (LETTER_REF.test(n)) n = '';
    if (n.length > 320) n = n.slice(0, 317).replace(/\s+\S*$/, '') + '…';
    if (sec) return n ? n.replace(/[.\s]*$/, '') + ' (§' + sec + ').' : 'See §' + sec + '.';
    return n;
  }

  function cleanFill(f, part, ctx) {
    var raw = str(f && (f.question || f.q));
    if ((raw.match(/_{3,}/g) || []).length !== 1) return null;
    var q = raw.replace(/_{3,}/g, '________').replace(/\s+/g, ' ').trim();
    if (q.length < 20) return null;
    var answer = str(f.answer || f.d).replace(/\s+/g, ' ').trim();
    if (!answer || answer.length > 60 || answer.split(' ').length > 7) return null;
    var forms = [answer].concat(Array.isArray(f.accept) ? f.accept.map(str) : [])
      .map(function (s) { return s.replace(/\s+/g, ' ').trim(); })
      .filter(function (s, i, a) {
        return s && s.length <= 60 && norm(s) &&
          a.findIndex(function (t) { return norm(t) === norm(s); }) === i;
      });
    var stem = squeeze(q.replace('________', ' '));
    if (forms.some(function (a) { var s = squeeze(a); return s.length >= 5 && stem.indexOf(s) >= 0; })) return null;
    var numeric = forms.some(function (a) { return /^[\d\s.,%\/x×-]+$/.test(a); });
    if (!numeric && !forms.some(function (a) { var s = squeeze(a); return s.length >= 2 && ctx.scope.indexOf(s) >= 0; })) return null;
    var sec = cleanSec(f.section, ctx);
    return { q: q, a: forms, d: answer, note: cleanNote(f.note, sec), ch: sec ? +sec.split('.')[0] : part.ch, sec: sec };
  }

  function cleanMulti(m, part, ctx) {
    var q = str(m && (m.question || m.q)).replace(/\s+/g, ' ').trim();
    if (q.length < 15) return null;
    var opts = (Array.isArray(m.options) ? m.options : []).map(function (o) {
      return typeof o === 'string' ? { text: o.trim(), correct: false }
        : { text: str(o && o.text).replace(/\s+/g, ' ').trim(), correct: !!o && (o.correct === true || o.correct === 'true') };
    }).filter(function (o) { return o.text; });
    if (opts.length < 4 || opts.length > 5) return null;
    var keys = opts.map(function (o) { return squeeze(o.text); });
    if (keys.some(function (k, i) { return keys.indexOf(k) !== i; })) return null;
    var right = opts.filter(function (o) { return o.correct; }).length;
    if (right < 2 || right > 3) return null;
    if (opts.some(function (o) { return o.text.length > 280 || BAD_OPTION.test(o.text); })) return null;
    var sec = cleanSec(m.section, ctx);
    return {
      q: q,
      options: opts.map(function (o) { return o.text; }),
      correct: opts.map(function (o, i) { return o.correct ? 'ABCDE'.charAt(i) : null; }).filter(Boolean),
      note: cleanNote(m.note, sec),
      ch: sec ? +sec.split('.')[0] : part.ch,
      sec: sec
    };
  }

  function wordSet(s) {
    var set = {};
    norm(s).split(' ').forEach(function (w) { if (w.length > 2) set[w] = 1; });
    return set;
  }
  function jaccard(a, b) {
    var inter = 0, n = 0, k;
    for (k in a) { n++; if (b[k]) inter++; }
    for (k in b) if (!a[k]) n++;
    return n ? inter / n : 0;
  }

  // Remembers every question seen this run (and the ones to avoid) and refuses near-copies.
  function makeDeduper(avoid) {
    var keys = {}, sets = [];
    function add(q) { keys[squeeze(q)] = 1; sets.push(wordSet(q)); }
    avoid.forEach(function (a) { add(a.q); });
    return function take(q) {
      var k = squeeze(q);
      if (keys[k]) return false;
      var ws = wordSet(q);
      for (var i = 0; i < sets.length; i++) if (jaccard(ws, sets[i]) >= 0.8) return false;
      keys[k] = 1; sets.push(ws);
      return true;
    };
  }

  function check(json, part, ctx) {
    var out = { fill: [], multi: [], dropped: 0 };
    (Array.isArray(json && json.fill) ? json.fill : []).forEach(function (f) {
      var q = cleanFill(f, part, ctx);
      if (q && ctx.take(q.q)) out.fill.push(q); else out.dropped++;
    });
    (Array.isArray(json && json.multi) ? json.multi : []).forEach(function (m) {
      var q = cleanMulti(m, part, ctx);
      if (q && ctx.take(q.q)) out.multi.push(q); else out.dropped++;
    });
    return out;
  }

  function pickQuota(lists, quotas, total) {
    var picked = [], rest = [];
    lists.forEach(function (list, i) {
      picked.push.apply(picked, list.slice(0, quotas[i]));
      rest.push.apply(rest, list.slice(quotas[i]));
    });
    return picked.concat(shuffle(rest)).slice(0, total);
  }

  /* ---------------- generate a paper ---------------- */

  function pool(tasks, limit, signal) {
    return new Promise(function (resolve, reject) {
      var next = 0, running = 0, done = 0, stopped = false;
      if (!tasks.length) { resolve(); return; }
      function launch() {
        while (!stopped && running < limit && next < tasks.length) {
          var t = tasks[next++];
          running++;
          t().then(function () {
            running--; done++;
            if (done === tasks.length) resolve(); else launch();
          }, function (e) { stopped = true; reject(e); });
        }
      }
      if (signal) signal.addEventListener('abort', function () { stopped = true; reject(abortError()); }, { once: true });
      launch();
    });
  }

  function generatePaper(opts, onProgress) {
    var signal = opts.signal;
    var report = function (o) { if (onProgress) onProgress(o); };

    return loadBook().then(function (book) {
      if (!book) throw fail('Load your PDF of the textbook first.', 'nobook');
      var stored = lsGet('gemini', null);
      if (!stored || !stored.key) throw fail('Add your Gemini API key first.', 'nokey');

      var chapters = opts.chapters.map(function (n) {
        return book.chapters.filter(function (c) { return c.n === n; })[0];
      });
      var missing = opts.chapters.filter(function (n, i) { return !chapters[i]; });
      if (missing.length) throw fail('Chapter ' + missing.join(', ') + ' was not found in your PDF.', 'nochapter');

      var model = stored.model || FALLBACK_MODEL;
      var listed = (stored.models || []).filter(function (m) { return m.id === model; })[0];
      var avoid = opts.avoid || [];
      var ctx = {
        key: stored.key, model: model, signal: signal,
        maxOut: Math.min(32768, (listed && listed.out) || 32768),
        chapters: opts.chapters.slice(),
        scope: squeeze(chapters.map(function (c) { return c.text; }).join(' ')),
        take: makeDeduper(avoid),
        note: function (msg) { report({ note: msg }); },
        avoidFor: function (part) {
          // only questions from this part's sections (or of unknown section) are worth listing
          var top = function (id) { return str(id).split('.').slice(0, 2).join('.'); };
          var tops = {};
          part.sections.forEach(function (x) { tops[top(x.id)] = 1; });
          var hasTops = Object.keys(tops).length > 0;
          var mine = avoid.filter(function (a) {
            if (a.ch && a.ch !== part.ch) return false;
            return !hasTops || !a.sec || tops[top(a.sec)];
          });
          return shuffle(mine.slice()).slice(0, 40).map(function (a) {
            var s = str(a.q).replace(/\s+/g, ' ').trim();
            return s.length > 160 ? s.slice(0, 157) + '…' : s;
          });
        }
      };

      var parts = planParts(chapters);
      var results = parts.map(function () { return { fill: [], multi: [] }; });
      var dropped = 0, failedParts = 0, done = 0, lastError = null;
      report({ stage: 'write', done: 0, total: parts.length, model: model });

      function runAndCheck(i, nf, nm) {
        return runPart(ctx, parts[i], nf, nm).then(function (json) {
          var got = check(json, parts[i], ctx);
          results[i].fill.push.apply(results[i].fill, got.fill);
          results[i].multi.push.apply(results[i].multi, got.multi);
          dropped += got.dropped;
        }, function (e) {
          if (FATAL[e.kind]) throw e;
          lastError = e;
          failedParts++;
          ctx.note('One part failed (' + e.message + ') The other parts will cover for it.');
        });
      }

      var first = parts.map(function (p, i) {
        return function () {
          return runAndCheck(i, p.nf + extra(p.nf, 2), p.nm + extra(p.nm, 1)).then(function () {
            done++;
            report({ stage: 'write', done: done, total: parts.length });
          });
        };
      });

      function count(field) { return results.reduce(function (a, r) { return a + r[field].length; }, 0); }

      function topUp(round) {
        var needF = FORMAT.fill - count('fill'), needM = FORMAT.multi - count('multi');
        if ((needF <= 0 && needM <= 0) || round > 2) return Promise.resolve();
        needF = Math.max(0, needF); needM = Math.max(0, needM);
        report({ stage: 'topup', round: round, needFill: needF, needMulti: needM });
        var order = parts.map(function (p, i) { return i; })
          .sort(function (a, b) { return parts[b].words - parts[a].words; })
          .slice(0, Math.min(2, parts.length));
        var targets = order.map(function (i) { return { i: i, words: parts[i].words }; });
        allocate(targets, 'nf', needF);
        allocate(targets, 'nm', needM);
        return pool(targets.filter(function (t) { return t.nf || t.nm; }).map(function (t) {
          return function () { return runAndCheck(t.i, t.nf ? t.nf + extra(t.nf, 2) : 0, t.nm ? t.nm + extra(t.nm, 1) : 0); };
        }), CONCURRENCY, signal).then(function () { return topUp(round + 1); });
      }

      return pool(first, CONCURRENCY, signal).then(function () {
        if (failedParts >= parts.length && lastError) throw lastError;   // nothing worked: say why
        return topUp(1);
      }).then(function () {
        report({ stage: 'check' });
        var fill = pickQuota(results.map(function (r) { return r.fill; }), parts.map(function (p) { return p.nf; }), FORMAT.fill);
        var multi = pickQuota(results.map(function (r) { return r.multi; }), parts.map(function (p) { return p.nm; }), FORMAT.multi);
        if (fill.length + multi.length < 10) {
          if (lastError) throw lastError;
          throw fail('Gemini did not write enough usable questions (' + (fill.length + multi.length) + '). Try again, or choose another model in the settings.', 'few');
        }
        return {
          fill: fill, multi: multi, model: model, chapters: opts.chapters.slice(),
          createdAt: Date.now(), dropped: dropped, failedParts: failedParts, parts: parts.length
        };
      });
    });
  }

  /* ---------------- DCIT 323: tests from the lecture weeks ---------------- */

  var PER_PART = 13;          // most questions one request is asked for, before the spares
  var CONCURRENCY_WEEKS = 3;  // the requests are small, so three at a time stays under the free tier's limit

  var SCHEMA_SINGLE = {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            question: { type: 'string' },
            options: {
              type: 'array', minItems: 4, maxItems: 4,
              items: {
                type: 'object',
                properties: { text: { type: 'string' }, correct: { type: 'boolean' } },
                required: ['text', 'correct']
              }
            },
            note: { type: 'string', description: 'One sentence explaining the right answer' }
          },
          required: ['question', 'options', 'note']
        }
      }
    },
    required: ['questions']
  };

  function weekSystem(subject) {
    return 'You write exam questions for ' + subject + ', a university course. ' +
      'Base every question only on the lecture notes you are given. ' +
      'Write in your own words. Reply with JSON only.';
  }

  function buildWeekPrompt(part, n, subject, avoid) {
    var L = [];
    L.push('LECTURE NOTES');
    L.push(subject + ', week ' + part.wk + ': ' + part.title);
    if (part.topics) L.push('Topics: ' + part.topics);
    L.push('Each note is a question students already practise (Q), its answer, and why.');
    L.push('<<<');
    part.facts.forEach(function (f, i) {
      L.push((i + 1) + '. Q: ' + str(f.q).trim() + ' | Answer: ' + str(f.a).trim() + ' | Why: ' + str(f.note).trim());
    });
    L.push('>>>');
    L.push('');
    L.push('TASK');
    L.push('Write exactly ' + n + ' new multiple-choice questions on these notes, for students revising week ' + part.wk + ' for their interim assessment.');
    L.push('');
    L.push('Every question:');
    L.push('- Has exactly 4 options, and exactly one of them is correct ("correct": true). The other three are plausible but clearly wrong according to the notes.');
    L.push('- Is answered by the notes. Do not test anything they do not cover.');
    L.push('- Differs from the questions in the notes: test the idea another way. Give a description and ask for the term, describe a short scenario, show a command or a line of code and ask what it does, ask which statement is true, or compare two ideas.');
    L.push('- Has options of similar length and style, so the right one does not stand out. Never use "all of the above", "none of the above", or options that refer to other options.');
    L.push('- Writes commands, code and file names exactly as they are typed, in plain text without Markdown.');
    L.push('- "note" is one sentence of at most 30 words that explains why the right answer is right. Never refer to options by letter or position.');
    L.push('Spread the questions over the whole list of notes and use your own words.');
    if (avoid.length) {
      L.push('');
      L.push('These questions were generated before. Write different ones:');
      avoid.forEach(function (a) { L.push('  * ' + a); });
    }
    return L.join('\n');
  }

  // One right option of four, like the IA. A fifth option is dropped (never the right one).
  function cleanSingle(m, part) {
    var q = str(m && (m.question || m.q)).replace(/\s+/g, ' ').trim();
    if (q.length < 12 || q.length > 420) return null;
    var opts = (Array.isArray(m.options) ? m.options : []).map(function (o) {
      return typeof o === 'string' ? { text: o.replace(/\s+/g, ' ').trim(), correct: false }
        : { text: str(o && o.text).replace(/\s+/g, ' ').trim(), correct: !!o && (o.correct === true || o.correct === 'true') };
    }).filter(function (o) { return o.text; });
    if (opts.filter(function (o) { return o.correct; }).length !== 1) return null;
    if (opts.length > 4) {
      // keep the one correct option plus 3 random wrong ones, exactly four total
      var correct = opts.filter(function (o) { return o.correct; });
      var wrong = shuffle(opts.filter(function (o) { return !o.correct; })).slice(3);
      opts = correct.concat(wrong);
    }
    if (opts.length !== 4) return null;
    var keys = opts.map(function (o) { return squeeze(o.text); });
    if (keys.some(function (k, i) { return !k || keys.indexOf(k) !== i; })) return null;
    if (opts.some(function (o) { return o.text.length > 220 || BAD_OPTION.test(o.text) || LETTER_REF.test(o.text); })) return null;
    var at = 0;
    opts.forEach(function (o, i) { if (o.correct) at = i; });
    return {
      wk: part.wk, q: q,
      options: opts.map(function (o) { return o.text; }),
      correct: 'ABCD'.charAt(at),
      note: cleanNote(m.note, '')
    };
  }

  function checkSingle(json, part, ctx) {
    var out = { single: [], dropped: 0 };
    var list = Array.isArray(json && json.questions) ? json.questions : Array.isArray(json) ? json : [];
    list.forEach(function (m) {
      var q = cleanSingle(m, part);
      if (q && ctx.take(q.q)) out.single.push(q); else out.dropped++;
    });
    return out;
  }

  // Share the questions out equally over the weeks, like the IA's ten per week; weeks with more
  // notes take any remainder. A week asked for more than PER_PART is cut into parts, each with
  // its own run of the week's notes, so the requests cover different material.
  function planWeeks(weeks, count) {
    var k = weeks.length;
    var quota = weeks.map(function () { return Math.floor(count / k); });
    var order = weeks.map(function (w, i) { return i; })
      .sort(function (a, b) { return weeks[b].facts.length - weeks[a].facts.length; });
    for (var r = 0; r < count % k; r++) quota[order[r]]++;
    var parts = [];
    weeks.forEach(function (w, i) {
      var pieces = Math.max(1, Math.min(Math.ceil(quota[i] / PER_PART), Math.floor(w.facts.length / 6)));
      var size = Math.ceil(w.facts.length / pieces);
      var mine = [];
      for (var p = 0; p < pieces; p++) {
        var facts = w.facts.slice(p * size, (p + 1) * size);
        if (!facts.length) continue;
        mine.push({ week: i, wk: w.n, title: w.title, topics: w.topics || '', facts: facts, words: facts.length, n: 0 });
      }
      allocate(mine, 'n', quota[i]);
      parts.push.apply(parts, mine.filter(function (p) { return p.n > 0; }));
    });
    return { parts: parts, quota: quota };
  }

  // opts: { weeks: [{ n, title, topics, facts: [{ q, a, note }] }], count, subject,
  //         avoid: [{ wk, q, gen }] (questions not to repeat; gen marks ones generated before), signal }
  function generateQuestions(opts, onProgress) {
    var signal = opts.signal;
    var report = function (o) { if (onProgress) onProgress(o); };
    var stored = lsGet('gemini', null);
    if (!stored || !stored.key) return Promise.reject(fail('Add your Gemini API key first.', 'nokey'));
    var weeks = (opts.weeks || []).filter(function (w) { return w && w.facts && w.facts.length; });
    if (!weeks.length) return Promise.reject(fail('There are no lecture notes for those weeks.', 'nonotes'));
    var count = Math.max(1, opts.count || 50);
    var subject = opts.subject || 'DCIT 323 Multimedia and Web Design';
    var model = stored.model || FALLBACK_MODEL;
    var listed = (stored.models || []).filter(function (m) { return m.id === model; })[0];
    var avoid = opts.avoid || [];
    var ctx = {
      key: stored.key, model: model, signal: signal,
      maxOut: Math.min(32768, (listed && listed.out) || 32768),
      schema: SCHEMA_SINGLE, system: weekSystem(subject),
      take: makeDeduper(avoid),
      note: function (msg) { report({ note: msg }); }
    };
    // questions generated before for this week; the bank's own are in the notes already
    function before(wk) {
      return shuffle(avoid.filter(function (a) { return a.gen && a.wk === wk; })).slice(0, 30).map(function (a) {
        var s = str(a.q).replace(/\s+/g, ' ').trim();
        return s.length > 160 ? s.slice(0, 157) + '…' : s;
      });
    }

    var plan = planWeeks(weeks, count);
    var parts = plan.parts;
    var got = parts.map(function () { return []; });
    var dropped = 0, failedParts = 0, done = 0, lastError = null;
    report({ stage: 'write', done: 0, total: parts.length, model: model });

    function runAndCheck(i, n) {
      return runPrompt(ctx, buildWeekPrompt(parts[i], n, subject, before(parts[i].wk))).then(function (json) {
        var r = checkSingle(json, parts[i], ctx);
        got[i].push.apply(got[i], r.single);
        dropped += r.dropped;
      }, function (e) {
        if (FATAL[e.kind]) throw e;
        lastError = e;
        failedParts++;
        ctx.note('One part failed (' + e.message + ') The other parts will cover for it.');
      });
    }

    function partsOf(i) { return parts.map(function (p, j) { return j; }).filter(function (j) { return parts[j].week === i; }); }
    function weekCount(i) { return partsOf(i).reduce(function (a, j) { return a + got[j].length; }, 0); }

    var first = parts.map(function (p, i) {
      return function () {
        return runAndCheck(i, p.n + extra(p.n, 2)).then(function () {
          done++;
          report({ stage: 'write', done: done, total: parts.length });
        });
      };
    });

    // A week still short asks again, from the part that came up shortest.
    function topUp(round) {
      var needs = weeks.map(function (w, i) { return Math.max(0, plan.quota[i] - weekCount(i)); });
      var need = needs.reduce(function (a, b) { return a + b; }, 0);
      if (!need || round > 2) return Promise.resolve();
      report({ stage: 'topup', round: round, need: need });
      var tasks = [];
      needs.forEach(function (k, i) {
        if (!k) return;
        var j = partsOf(i).sort(function (a, b) {
          return (got[a].length - parts[a].n) - (got[b].length - parts[b].n);
        })[0];
        tasks.push(function () { return runAndCheck(j, k + extra(k, 2)); });
      });
      return pool(tasks, CONCURRENCY_WEEKS, signal).then(function () { return topUp(round + 1); });
    }

    return pool(first, CONCURRENCY_WEEKS, signal).then(function () {
      if (failedParts >= parts.length && lastError) throw lastError;   // nothing worked: say why
      return topUp(1);
    }).then(function () {
      report({ stage: 'check' });
      // each week's share first; a week that is still short is made up from the others' spares
      var picked = [], spare = [];
      weeks.forEach(function (w, i) {
        var lists = partsOf(i).map(function (j) { return got[j]; });
        var take = pickQuota(lists, partsOf(i).map(function (j) { return parts[j].n; }), plan.quota[i]);
        picked = picked.concat(take);
        [].concat.apply([], lists).forEach(function (q) { if (take.indexOf(q) < 0) spare.push(q); });
      });
      if (picked.length < count) picked = picked.concat(shuffle(spare).slice(0, count - picked.length));
      if (picked.length < Math.min(10, count)) {
        if (lastError) throw lastError;
        throw fail('Gemini did not write enough usable questions (' + picked.length + '). Try again, or choose another model in the settings.', 'few');
      }
      picked.forEach(function (q, i) { q.id = 'g' + (i < 9 ? '0' : '') + (i + 1); });
      return {
        single: picked, model: model, weeks: weeks.map(function (w) { return w.n; }),
        createdAt: Date.now(), dropped: dropped, failedParts: failedParts, parts: parts.length
      };
    });
  }

  /* ---------------- generated papers ---------------- */

  function listPapers() {
    return idbGet('papers').then(function (p) { return Array.isArray(p) ? p : []; }).catch(function () { return []; });
  }

  function savePaper(paper, keepIds) {
    return listPapers().then(function (list) {
      list = [paper].concat(list.filter(function (p) { return p.id !== paper.id; }));
      if (list.length > MAX_PAPERS) {
        var keep = {};
        (keepIds || []).forEach(function (id) { keep[id] = 1; });
        var extraCount = list.length - MAX_PAPERS;
        for (var i = list.length - 1; i > 0 && extraCount > 0; i--) {
          if (!keep[list[i].id]) { list.splice(i, 1); extraCount--; }
        }
      }
      return idbSet('papers', list).then(function () { return list; });
    });
  }

  // A short plain-text answer for Ada, the guide (one request).
  function chat(system, question, signal) {
    var stored = lsGet('gemini', null);
    if (!stored || !stored.key) return Promise.reject(fail('Add your Gemini API key first.', 'nokey'));
    var model = stored.model || FALLBACK_MODEL;
    function body(thinking) {
      var gc = { maxOutputTokens: 700 };
      if (thinking) gc.thinkingConfig = { thinkingLevel: 'LOW' };
      return {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: String(question).slice(0, 600) }] }],
        generationConfig: gc
      };
    }
    function read(data) {
      var c = data && data.candidates && data.candidates[0];
      var text = ((c && c.content && c.content.parts) || [])
        .filter(function (p) { return p.text && !p.thought; })
        .map(function (p) { return p.text; }).join('').trim();
      return text.replace(/[*_#`]+/g, '').replace(/\s+/g, ' ').trim();
    }
    var path = '/models/' + encodeURIComponent(model) + ':generateContent';
    return gfetch('POST', path, stored.key, body(true), signal, model).then(read).catch(function (e) {
      if (e.kind === 'bad' && e.status === 400) return gfetch('POST', path, stored.key, body(false), signal, model).then(read);
      throw e;
    });
  }

  function status() {
    return loadBook().then(function (book) {
      return { book: summary(book), key: keyInfo(), fileProtocol: location.protocol === 'file:' };
    });
  }

  window.KernelGen = {
    FORMAT: FORMAT,
    status: status,
    readPdf: readPdf,
    forgetBook: forgetBook,
    keyInfo: keyInfo,
    saveKey: saveKey,
    setModel: setModel,
    forgetKey: forgetKey,
    generatePaper: generatePaper,
    generateQuestions: generateQuestions,
    listPapers: listPapers,
    savePaper: savePaper,
    chat: chat,
    // exposed for tests
    _internal: { toLines: toLines, headerOf: headerOf, planParts: planParts, cleanFill: cleanFill, cleanMulti: cleanMulti,
      cleanSingle: cleanSingle, planWeeks: planWeeks, buildWeekPrompt: buildWeekPrompt, loadBook: loadBook }
  };
})();
