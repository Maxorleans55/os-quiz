/* ============================================================
   Ada — the 3D guide for DCIT Prep
   - a full-length 3D character who walks in along the bottom of
     the page, walks over to each thing she explains and points
     at it, then walks off again when you close her
   - talks (browser voice) with lip-synced mouth shapes, from a
     speech balloon beside her head
   - gestures, turns, hops; click her to talk, drag to spin her,
     and her head follows your mouse
   - answers questions about the app: built-in answers first,
     Gemini (with the user's key) for anything else
   - congratulates and motivates after every finished paper
   The 3D model loads only when she is first needed.
   ============================================================ */

const STORE = 'kernel-exam/v2';
const AI_STUDIO = 'https://aistudio.google.com/apikey';
const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const narrow = () => window.innerWidth < 640;

/* ---------------- small helpers ---------------- */

function prefs() {
  try { return JSON.parse(localStorage.getItem(STORE + ':guide') || '{}') || {}; } catch (e) { return {}; }
}
function setPref(k, v) {
  const p = prefs(); p[k] = v;
  try { localStorage.setItem(STORE + ':guide', JSON.stringify(p)); } catch (e) { /* ignore */ }
}
function icon(name) { return '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"></use></svg>'; }
function el(tag, cls, html) { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const clamp = (lo, v, hi) => Math.max(lo, Math.min(hi, v));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const idle = (fn) => (window.requestIdleCallback ? window.requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 200));
const app = () => window.KernelApp || null;
const screen = () => document.body.getAttribute('data-screen') || 'home';

/* ---------------- what Ada knows ---------------- */

// The course on screen, from the app (DCIT 301 or DCIT 323)
const course = () => (app() && app().course && app().course()) || { id: 'dcit301', code: 'DCIT 301', name: 'Operating Systems' };
const is323 = () => course().id === 'dcit323';

// An entry with course: '...' only answers on that course; a function a(c) answers for the course c.
const KB = [
  { keys: ['hello', 'hi', 'hey', 'who are you', 'your name', 'ada', 'good morning', 'good evening'],
    a: (c) => "Hi! I'm Ada, your guide to DCIT Prep. You're on " + c.code + ' ' + c.name + '. Ask me how the papers work, how marking works, or how to switch course.', g: 'wave' },
  { keys: ['what is this', 'what can', 'app do', 'dcit prep', 'kernel exam', 'how does this work', 'how does it work', 'use this app', 'help', 'what do i do'],
    a: (c) => c.id === 'dcit323'
      ? 'DCIT Prep gives you timed, self-marked practice papers for your DCIT courses. For DCIT 323 the IA practice paper has 50 multiple-choice questions from lecture weeks 1 to 5 in an hour, and every attempt is a different mix. With a free Gemini key, Gemini can also write new questions on any week.'
      : 'DCIT Prep gives you timed, self-marked practice papers for your DCIT courses. For DCIT 301 each paper has 40 fill-in and 20 multiple-choice questions in an hour, and with your PDF and a free Gemini key you can generate a fresh paper from any chapter.',
    g: 'explain' },
  { keys: ['course', 'courses', 'switch course', 'change course', 'other course', 'dcit 301', 'dcit301', 'dcit 323', 'dcit323', 'operating systems', 'web design', 'multimedia'],
    a: (c) => 'The tabs at the top of the page are your courses: DCIT 301 Operating Systems and DCIT 323 Multimedia and Web Design. You are on ' + c.code + '. Each course keeps its own papers and past attempts.',
    g: 'pointUp', show: '#courses' },
  { keys: ['how many questions', 'format', 'sections', 'section a', 'section b', 'multiple choice', 'fill in', 'fill-in', 'two or three', 'one answer'],
    a: (c) => c.id === 'dcit323'
      ? 'The IA practice paper has 50 multiple-choice questions, ten from each lecture week, and each has exactly one right option. Each week also has its own 20-question test.'
      : 'Every paper has Section A, 40 fill-in-the-blank questions, then Section B, 20 multiple-choice questions. Each multiple-choice question has two or three correct options, and you need all of them for the mark.',
    g: 'explain' },
  { keys: ['time', 'timer', 'hour', 'minutes', 'clock', 'time up', 'runs out', 'countdown', 'how long'],
    a: (c) => c.id === 'dcit323'
      ? 'The IA practice paper gives you one hour for 50 questions, and a week test 24 minutes for 20. The clock turns red with five minutes left, and at zero the paper is marked automatically.'
      : 'A full paper gives you one hour; one section alone gives you less. The clock turns red with five minutes left, and at zero the paper is marked automatically.',
    g: 'explain' },
  { keys: ['ia', 'interim', 'interim assessment', 'combined', 'combined test', 'all weeks', 'whole scope', 'ia paper', 'practice paper'],
    a: 'The IA practice paper is the combined test: 50 questions from lecture weeks 1 to 5, ten from each week, mixed together, in one hour. Questions you have seen least come first, so each attempt is different.',
    g: 'pointDown', show: '#paper-dcit323-ia', course: 'dcit323' },
  { keys: ['week', 'weeks', 'week test', 'one week', 'single week', 'pick weeks', 'choose weeks', 'your own test', 'specific week', 'week 1', 'week 2', 'week 3', 'week 4', 'week 5'],
    a: 'Every lecture week has its own 20-question test, in 24 minutes. To mix just some weeks, tick them on the Your own test card: you get 50 questions in an hour, shared out over those weeks.',
    g: 'pointDown', show: '#paper-dcit323-pick', course: 'dcit323' },
  { keys: ['slides', 'lecture', 'lecturer', 'where questions', 'where do the questions', 'source', 'dr soli'],
    a: 'The DCIT 323 questions were written from the lecture slides for weeks 1 to 5: the web and HTTP, Git and JavaScript, TypeScript, Node.js and npm, and building an API. Each answer comes with a short note. You never upload the slides, not even to generate new questions.',
    g: 'explain', course: 'dcit323' },
  { keys: ['start', 'begin', 'take a paper', 'take the exam', 'take a test', 'practice', 'practise', 'first paper'],
    a: (c) => c.id === 'dcit323'
      ? 'Press Start the paper on the IA practice paper for the full IA, or start a week test or Your own test below it.'
      : 'Pick a paper and press Start the paper, or Generate a new paper once your PDF and key are set up.',
    g: 'pointDown', show: '#papers' },
  { keys: ['mark', 'marked', 'marking', 'grading', 'score', 'spelling', 'capital', 'correct answer', 'accepted', 'typo'],
    a: (c) => c.id === 'dcit323'
      ? 'Each question has one right option. Pick it, by tapping or with the keys A to D, and you get the mark. You can change your answer until the paper is marked.'
      : 'Fill-in answers ignore capital letters, punctuation, hyphens and spaces, so CPU-bound and cpu bound both count. For multiple choice, tick every correct option and nothing else.',
    g: 'explain' },
  { keys: ['instant feedback', 'feedback', 'check each', 'check answer', 'study mode', 'check as i go'],
    a: 'Turn on Instant feedback before you start and you can check each answer as you go. Otherwise the whole paper is marked at the end, like a real exam.', g: 'pointUp', show: '.switch' },
  { keys: ['generate', 'new questions', 'new paper', 'fresh', 'different questions', 'same questions', 'more questions'],
    a: 'Press Generate a new paper. Gemini reads the chapter from your PDF and writes 40 fill-in and 20 multiple-choice questions, and every one is checked before you see it. It takes one to three minutes.', g: 'explain', show: '.gen-btn', course: 'dcit301' },
  { keys: ['generate', 'new questions', 'new paper', 'new test', 'fresh', 'different questions', 'same questions', 'more questions', 'repeat', 'generate with gemini'],
    a: 'Press Generate with Gemini on any test. Gemini writes new questions on its weeks in the IA’s style, one right answer out of four, and I check every one before you see it. It needs a free Gemini key and takes about a minute.',
    g: 'explain', show: '#paper-dcit323-ia .gen-btn', course: 'dcit323' },
  { keys: ['key', 'api key', 'gemini', 'gemini key', 'need a key', 'need a gemini key', 'need key'],
    a: 'You don’t need a key for the built-in DCIT 323 tests. A free Gemini key lets Gemini write new questions on any week for you, and lets me answer any question you type.',
    g: 'explain', course: 'dcit323', action: { label: 'Open Google AI Studio', href: AI_STUDIO, icon: 'external-link' } },
  { keys: ['key', 'api key', 'gemini', 'google ai studio', 'ai studio', 'get a key', 'create key', 'create a key', 'api', 'google studio'],
    a: "A Gemini key is free. Tap Open Google AI Studio, sign in with your Google account, press Create API key and copy it. Then paste it in the setup panel above the papers and press Save key. With a key I can answer almost any question.", g: 'pointUp',
    action: { label: 'Open Google AI Studio', href: AI_STUDIO, icon: 'external-link' }, show: '#step-key' },
  { keys: ['key safe', 'store my key', 'where is my key', 'share my key', 'remove key', 'delete key', 'is my key'],
    a: 'Your key is saved only in this browser and is sent only to Google. Remove it any time with Remove key in the setup panel above the papers.', g: 'nod' },
  { keys: ['free', 'cost', 'pay', 'money', 'price', 'quota', 'limit', 'daily', 'how much'],
    a: (c) => c.id === 'dcit323'
      ? 'DCIT Prep is free, and the built-in DCIT 323 tests need no key. Generating new questions uses the free Gemini tier: a week test takes two requests and the IA paper five.'
      : "The free Gemini tier is enough. Each paper uses two to four requests. If you reach the daily limit, it resets at midnight Pacific time, or you can choose another model.",
    g: 'explain' },
  { keys: ['pdf', 'textbook', 'book', 'load', 'upload', 'file', 'chapters found', 'silberschatz'],
    a: "Open New questions from your textbook and choose your PDF of Operating System Concepts. I read it right in your browser, it's never uploaded, and I find every chapter by myself.", g: 'pointUp', show: '#step-book', course: 'dcit301' },
  { keys: ['privacy', 'private', 'uploaded', 'my data', 'stored', 'data', 'safe'],
    a: (c) => c.id === 'dcit323'
      ? 'Everything stays in this browser: your answers, your history and your key. When you generate, only the notes for the weeks you chose are sent to Gemini.'
      : "Everything stays in this browser: your answers, your history, and for DCIT 301 your PDF's chapter text and your key. Only the chapter text you generate from is sent to Gemini.",
    g: 'nod' },
  { keys: ['scope', 'exam scope', 'change scope', 'ta alex', 'alex', 'which chapters', 'what chapters', 'chapters for the exam',
      'on the exam', 'in the exam', 'examinable', 'syllabus', 'exam cover', 'covered in class', 'add chapter', 'remove chapter'],
    a: "TA Alex said in class that the exam covers chapters 1 to 4 and 6, so that's the scope here. You can change it with Change scope above the papers, for example to practise chapter 5, but anything outside TA Alex's scope may not come up in the exam.",
    g: 'explain', show: '#scope-bar', course: 'dcit301',
    action: { label: 'Change scope', icon: 'settings-2', run: () => { if (window.KernelApp && window.KernelApp.scope) window.KernelApp.scope(); } } },
  { keys: ['scope', 'exam scope', 'what is on the ia', 'on the ia', 'in the ia', 'examinable', 'syllabus', 'exam cover', 'which weeks', 'what weeks',
      'which chapters', 'what chapters', 'on the exam', 'in the exam', 'topics', 'what to study', 'what to read'],
    a: 'The DCIT 323 IA covers lecture weeks 1 to 5, as 50 multiple-choice questions in an hour. The IA practice paper follows that: ten questions from each week.',
    g: 'explain', show: '#scope-bar', course: 'dcit323' },
  { keys: ['chapter', 'any chapter', 'other chapter', 'custom', 'your own paper', 'deadlock', 'memory', 'pick chapters'],
    a: 'Use the Your own paper card: tick up to four chapters from your PDF and press Generate. You get a full 40 plus 20 paper on just those chapters.', g: 'pointDown', show: '#paper-custom', course: 'dcit301' },
  { keys: ['history', 'past attempts', 'previous', 'old papers', 'review', 'revisit', 'go back', 'solved'],
    a: 'Every finished paper is saved under Past attempts with all your answers. Open one to review it, take it again, or retry only the questions you missed. Each course keeps its own list.', g: 'pointDown', show: '#history' },
  { keys: ['retry', 'missed', 'mistakes', 'wrong ones', 'again', 'redo'],
    a: 'On the results page, press Retry the ones I missed for a short paper of just the questions you got wrong. Take the paper again gives you a fresh paper.', g: 'explain' },
  { keys: ['resume', 'leave', 'pause', 'continue', 'unfinished', 'close the tab', 'save and leave'],
    a: 'Press Save and leave at the top to pause. Your answers and the clock are saved, and the paper shows Resume when you come back.', g: 'nod' },
  { keys: ['jump', 'strip', 'slice', 'navigate', 'previous question', 'skip', 'arrow', 'keyboard', 'shortcut'],
    a: 'The strip above each question is your whole paper, one slice per question. Tap any slice to jump to it, or use the arrow keys. On a keyboard, A to E picks an option.', g: 'explain' },
  { keys: ['accurate', 'wrong answer', 'mistake in', 'trust', 'reliable', 'error in question', 'incorrect question'],
    a: (c) => c.id === 'dcit323'
      ? 'The built-in DCIT 323 questions were written from the lecture slides, and each note explains the answer. Gemini writes generated ones from those same notes and I check them, but if one looks off, check that week’s slides and trust them.'
      : "Gemini writes the questions and I check them automatically: every answer must appear in the chapter, and the format must be right. If one looks off, its note gives the section, so check the book there.",
    g: 'think' },
  { keys: ['slow', 'taking long', 'stuck', 'loading', 'waiting'],
    a: 'Generating usually takes one to three minutes because Gemini writes 60 questions. If Gemini asks us to slow down, I wait and retry by myself. You can press Stop at any time.', g: 'think', course: 'dcit301' },
  { keys: ['slow', 'taking long', 'stuck', 'loading', 'waiting'],
    a: 'Generating takes about a minute: Gemini writes the questions week by week, and I check each one. If Gemini asks us to slow down, I wait and retry by myself. You can press Stop at any time.', g: 'think', course: 'dcit323' },
  { keys: ['error', 'failed', 'not working', 'could not', 'problem', 'broken', 'doesnt work', "doesn't work"],
    a: "When a paper can't be made, the message says why. A rejected key means copying it again from AI Studio, and a network error means checking your connection. The built-in questions always work.", g: 'shrug' },
  { keys: ['localhost', 'npx', 'serve', 'run locally', 'server', 'offline'],
    a: 'Once you have opened DCIT Prep, the built-in papers work offline. To read your DCIT 301 PDF the site must run on a server: in the os-quiz folder run npx serve . and open localhost:3000.', g: 'explain' },
  { keys: ['voice', 'mute', 'sound', 'quiet', 'stop talking', 'loud'],
    a: 'Tap the speaker button in my speech balloon to turn my voice on or off. My words always appear there too.', g: 'nod' },
  { keys: ['spin', 'turn around', 'drag', 'dance', 'walk', 'click you', 'move you', 'where do you go'],
    a: "Drag me sideways to spin me round, or click me to say hi. When you close my balloon I walk off, and Ask Ada brings me straight back.", g: 'hop' },
  { keys: ['microphone', 'mic', 'by voice', 'speak to you', 'talk to you'],
    a: 'Tap the microphone and ask your question out loud. It works in Chrome and Edge.', g: 'nod' },
  { keys: ['tour', 'show me around', 'guide me', 'walkthrough', 'tutorial', 'how to use', 'show me how'],
    a: "Sure! I'll walk you through everything.", g: 'wave', action: { label: 'Start the tour', run: 'tour', icon: 'map' } },
  { keys: ['clear', 'reset', 'delete history', 'start over', 'remove pdf', 'remove the pdf'],
    a: 'Clear history is at the top of Past attempts and clears only this course. Remove PDF and Remove key are in the DCIT 301 setup panel.', g: 'explain' },
  { keys: ['thank', 'thanks', 'great', 'awesome', 'cool', 'nice', 'love'],
    a: "You're welcome! Keep going: every paper makes the next one easier.", g: 'thumbsUp' },
  { keys: ['pass mark', 'pass', 'good score', 'grade', 'percent'],
    a: 'I count 60 percent as a pass and 80 percent as a strong pass. After each paper, retry the ones you missed and watch your score climb.', g: 'explain' },
  { keys: ['install', 'installing', 'home screen', 'add to home', 'apk', 'play store', 'app store', 'android', 'iphone', 'ipad', 'download the app', 'phone app'],
    a: "You can install DCIT Prep like an app. It then opens from your home screen, and the built-in papers work offline. Tap Install the app and I'll show you how on your phone or computer.",
    g: 'thumbsUp', action: { label: 'Install the app', icon: 'download', run: () => { if (window.KernelInstall) window.KernelInstall.open(); } } },
  { keys: ['phone', 'mobile', 'tablet', 'small screen'],
    a: 'DCIT Prep works on phones too. Tap the slices in the strip to move around, and tap Ask Ada whenever you need me.', g: 'nod' },
  { keys: ['motivate', 'motivation', 'tired', 'give up', 'hard', 'difficult', 'scared', 'nervous', 'exam tomorrow', 'ia tomorrow'],
    a: "You're doing better than you think. Take one paper at a time, read the notes on the ones you miss, and retry them. Small steps add up, and I'm cheering for you!", g: 'cheer' }
];

const STOP = new Set('a an the to of and or is are do does i me my you your it in on for with can how what why where when this that be please would could should'.split(' '));
function words(s) {
  return String(s).toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/)
    .map((w) => w.replace(/(ing|ed|es|s)$/, '')).filter((w) => w && !STOP.has(w));
}
function matchKB(q) {
  const text = ' ' + String(q).toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ') + ' ';
  const toks = new Set(words(q));
  const here = course().id;
  let best = null, bestScore = 0;
  KB.forEach((e) => {
    if (e.course && e.course !== here) return;
    let score = 0;
    e.keys.forEach((k) => {
      if (k.indexOf(' ') >= 0) { if (text.indexOf(' ' + k + ' ') >= 0 || text.indexOf(' ' + k) >= 0) score += 3; }
      else if (toks.has(words(k)[0] || k)) score += 1.2;
    });
    if (score > bestScore) { bestScore = score; best = e; }
  });
  return { entry: best, score: bestScore };
}
const answerText = (e) => (typeof e.a === 'function' ? e.a(course()) : e.a);

// What Gemini is told about the app when Ada can't answer from the list above.
function appFacts() {
  const c = course();
  const L = [
    'You are Ada, the friendly 3D guide who walks around inside DCIT Prep, a practice-exam web app for DCIT courses at the University of Ghana: DCIT 301 Operating Systems and DCIT 323 Multimedia and Web Design. Tabs at the top of the home page switch course; each course has its own papers and past attempts.',
    'The student is on ' + c.code + ' ' + c.name + '.',
    'Facts about the app:'
  ];
  if (c.id === 'dcit323') {
    L.push('- DCIT 323: the IA covers lecture weeks 1 to 5 (1 Intro to multimedia and the web: client-server, three tiers, browsers, URLs, DNS, HTTP and HTTPS, hosting, media formats; 2 Git and JavaScript essentials; 3 Introduction to TypeScript; 4 Node.js and npm; 5 Building an API with Node.js: node:http, routing, JSON, CORS, Express, middleware, MongoDB). The IA is 50 multiple-choice questions in an hour.');
    L.push('- Papers: the IA practice paper (the combined test) draws 50 questions, ten per week, mixed, one hour. Each week has its own 20-question test in 24 minutes. Your own test: tick any weeks to get 50 questions in an hour from just those. Every question has exactly one right option; options are shuffled each attempt and the least-seen questions come first. The bank has over 400 questions written from the slides; no PDF or key is needed for them.');
    L.push('- New questions: with a free Gemini API key from Google AI Studio (https://aistudio.google.com/apikey), pasted in the New questions with Gemini panel above the papers, Generate with Gemini on any test (the IA paper, a week test or Your own test) writes new questions on its weeks in the same format, one right answer of four, checked automatically, in about a minute. Nothing is uploaded: Gemini works from the notes behind the built-in questions. A week test uses two requests and the IA paper five; the free daily quota resets at midnight Pacific time.');
  } else {
    L.push('- DCIT 301 papers follow the textbook Operating System Concepts (9th edition). Each paper: Section A has 40 fill-in-the-blank questions, Section B has 20 multiple-choice questions with 2 or 3 correct options (all must be ticked). Built-in papers: Foundations (chapters 1-3), Threads (chapter 4), CPU Scheduling (chapter 6). The Your own paper card lets you tick up to four chapters.');
    L.push("- Exam scope: TA Alex said in class that the exam covers chapters 1-4 and 6, which is the default scope. Students can change their scope with Change scope above the papers; a chapter they add gets its own card whose papers Gemini writes from the PDF. Whenever scope comes up, add the caution that chapters outside TA Alex's scope may not be examined.");
    L.push('- New papers: the user loads their own PDF of the textbook (read in the browser, never uploaded) and pastes a free Gemini API key from Google AI Studio (https://aistudio.google.com/apikey). Press Generate a new paper; Gemini writes the questions in 1 to 3 minutes; every question is checked automatically. Each paper uses 2 to 4 Gemini requests; the free daily quota resets at midnight Pacific time.');
    L.push('- Fill-in marking ignores case, punctuation, hyphens and spaces. To read a PDF the site must run on a local server (npx serve .).');
  }
  L.push('- Everywhere: the clock turns red with five minutes left and the paper is marked automatically at zero. Instant feedback mode checks each answer as you go. Results show every answer with a note, a breakdown, Retry the ones I missed and Take the paper again. Past attempts can be reopened. Save and leave pauses a paper. The strip of slices above a question jumps to any question; keys A to E pick options.');
  L.push('Answer in at most 70 words, in plain text without markdown, warmly and simply. You may also answer short questions about the course topics in two or three sentences. For anything unrelated, say kindly that you help with DCIT Prep and studying for these courses.');
  return L.join('\n');
}

/* ---------------- tour ---------------- */

const TOUR_START = { text: "Hi, I'm Ada! I'll show you around DCIT Prep. It takes about a minute, and you can stop whenever you like.", g: 'wave', mood: { happy: 0.9 } };
const TOUR_COURSES = { target: '#courses', text: 'These tabs are your DCIT courses. Each one keeps its own papers and past attempts, so switch whenever you like.', g: 'explain' };
const TOUR_END = { text: "That's the tour! Ask me anything about the app: type below or tap the mic. After every paper I'll tell you how you did. Good luck, you've got this!", g: 'cheer', mood: { happy: 1 } };

const TOUR_301 = [
  TOUR_START, TOUR_COURSES,
  { target: '#hero-gantt', text: "These bars are the papers, laid out across the book's chapters like a CPU schedule. Tap one to jump straight to it." },
  { target: '#scope-bar', text: "This is the exam scope: TA Alex said in class that the exam covers chapters 1 to 4 and 6. You can change it to practise other chapters, but anything outside TA Alex's scope may not come up in the exam.", g: 'explain' },
  { target: '#sets .paper', text: 'Each paper is a real exam: 40 fill-in questions, then 20 multiple-choice questions with two or three right answers, and one hour on the clock.', g: 'explain' },
  { target: '#gen', text: "Want a brand-new paper every time? This panel sets that up. You need two things: your PDF of the textbook and a free Gemini key.", open: '#gen' },
  { target: '#step-book', text: "First, choose your PDF here. I read it right in your browser, so the book never leaves your computer.", open: '#gen' },
  { target: '#step-key', text: "Next, the Gemini key. No key yet? Tap Create a free key. Google AI Studio opens: sign in, press Create API key, copy it, then paste it here and press Save key.", open: '#gen',
    action: { label: 'Open Google AI Studio', href: AI_STUDIO, icon: 'external-link' } },
  { target: '#paper-threads .gen-btn, #sets .gen-btn', text: 'Then press Generate a new paper. Gemini writes 60 fresh questions from the chapter in a minute or two, and I check every one before you see it.' },
  { target: '#paper-custom', text: 'Studying another chapter? Tick up to four chapters here and generate your own paper.' },
  { target: '.switch', text: "Turn on instant feedback if you'd like to check each answer as you go." },
  { target: '#history', text: 'Every paper you finish lands here with all your answers, so you can go back over it any time.' },
  TOUR_END
];

const TOUR_323 = [
  TOUR_START, TOUR_COURSES,
  { target: '#hero-gantt', text: 'These bars are the five lecture weeks the IA covers. Tap a week to jump to its test.' },
  { target: '#scope-bar', text: 'The IA covers lecture weeks 1 to 5, as 50 multiple-choice questions in an hour. Every question here was written from those slides.', g: 'explain' },
  { target: '#paper-dcit323-ia', text: 'This is the combined test: 50 questions, ten from each week, mixed together, in one hour, just like the IA. Each attempt draws a new mix.', g: 'explain' },
  { target: '#paper-dcit323-pick', text: 'Want to focus? Tick the weeks you want here and get a test from just those weeks.' },
  { target: '#paper-dcit323-w1', text: 'Every week also has its own 20-question test, for a quick check after you revise it.' },
  { target: '#gen', text: 'Want even more questions? Add a free Gemini key here, then press Generate with Gemini on any test. Gemini writes new questions on its weeks, and I check every one before you see it.', open: '#gen',
    action: { label: 'Open Google AI Studio', href: AI_STUDIO, icon: 'external-link' } },
  { target: '.switch', text: "Turn on instant feedback if you'd like to check each answer as you go." },
  { target: '#history', text: 'Every paper you finish lands here with all your answers, so you can go back over it any time.' },
  TOUR_END
];

let TOUR = TOUR_301;
const tourFor = () => (is323() ? TOUR_323 : TOUR_301);

/* ---------------- DOM ---------------- */

const ui = {};
function build() {
  const launcher = el('button', 'guide-launcher', '<img src="img/ada-avatar.webp" alt="" width="56" height="56"><span class="guide-launcher-text">Ask Ada</span>');
  launcher.type = 'button';
  launcher.setAttribute('aria-label', 'Ask Ada, your guide');
  launcher.setAttribute('aria-expanded', 'false');

  const hello = el('div', 'guide-hello');
  hello.hidden = true;
  hello.setAttribute('role', 'status');

  // Ada herself: a transparent full-length canvas that walks along the bottom of the page
  const layer = el('div', 'ada-layer');
  layer.innerHTML =
    '<div class="ada" hidden>' +
      '<div class="ada-body"></div>' +
      '<img class="ada-still" src="img/ada-hero.webp" alt="" hidden>' +
    '</div>' +
    '<button type="button" class="ada-hit" hidden aria-label="Ada, your guide. Click to talk to her, or drag to spin her around."></button>';

  // her speech balloon
  const panel = el('section', 'guide');
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-labelledby', 'guide-name');
  panel.dataset.side = 'left';
  panel.innerHTML =
    '<div class="guide-main">' +
      '<header class="guide-head">' +
        '<h2 class="guide-name" id="guide-name">Ada <span>your guide</span></h2>' +
        '<div class="guide-tools">' +
          '<button type="button" class="guide-icon-btn" data-g="voice" aria-pressed="true" aria-label="Voice on">' + icon('volume-2') + '</button>' +
          '<button type="button" class="guide-icon-btn" data-g="close" aria-label="Close Ada">' + icon('x') + '</button>' +
        '</div>' +
      '</header>' +
      '<div class="guide-bubble" aria-live="polite"><p class="guide-text"></p><div class="guide-actions"></div></div>' +
      '<nav class="guide-tour" hidden aria-label="Tour">' +
        '<button type="button" class="btn quiet sm" data-g="back" aria-label="Back">' + icon('arrow-left') + 'Back</button>' +
        '<span class="guide-step"></span>' +
        '<button type="button" class="btn sm" data-g="next">Next' + icon('arrow-right') + '</button>' +
      '</nav>' +
      '<form class="guide-ask" autocomplete="off">' +
        '<label class="sr-only" for="guide-q">Ask Ada about the app</label>' +
        '<input id="guide-q" class="guide-input" type="text" placeholder="Ask me about the app" enterkeyhint="send">' +
        '<button type="button" class="guide-icon-btn" data-g="mic" aria-label="Ask by voice" hidden>' + icon('mic') + '</button>' +
        '<button type="submit" class="guide-icon-btn is-solid" aria-label="Send">' + icon('send') + '</button>' +
      '</form>' +
      '<div class="guide-chips" role="list" aria-label="Suggested questions"></div>' +
    '</div>';

  const spot = el('div', 'guide-spot');
  spot.hidden = true;
  spot.setAttribute('aria-hidden', 'true');

  document.body.appendChild(spot);
  document.body.appendChild(layer);
  document.body.appendChild(panel);
  document.body.appendChild(hello);
  document.body.appendChild(launcher);

  Object.assign(ui, {
    launcher, hello, panel, spot, layer,
    launcherText: launcher.querySelector('.guide-launcher-text'),
    ada: layer.querySelector('.ada'),
    body: layer.querySelector('.ada-body'),
    still: layer.querySelector('.ada-still'),
    hit: layer.querySelector('.ada-hit'),
    text: panel.querySelector('.guide-text'),
    actions: panel.querySelector('.guide-actions'),
    tour: panel.querySelector('.guide-tour'),
    step: panel.querySelector('.guide-step'),
    back: panel.querySelector('[data-g="back"]'),
    next: panel.querySelector('[data-g="next"]'),
    voiceBtn: panel.querySelector('[data-g="voice"]'),
    mic: panel.querySelector('[data-g="mic"]'),
    form: panel.querySelector('.guide-ask'),
    input: panel.querySelector('.guide-input'),
    chips: panel.querySelector('.guide-chips')
  });

  ['How do I get a Gemini key?', 'How do I make a new paper?', 'How is my answer marked?', 'Show me around'].forEach((q) => {
    const c = el('button', 'guide-chip', esc(q));
    c.type = 'button';
    c.setAttribute('role', 'listitem');
    c.addEventListener('click', () => ask(q));
    ui.chips.appendChild(c);
  });
}

/* ---------------- her 3D body (loaded on demand) ---------------- */

let stage = null, stageLoading = null;
function loadStage() {
  if (stageLoading) return stageLoading;
  layoutActor();
  ui.launcher.classList.add('is-loading');
  ui.launcherText.textContent = 'Ada is on her way';
  stageLoading = import('./guide-stage.js')
    .then((m) => m.createStage(ui.body, {
      reducedMotion: reduce,
      maxDpr: 2,
      width: actor.size, height: actor.size,
      onProgress: (f) => { ui.launcherText.textContent = 'Ada is on her way, ' + Math.round(f * 100) + '%'; }
    }))
    .then((s) => {
      stage = s;
      stage.resize(actor.size, actor.size);
      ui.ada.classList.add('is-live');
      applyMood(currentMood, null);
      return s;
    })
    .catch(() => {
      ui.still.hidden = false;      // no WebGL or no model: her picture stands in, and she still talks
      ui.ada.classList.add('is-still');
      return null;
    })
    .then((s) => {
      ui.launcher.classList.remove('is-loading');
      ui.launcherText.textContent = 'Ask Ada';
      return s;
    });
  return stageLoading;
}

let currentMood = { happy: 0.4 };
function applyMood(mood, gesture) {
  currentMood = mood || currentMood;
  if (!stage) return;
  stage.setMood(currentMood);
  if (gesture) stage.gesture(gesture === 'pointDown' ? 'explain' : gesture);
}

/* ---------------- moving around the page ---------------- */

// x: where her feet are, in px from the left edge of the window
const actor = { x: null, size: 0, present: false, wanted: false, leaving: false, walking: false };

function sizeFor() {
  const vh = window.innerHeight;
  if (narrow()) return Math.round(Math.min(vh * 0.42, clamp(200, vh * 0.36, 300)));
  return Math.round(Math.min(vh * 0.62, clamp(330, vh * 0.58, 520)));
}
const reach = () => actor.size * 0.16;                 // half her width, hands included
const homeX = () => window.innerWidth - reach() - (narrow() ? 2 : 14);
function clampX(x) { const m = reach() + 2; return clamp(m, x, window.innerWidth - m); }
const floorY = () => ui.layer.clientHeight || window.innerHeight;

function layoutActor() {
  const s = sizeFor();
  if (s !== actor.size) {
    actor.size = s;
    ui.ada.style.width = ui.ada.style.height = s + 'px';
    if (stage) stage.resize(s, s);
    document.documentElement.style.setProperty('--ada-room', Math.round(s * 0.86) + 'px');
  }
  if (actor.present && !actor.walking && !actor.leaving) {
    // on phones she keeps to a corner so her balloon has room beside her
    if (narrow()) actor.x = actor.x < window.innerWidth / 2 ? reach() + 2 : homeX();
    actor.x = clampX(actor.x);
  }
  placeActor();
}

function placeActor() {
  if (actor.x == null) actor.x = homeX();
  const s = actor.size;
  ui.ada.style.transform = 'translate3d(' + (actor.x - s / 2).toFixed(1) + 'px,0,0)';
  // the part you can click: her head and body down to the hips; anything behind her legs stays clickable
  const top = stage ? (stage.project('headTop') || { y: s * 0.15 }).y : s * 0.2;
  const hips = stage ? (stage.project('hips') || { y: s * 0.55 }).y : s * 0.6;
  ui.hit.style.width = Math.round(s * 0.24) + 'px';
  ui.hit.style.height = Math.round(Math.max(s * 0.2, hips - top + s * 0.04)) + 'px';
  ui.hit.style.transform = 'translate3d(' + (actor.x - s * 0.12).toFixed(1) + 'px,' + Math.round(floorY() - s + top) + 'px,0)';
  if (!actor.walking) placeBubble();
}

let walkToken = 0;
function walkTo(x, opts) {
  opts = opts || {};
  if (!opts.free) x = clampX(x);
  const token = ++walkToken;
  if (!stage || reduce || Math.abs(x - actor.x) < 3) {
    actor.x = x;
    actor.walking = false;
    ui.panel.classList.remove('is-away');
    if (stage) { stage.setWalk(false); stage.turnTo(null); }
    placeActor();
    return Promise.resolve(true);
  }
  const dir = x > actor.x ? 1 : -1;
  actor.walking = true;
  ui.panel.classList.add('is-away');            // the balloon waits until she stops
  stage.setPose('idle', 0);
  stage.setWalk(true);
  stage.turnTo(dir * 1.25);
  const speed = stage.walkSpeedPx();
  const t0 = performance.now();
  return new Promise((resolve) => {
    let last = t0;
    const step = (now) => {
      if (token !== walkToken) { resolve(false); return; }
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const left = (x - actor.x) * dir;
      const turning = now - t0 < 220;             // she turns first, then sets off
      const v = turning ? speed * 0.15 : speed * clamp(0.3, left / (speed * 0.3), 1);
      actor.x += dir * Math.min(left, v * dt);
      placeActor();
      if ((x - actor.x) * dir <= 0.5) {
        actor.x = x;
        actor.walking = false;
        stage.setWalk(false);
        stage.turnTo(null);
        ui.panel.classList.remove('is-away');
        placeActor();
        resolve(true);
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

// walk in from the edge of the screen
let arriving = null;
function appear() {
  actor.wanted = true;
  if (actor.present && !actor.leaving) return Promise.resolve(true);
  if (arriving) return arriving;
  arriving = loadStage().then(() => {
    if (!actor.wanted) return false;
    layoutActor();
    const wasLeaving = actor.leaving;
    const dest = narrow() || wasLeaving || actor.x == null ? homeX() : clampX(actor.x);
    actor.leaving = false;
    actor.present = true;
    ui.ada.hidden = false;
    ui.hit.hidden = false;
    document.body.classList.add('ada-here');
    if (!stage) { actor.x = dest; placeActor(); return true; }
    stage.start();
    if (!reduce && !wasLeaving) { actor.x = window.innerWidth + actor.size * 0.6; placeActor(); }
    return walkTo(dest).then(() => actor.wanted);
  }).finally(() => { arriving = null; });
  return arriving;
}

// walk off the nearer edge of the screen
function leave(opts) {
  opts = opts || {};
  actor.wanted = false;
  hideBubble();
  if (!actor.present) return Promise.resolve();
  actor.leaving = true;
  const done = () => {
    if (actor.wanted) return;                     // she was called back on her way out
    actor.present = false;
    actor.leaving = false;
    actor.x = null;
    ui.ada.hidden = true;
    ui.hit.hidden = true;
    document.body.classList.remove('ada-here');
    if (stage) { stage.stop(); stage.setWalk(false); stage.turnTo(null); stage.gaze(0, 0); }
  };
  if (!stage || reduce) { done(); return Promise.resolve(); }
  const out = actor.x > window.innerWidth / 2 ? window.innerWidth + actor.size * 0.6 : -actor.size * 0.6;
  const go = () => (actor.wanted ? null : walkTo(out, { free: true }).then((ok) => { if (ok) done(); }));
  if (opts.wave) { stage.gesture('wave'); return wait(650).then(go); }
  return Promise.resolve(go());
}

/* ---------------- voice + lip sync ---------------- */

const synth = window.speechSynthesis || null;
let voice = null;
function pickVoice() {
  if (!synth) return null;
  const all = synth.getVoices().filter((v) => /^en(-|_|$)/i.test(v.lang));
  const female = /(female|zira|aria|jenny|samantha|victoria|karen|moira|tessa|susan|hazel|libby|sonia|natasha|serena|fiona|emma|ava|allison|google uk english female|google us english)/i;
  voice = all.filter((v) => female.test(v.name))[0] || all.filter((v) => /en-(gb|us)/i.test(v.lang))[0] || all[0] || null;
  return voice;
}
if (synth) { pickVoice(); synth.addEventListener && synth.addEventListener('voiceschanged', pickVoice); }

function voiceOn() { return prefs().voice !== false && !!synth; }

const VIS = {
  a: { aa: 0.85 }, e: { ee: 0.6, ih: 0.2 }, i: { ih: 0.65 }, y: { ih: 0.45 }, o: { oh: 0.8 }, u: { ou: 0.75 }, w: { ou: 0.6 },
  m: null, b: null, p: null, f: { ih: 0.2 }, v: { ih: 0.2 }, l: { aa: 0.3 }, r: { ou: 0.3 }, s: { ee: 0.25 }, t: { aa: 0.2 }, d: { aa: 0.25 },
  n: { aa: 0.2 }, h: { aa: 0.35 }, c: { ee: 0.2 }, k: { aa: 0.2 }, g: { aa: 0.25 }, j: { ee: 0.3 }, q: { ou: 0.3 }, x: { ee: 0.2 }, z: { ee: 0.2 }
};

let talk = null;        // the line being spoken
let lastLine = '';
function say(text, opts) {
  opts = opts || {};
  lastLine = text;
  ui.panel.classList.toggle('is-cheer', !!opts.cheer);
  stopTalking();
  ui.text.textContent = '';
  renderActions(opts.actions || []);
  applyMood(opts.mood || { happy: 0.55 }, opts.gesture || null);
  const line = { text, pos: 0, start: performance.now(), cps: 14.5, voiced: false, done: false, onEnd: opts.onEnd, raf: 0 };
  talk = line;

  if (voiceOn()) {
    try {
      const u = new SpeechSynthesisUtterance(text);
      if (voice || pickVoice()) u.voice = voice;
      u.rate = 1.02; u.pitch = 1.12;
      u.onstart = () => { line.voiced = true; line.start = performance.now(); line.pos = 0; };
      u.onboundary = (e) => {
        if (e.charIndex == null) return;
        const secs = (performance.now() - line.start) / 1000;
        const seen = e.charIndex / Math.max(0.3, secs);           // learn this voice's real speed
        if (secs > 0.6 && seen > 6 && seen < 30) line.cps = line.cps * 0.6 + seen * 0.4;
        line.pos = e.charIndex;
      };
      u.onend = () => { line.voiceEnded = true; };
      u.onerror = () => { line.voiceEnded = true; };
      synth.cancel();
      setTimeout(() => { if (talk === line) synth.speak(u); }, 60);   // Chrome drops a speak() right after cancel()
    } catch (e) { /* silent line */ }
  }
  line.raf = requestAnimationFrame(function step(now) { animateLine(line, now); });
}

function animateLine(line, now) {
  if (talk !== line) return;
  const dt = Math.min(0.05, (now - (line.last || now)) / 1000);
  line.last = now;
  line.pos = Math.min(line.text.length, line.pos + dt * line.cps);
  line.shown = Math.max(line.shown || 0, Math.min(line.text.length, Math.ceil(line.pos + 2)));
  if (ui.text.textContent.length !== line.shown) ui.text.textContent = line.text.slice(0, line.shown);
  const ch = line.text.charAt(Math.floor(line.pos)).toLowerCase();
  const vis = /[a-z]/.test(ch) ? (VIS[ch] === undefined ? { aa: 0.3 } : VIS[ch]) : null;
  if (stage) stage.setMouth(vis || { aa: 0 });
  const finished = line.voiced ? line.voiceEnded : line.pos >= line.text.length;
  if (finished) { finishLine(line); return; }
  line.raf = requestAnimationFrame((t) => animateLine(line, t));
}

function finishLine(line) {
  if (line.done) return;
  line.done = true;
  ui.text.textContent = line.text;
  if (stage) stage.setMouth(null);
  if (talk === line) talk = null;
  if (line.onEnd) line.onEnd();
}

function stopTalking() {
  if (talk) { cancelAnimationFrame(talk.raf); const t = talk; talk = null; t.done = true; }
  if (synth) { try { synth.cancel(); } catch (e) { /* ignore */ } }
  if (stage) stage.setMouth(null);
}

function renderActions(actions) {
  ui.actions.innerHTML = '';
  actions.forEach((a) => {
    let b;
    if (a.href) {
      b = el('a', 'btn sm guide-action', (a.icon ? icon(a.icon) : '') + esc(a.label));
      b.href = a.href; b.target = '_blank'; b.rel = 'noopener';
    } else {
      b = el('button', 'btn ghost sm guide-action', (a.icon ? icon(a.icon) : '') + esc(a.label));
      b.type = 'button';
      b.addEventListener('click', () => {
        if (a.run === 'tour') startTour();
        else if (a.show) showTarget(a.show);
        else if (typeof a.run === 'function') a.run();
      });
    }
    ui.actions.appendChild(b);
  });
}

/* ---------------- her speech balloon ---------------- */

function showBubble(focus) {
  if (ui.panel.hidden) {
    ui.panel.hidden = false;
    placeBubble();
    requestAnimationFrame(() => ui.panel.classList.add('is-in'));
  } else {
    ui.panel.classList.add('is-in');
    placeBubble();
  }
  ui.launcher.setAttribute('aria-expanded', 'true');
  document.body.classList.add('guide-open');
  if (focus) setTimeout(() => ui.input.focus({ preventScroll: true }), 60);
}

function hideBubble() {
  ui.panel.classList.remove('is-in');
  ui.launcher.setAttribute('aria-expanded', 'false');
  document.body.classList.remove('guide-open');
  setTimeout(() => { if (!ui.panel.classList.contains('is-in')) ui.panel.hidden = true; }, reduce ? 0 : 220);
}

function overlap(a, b) {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

// beside her head, on the side with room, and clear of what she is showing if it can be
function placeBubble() {
  if (ui.panel.hidden || !actor.present) return;
  const vw = window.innerWidth, vh = floorY(), s = actor.size;
  const m = (stage && stage.project('mouth')) || { x: s / 2, y: s * 0.25 };
  const mx = actor.x - s / 2 + m.x, my = vh - s + m.y;
  const gap = s * 0.17;
  const topbar = document.querySelector('.topbar');
  const topMin = Math.max(8, (topbar ? topbar.getBoundingClientRect().bottom : 0) + 8);
  const pref = mx > vw / 2 ? 'left' : 'right';
  let pw = 340;
  if (narrow()) pw = clamp(200, (pref === 'left' ? mx - gap : vw - mx - gap) - 8, 440);
  ui.panel.style.width = pw + 'px';
  ui.panel.style.maxHeight = Math.max(160, vh - topMin - 8) + 'px';
  const ph = ui.panel.offsetHeight;
  const top = clamp(topMin, my - 34, vh - 8 - ph);
  const rectFor = (side) => {
    const left = clamp(8, side === 'left' ? mx - gap - pw : mx + gap, vw - 8 - pw);
    return { side, left, top, right: left + pw, bottom: top + ph };
  };
  const fits = (r) => (r.side === 'left' ? r.right <= mx - gap + 1 : r.left >= mx + gap - 1);
  let best = rectFor(pref);
  const other = rectFor(pref === 'left' ? 'right' : 'left');
  if (!fits(best) && fits(other)) best = other;
  else if (spotTarget && fits(other)) {
    const t = spotTarget.getBoundingClientRect();
    if (overlap(other, t) < overlap(best, t) * 0.7) best = other;
  }
  // on the results page, narrow the balloon a little rather than cover the buttons
  const nav = screen() === 'result' && !narrow() ? document.querySelector('.result-nav') : null;
  if (nav && best.side === 'left') {
    const btns = Array.prototype.filter.call(nav.querySelectorAll('.btn'), (n) => !n.hidden && n.getClientRects().length);
    const edge = btns.reduce((m, n) => Math.max(m, n.getBoundingClientRect().right), -1);
    const nr = nav.getBoundingClientRect();
    if (edge > best.left && nr.bottom > best.top && nr.top < best.bottom) {
      const w = mx - gap - (edge + 12);
      const lift = nr.top - 8 - ph;              // or above the buttons, still level with her mouth
      if (w >= 270) {
        ui.panel.style.width = w + 'px';
        const h = ui.panel.offsetHeight;
        best = { side: 'left', left: edge + 12, top: clamp(topMin, my - 34, vh - 8 - h), right: mx - gap, bottom: 0 };
        best.bottom = best.top + h;
      } else if (lift >= topMin && my >= lift + 22 && my <= lift + ph - 22) {
        best = Object.assign({}, best, { top: lift, bottom: lift + ph });
      } else if (nr.bottom + 8 + ph <= vh - 8) {
        best = Object.assign({}, best, { top: nr.bottom + 8, bottom: nr.bottom + 8 + ph });   // or just below them
      }
    }
  }
  ui.panel.dataset.side = best.side;
  ui.panel.style.transform = 'translate3d(' + Math.round(best.left) + 'px,' + Math.round(best.top) + 'px,0)';
  ui.panel.style.setProperty('--tail-y', Math.round(clamp(22, my - best.top, best.bottom - best.top - 26)) + 'px');
  ui.panel.classList.toggle('no-tail', !fits(best) || my < best.top + 10 || my > best.bottom - 10);
}

/* ---------------- opening, closing ---------------- */

let autoClose = 0;
let openedFor = null;      // 'cheer' when she came by herself after a paper
function open(opts) {
  opts = opts || {};
  clearTimeout(autoClose);
  if (!actor.wanted || opts.reason !== 'cheer') openedFor = opts.reason || 'user';
  hideHello();
  setPref('seen', true);
  return appear().then((ok) => {
    if (!ok || !actor.wanted) return false;
    showBubble(opts.focus);
    return true;
  });
}

function close(opts) {
  clearTimeout(autoClose);
  stopTalking();
  endTour(true);
  hideSpot();
  if (asking) { asking.abort(); asking = null; }
  leave({ wave: !(opts && opts.quick) });
}

/* ---------------- pointing ---------------- */

function aimAt(rect, hold) {
  if (!stage || !rect || !actor.present) return;
  const s = actor.size, vh = floorY();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + Math.min(rect.height / 2, 70);        // near the top of tall things
  const sh = stage.project(cx >= actor.x ? 'leftUpperArm' : 'rightUpperArm') || { x: s / 2, y: s * 0.33 };
  const sx = actor.x - s / 2 + sh.x, sy = vh - s + sh.y;
  stage.aim(cx - sx, cy - sy, hold ? 0 : 3.4);
}

// where to stand to show something: beside it if there is room, otherwise at the nearer edge
function standFor(r) {
  const vw = window.innerWidth, half = reach();
  const cx = r.left + r.width / 2;
  if (narrow()) return cx < vw * 0.42 ? half + 2 : homeX();
  const need = half * 2 + 24;
  const roomR = vw - r.right, roomL = r.left;
  if (roomR >= need && roomR >= roomL) return r.right + half + 16;
  if (roomL >= need) return r.left - half - 16;
  return cx < vw / 2 ? half + 14 : homeX();
}

/* ---------------- highlighting ---------------- */

let spotTarget = null, spotRaf = 0;
function findTarget(sel) {
  const list = Array.prototype.slice.call(document.querySelectorAll(sel));
  return list.filter((n) => n.offsetParent !== null || n.getClientRects().length)[0] || null;
}

// bring it into the part of the screen that she and her balloon leave free
function scrollToTarget(node) {
  const topbar = document.querySelector('.topbar');
  const top0 = (topbar ? topbar.getBoundingClientRect().height : 0) + 16;
  const vh = window.innerHeight;
  const bottom = narrow() ? vh - Math.max(actor.size * 0.86, 250) - 16 : vh * 0.56;
  const room = Math.max(120, bottom - top0);
  const r = node.getBoundingClientRect();
  let y = window.scrollY + r.top - top0;
  if (r.height < room) y -= (room - r.height) / 2;
  window.scrollTo({ top: Math.max(0, y), behavior: reduce ? 'auto' : 'smooth' });
}

function spotlight(node) {
  scrollToTarget(node);
  spotTarget = node;
  ui.spot.hidden = false;
  cancelAnimationFrame(spotRaf);
  const follow = () => {
    if (!spotTarget) return;
    const b = spotTarget.getBoundingClientRect();
    const pad = 8;
    ui.spot.style.transform = 'translate(' + Math.round(b.left - pad) + 'px,' + Math.round(b.top - pad) + 'px)';
    ui.spot.style.width = Math.round(b.width + pad * 2) + 'px';
    ui.spot.style.height = Math.round(b.height + pad * 2) + 'px';
    spotRaf = requestAnimationFrame(follow);
  };
  follow();
}

function hideSpot() {
  spotTarget = null;
  cancelAnimationFrame(spotRaf);
  ui.spot.hidden = true;
}

// "Show me": light it up, walk over and point at it
let showToken = 0;
function showTarget(sel) {
  const node = typeof sel === 'string' ? findTarget(sel) : sel;
  if (!node) { hideSpot(); return Promise.resolve(null); }
  const token = ++showToken;
  spotlight(node);
  return wait(reduce ? 0 : 520).then(() => {
    if (token !== showToken || spotTarget !== node) return null;
    return walkTo(standFor(node.getBoundingClientRect())).then((ok) => {
      if (ok && token === showToken && spotTarget === node) { aimAt(node.getBoundingClientRect(), false); placeBubble(); }
      return node;
    });
  });
}

/* ---------------- tour ---------------- */

let tourAt = -1;
function startTour() {
  const a = app();
  if (screen() !== 'home' && a && a.goHome) a.goHome();
  TOUR = tourFor();
  tourAt = 0;
  ui.tour.hidden = false;
  ui.panel.classList.add('is-touring');
  open({ focus: false }).then((ok) => { if (ok && tourAt >= 0) setTimeout(showStep, screen() === 'home' ? 0 : 400); });
}

let stepToken = 0;
function showStep() {
  if (tourAt < 0) return;
  const s = TOUR[tourAt];
  const token = ++stepToken;
  ++showToken;
  ui.step.textContent = (tourAt + 1) + ' of ' + TOUR.length;
  ui.back.disabled = tourAt === 0;
  ui.next.innerHTML = tourAt === TOUR.length - 1 ? 'Done' + icon('check') : 'Next' + icon('arrow-right');
  if (s.open) { const d = document.querySelector(s.open); if (d && 'open' in d) d.open = true; }
  stopTalking();
  ui.panel.classList.add('is-away');          // back once she is in place with the next line
  if (stage) stage.setPose('idle', 0);
  const node = s.target ? findTarget(s.target) : null;
  if (node) spotlight(node); else hideSpot();
  wait(node && !reduce ? 520 : 0).then(() => {
    if (token !== stepToken) return false;
    return walkTo(node ? standFor(node.getBoundingClientRect()) : homeX());
  }).then((ok) => {
    if (!ok || token !== stepToken || tourAt < 0) return;
    if (node) aimAt(node.getBoundingClientRect(), true);
    ui.panel.classList.remove('is-away');
    showBubble(false);
    say(s.text, {
      gesture: node ? null : (s.g || 'explain'), mood: s.mood || { happy: 0.6 }, actions: s.action ? [s.action] : [],
      onEnd: () => { if (node) setTimeout(() => { if (token === stepToken && stage && tourAt >= 0) stage.setPose('idle', 0); }, 1600); }
    });
  });
}

function step(d) {
  const next = tourAt + d;
  if (next >= TOUR.length) { endTour(); return; }
  if (next < 0) return;
  tourAt = next;
  showStep();
}

function endTour(silent) {
  if (tourAt < 0) return;
  tourAt = -1;
  ++stepToken;
  ui.tour.hidden = true;
  ui.panel.classList.remove('is-touring');
  hideSpot();
  setPref('toured', true);
  if (stage) { stage.setPose('idle', 0); if (!silent) stage.gesture('nod'); }
  if (!silent && actor.present && Math.abs(actor.x - homeX()) > 4) walkTo(homeX());
}

/* ---------------- questions ---------------- */

let asking = null;
function ask(q) {
  q = String(q || '').trim();
  if (!q) return;
  if (!actor.wanted) { open({ focus: false }).then((ok) => { if (ok) ask(q); }); return; }
  if (tourAt >= 0) endTour(true);
  ++showToken;
  ui.input.value = '';
  const m = matchKB(q);
  const gen = window.KernelGen;
  const hasKey = !!(gen && gen.keyInfo && gen.keyInfo());
  if (m.entry && (m.score >= 2.4 || (m.score >= 1.2 && !hasKey))) {
    answer(m.entry);
    return;
  }
  if (hasKey && gen.chat) {
    if (asking) asking.abort();
    asking = window.AbortController ? new AbortController() : null;
    say('Let me think about that.', { gesture: 'think', mood: { happy: 0.2, relaxed: 0.4 } });
    gen.chat(appFacts(), q, asking && asking.signal).then((text) => {
      asking = null;
      say(text || "I couldn't come up with an answer to that one. Try asking another way?", { gesture: 'explain', mood: { happy: 0.6 } });
    }).catch((e) => {
      asking = null;
      if (e && e.kind === 'abort') return;
      if (m.entry) answer(m.entry);
      else say("I couldn't reach Gemini just now, so I can only answer questions about the app. Try one of the suggestions below.", { gesture: 'shrug', mood: { happy: 0.2 } });
    });
    return;
  }
  if (m.entry) { answer(m.entry); return; }
  say("I'm not sure about that one. I can explain the papers, marking, the courses and getting a free Gemini key. Add a key and I can answer almost anything about your courses.",
    { gesture: 'shrug', mood: { happy: 0.3 }, actions: [{ label: 'Open Google AI Studio', href: AI_STUDIO, icon: 'external-link' }] });
}

function answer(e) {
  const actions = [];
  if (e.action) actions.push(e.action);
  if (e.show && findTarget(e.show)) actions.push({ label: 'Show me', show: e.show, icon: 'eye' });
  say(answerText(e), { gesture: e.g, mood: { happy: 0.6 }, actions });
}

// voice input where the browser supports it
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
function listen() {
  if (!Recognition) return;
  if (rec) { rec.abort(); return; }
  rec = new Recognition();
  rec.lang = /^en/i.test(navigator.language) ? navigator.language : 'en-US';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  ui.mic.classList.add('is-live');
  ui.input.placeholder = 'Listening…';
  rec.onresult = (e) => { const t = e.results[0] && e.results[0][0] && e.results[0][0].transcript; if (t) ask(t); };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') say('I need permission to use the microphone. You can type your question instead.', { gesture: 'shrug' });
  };
  rec.onend = () => { rec = null; ui.mic.classList.remove('is-live'); ui.input.placeholder = 'Ask me about the app'; };
  try { rec.start(); } catch (e) { rec = null; ui.mic.classList.remove('is-live'); }
}

/* ---------------- after every paper ---------------- */

function cheerFor(r) {
  const lines = [];
  let gesture, mood;
  const title = r.title || 'this paper';
  const high = r.pct >= 80, mid = r.pct >= 60 && r.pct < 80;
  if (r.retry) {
    lines.push(r.right === r.n
      ? pick(['Every single one fixed! ' + r.right + ' of ' + r.n + ' missed questions are now right.', 'Perfect retry! You turned all ' + r.n + ' misses into right answers.'])
      : 'You turned ' + r.right + ' of ' + r.n + ' missed questions into right answers. That is how mastery is built.');
    gesture = r.pct >= 60 ? 'cheer' : 'thumbsUp'; mood = { happy: 0.95 };
  } else if (r.pct >= 90) {
    lines.push(pick(['Outstanding! ' + r.pct + '% on ' + title + '.', 'Wow, ' + r.right + ' out of ' + r.n + '! That is top-of-the-class work.', 'Brilliant! ' + r.pct + '%. You really know ' + title + '.']));
    gesture = 'cheer'; mood = { happy: 1 };
  } else if (r.pct >= 80) {
    lines.push(pick(['Great job! ' + r.pct + '% is a strong pass.', 'Excellent work: ' + r.right + ' of ' + r.n + ' correct!', 'That was impressive. ' + r.pct + '% on ' + title + '!']));
    gesture = 'cheer'; mood = { happy: 0.95 };
  } else if (r.pct >= 60) {
    lines.push(pick(["Nice work, that's a pass at " + r.pct + '%.', 'Well done! ' + r.right + ' of ' + r.n + ' right is a solid pass.', 'Good going! ' + r.pct + '% and climbing.']));
    gesture = 'thumbsUp'; mood = { happy: 0.8 };
  } else if (r.pct >= 40) {
    lines.push(pick(["Good effort! " + r.pct + "% means you're closer than you think.", 'You got ' + r.right + ' right, and every one of those counts.', 'Solid start: ' + r.pct + '%. The next paper will feel easier.']));
    gesture = 'nod'; mood = { happy: 0.6 };
  } else {
    lines.push(pick(["Every expert started exactly here. " + r.pct + "% is a starting point, not a verdict.", "Don't worry about the score. Finishing a whole paper is already progress.", 'Thanks for sticking with it! This paper showed us just what to work on next.']));
    gesture = 'wave'; mood = { happy: 0.5, relaxed: 0.3 };
  }
  if (r.prevPct != null && !r.retry) {
    const d = r.pct - r.prevPct;
    if (d >= 5) lines.push("That's " + d + ' points better than last time. Your hard work is paying off!');
    else if (d <= -5) lines.push('Last time you scored ' + r.prevPct + '%, so this was a tougher run. One review and you will be back there.');
    else lines.push("You're steady around " + r.prevPct + '%, and consistency is what builds mastery.');
  }
  if (r.best && r.best.max >= 4 && r.best.got / r.best.max >= 0.7 && !r.retry) {
    lines.push('Your ' + r.best.label + ' were especially strong: ' + r.best.got + ' of ' + r.best.max + '.');
  }
  if (r.timeUp) lines.push('You kept going right to the final second. That takes stamina.');
  const where = is323() ? 'the week’s slides' : 'the section in the book';
  const next323 = r.generated ? 'Ready for the next one? Generate another set with Gemini, or take a built-in test for a fresh mix.'
    : 'Ready for the next one? Take the paper again for a fresh mix of questions.';
  if (high) lines.push(pick([is323() ? next323 : 'Ready for the next challenge? Generate a fresh paper and keep the streak going.',
    'Keep this up and the real exam will feel like practice.', 'You earned a short break. Then try a new paper and make it a habit!']));
  else if (mid) lines.push(pick(['Open the missed questions below, then press Retry the ones I missed to lock them in.', 'Look at the notes on the ones you missed; each one points you to ' + where + '.']));
  else if (!r.retry) lines.push('Go through the answers below; each note points you to ' + where + ". Then retry the ones you missed. You've got this!");
  else lines.push('Keep going. One more round and they will stick.');
  return { text: lines.join(' '), gesture, mood };
}

function cheerActions(r) {
  const out = r.pct < 80 && !r.retry && r.right < r.n
    ? [{ label: 'Retry the ones I missed', icon: 'target', run: () => { const b = document.getElementById('btn-missed'); if (b) b.click(); } }] : [];
  // after the first paper, once: practise anywhere, offline too
  const ins = window.KernelInstall;
  if (ins && ins.available() && !prefs().installTip) {
    setPref('installTip', true);
    out.push({ label: 'Install the app', icon: 'download', run: () => ins.open() });
  }
  return out;
}

function onResult(r) {
  if (prefs().cheer === false) return;
  const c = cheerFor(r);
  const wasHere = actor.wanted;
  open({ focus: false, reason: 'cheer' }).then((ok) => {
    if (!ok) return;
    hideSpot();
    say(c.text, {
      gesture: c.gesture, mood: c.mood, cheer: true,
      actions: cheerActions(r),
      onEnd: () => {
        // on a phone she steps aside after a while, so the results are all yours
        if (narrow() && !wasHere) { clearTimeout(autoClose); autoClose = setTimeout(() => { if (openedFor === 'cheer' && actor.wanted) close(); }, 7000); }
      }
    });
    if (stage && r.pct >= 80) setTimeout(() => { if (stage) stage.gesture('hop'); }, 500);
  });
}

/* ---------------- greeting + tips ---------------- */

function showHello(text, buttons) {
  ui.hello.innerHTML = '';
  ui.hello.appendChild(el('p', null, esc(text)));
  const row = el('div', 'guide-hello-actions');
  buttons.forEach((b) => {
    const n = el('button', 'btn sm' + (b.quiet ? ' quiet' : ''), (b.icon ? icon(b.icon) : '') + esc(b.label));
    n.type = 'button';
    n.addEventListener('click', b.run);
    row.appendChild(n);
  });
  ui.hello.appendChild(row);
  ui.hello.hidden = false;
  requestAnimationFrame(() => ui.hello.classList.add('is-in'));
}
function hideHello() {
  ui.hello.classList.remove('is-in');
  setTimeout(() => { if (!ui.hello.classList.contains('is-in')) ui.hello.hidden = true; }, 220);
}

// the first time you sit a paper: a small note right above the strip it talks about
function quizTip() {
  const strip = document.getElementById('qstrip');
  if (!strip || screen() !== 'quiz' || document.querySelector('.ada-tip')) return;
  const tip = el('div', 'ada-tip');
  tip.setAttribute('role', 'status');
  tip.innerHTML = '<img src="img/ada-avatar.webp" alt="" width="40" height="40">' +
    '<p><strong>Tip from Ada:</strong> this strip is your paper, one slice per question. Tap any slice to jump to it. I will stay out of the way until you finish. Good luck!</p>';
  const ok = el('button', 'btn sm quiet', 'Got it');
  ok.type = 'button';
  const done = () => { tip.classList.add('is-out'); setTimeout(() => tip.remove(), reduce ? 0 : 250); };
  ok.addEventListener('click', done);
  tip.appendChild(ok);
  strip.parentNode.insertBefore(tip, strip);
  setTimeout(done, 15000);
}

function onScreen(name) {
  if (name !== 'home') hideHello();
  if (name !== 'quiz') { const t = document.querySelector('.ada-tip'); if (t) t.remove(); }
  // when she came by herself to congratulate you, she leaves with the results page
  if (name !== 'result' && openedFor === 'cheer' && actor.wanted) close({ quick: true });
  if (name === 'quiz') {
    if (actor.wanted && tourAt < 0) close({ quick: true });
    // get her ready in the background, so she can congratulate you right away at the end
    if (prefs().cheer !== false && !stageLoading) setTimeout(() => { if (screen() === 'quiz') idle(loadStage); }, 4000);
    if (!prefs().quizTip) { setPref('quizTip', true); setTimeout(quizTip, 600); }
  } else if (name === 'home') {
    if (tourAt < 0) hideSpot();
  }
}

/* ---------------- wiring ---------------- */

function syncVoiceButton() {
  const on = voiceOn();
  ui.voiceBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  ui.voiceBtn.setAttribute('aria-label', on ? 'Voice on' : 'Voice off');
  ui.voiceBtn.innerHTML = icon(on ? 'volume-2' : 'volume-x');
  if (!synth) ui.voiceBtn.hidden = true;
}

function greetNow() {
  if (!talk) say(pick(["Hi! I'm Ada. What would you like to know?", 'Hello again! Ask me anything about DCIT Prep.', "I'm here! Ask away, or take the tour."]),
    { gesture: 'wave', mood: { happy: 0.85 }, actions: [{ label: 'Take the tour', run: 'tour', icon: 'map' }] });
}

function react() {
  if (!stage) return;
  stage.gesture(pick(['wave', 'hop', 'nod', 'cheer', 'thumbsUp', 'interact']));
  stage.setMood({ happy: 1 });
  setTimeout(() => { if (stage) stage.setMood(currentMood); }, 1800);
}

function wire() {
  ui.launcher.addEventListener('click', () => {
    if (!actor.wanted) open({ focus: !narrow() }).then((ok) => { if (ok) greetNow(); });
    else close();
  });
  ui.panel.addEventListener('click', (e) => {
    const b = e.target.closest('[data-g]');
    if (!b) return;
    const g = b.getAttribute('data-g');
    if (g === 'close') close();
    else if (g === 'next') step(1);
    else if (g === 'back') step(-1);
    else if (g === 'mic') listen();
    else if (g === 'voice') {
      setPref('voice', !voiceOn());
      if (!voiceOn()) { if (synth) synth.cancel(); }
      syncVoiceButton();
    }
  });
  ui.panel.addEventListener('pointerdown', () => clearTimeout(autoClose));
  ui.panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); ui.launcher.focus(); } });
  ui.form.addEventListener('submit', (e) => { e.preventDefault(); ask(ui.input.value); });
  if (Recognition) ui.mic.hidden = false;
  syncVoiceButton();
  new ResizeObserver(() => { if (!actor.walking) placeBubble(); }).observe(ui.panel);

  // click her to talk; drag sideways to spin her round
  let drag = null, spun = false, spinBack = 0;
  ui.hit.addEventListener('pointerdown', (e) => {
    if (!stage || actor.walking) return;
    drag = { x: e.clientX, turn: stage.facing() };
    spun = false;
    clearTimeout(spinBack);
    try { ui.hit.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  });
  ui.hit.addEventListener('pointermove', (e) => {
    if (!drag || !stage) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 6) spun = true;
    if (spun) stage.turnTo(drag.turn + dx * 0.014, true);
  });
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    if (spun && stage) spinBack = setTimeout(() => { if (stage && !actor.walking) stage.turnTo(null); }, 1400);
  };
  ui.hit.addEventListener('pointerup', endDrag);
  ui.hit.addEventListener('pointercancel', endDrag);
  ui.hit.addEventListener('click', () => {
    if (spun) { spun = false; return; }
    clearTimeout(autoClose);
    if (ui.panel.hidden || !ui.panel.classList.contains('is-in')) { openedFor = 'user'; showBubble(!narrow()); greetNow(); }
    else react();
  });

  // on a phone, tapping the page while she congratulates you sends her on her way (the tap still counts)
  document.addEventListener('pointerdown', (e) => {
    if (!narrow() || openedFor !== 'cheer' || !actor.wanted || actor.walking) return;
    if (ui.panel.contains(e.target) || ui.hit.contains(e.target) || ui.launcher.contains(e.target)) return;
    close({ quick: true });
  }, true);

  // her head follows the mouse
  let gazeRaf = 0, gx = 0, gy = 0;
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || !stage || !actor.present || actor.walking) return;
    gx = e.clientX; gy = e.clientY;
    if (gazeRaf) return;
    gazeRaf = requestAnimationFrame(() => {
      gazeRaf = 0;
      const s = actor.size, hy = floorY() - s * 0.75;
      stage.gaze((gx - actor.x) / (window.innerWidth * 0.4), (gy - hy) / (window.innerHeight * 0.6));
    });
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { if (stage) stage.gaze(0, 0); });

  // buttons elsewhere in the app: data-guide="tour" or "open"
  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-guide]');
    if (!t) return;
    e.preventDefault();
    if (t.getAttribute('data-guide') === 'tour') startTour();
    else open({ focus: true }).then((ok) => { if (ok) greetNow(); });
  });
  document.addEventListener('kernel:screen', (e) => onScreen(e.detail && e.detail.name));
  document.addEventListener('kernel:result', (e) => onResult(e.detail || {}));
  document.addEventListener('visibilitychange', () => {
    if (!stage) return;
    if (document.hidden) stage.stop(); else if (actor.present) stage.start();
  });
  let resizeT = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => {
      layoutActor();
      if (spotTarget && actor.present && !actor.walking) aimAt(spotTarget.getBoundingClientRect(), tourAt >= 0);
    }, 120);
  });
  // keep her balloon clear of the results buttons as the page scrolls under it
  let placeRaf = 0;
  window.addEventListener('scroll', () => {
    if (!actor.present || ui.panel.hidden || actor.walking || placeRaf || screen() !== 'result') return;
    placeRaf = requestAnimationFrame(() => { placeRaf = 0; placeBubble(); });
  }, { passive: true });

  // re-aim once a scroll settles, so she keeps pointing at the right thing
  let scrollT = 0;
  window.addEventListener('scroll', () => {
    if (!spotTarget || !actor.present) return;
    clearTimeout(scrollT);
    scrollT = setTimeout(() => { if (spotTarget && actor.present && !actor.walking) aimAt(spotTarget.getBoundingClientRect(), tourAt >= 0); }, 180);
  }, { passive: true });
}

function greet() {
  if (prefs().seen || screen() !== 'home') return;
  // in the installed app, say hello once the launch screen has lifted and the chart has drawn
  const launch = window.KernelLaunch;
  (launch && launch.active ? launch.lifting : Promise.resolve()).then(() => setTimeout(() => {
    if (prefs().seen || screen() !== 'home') return;
    showHello("Hi, I'm Ada! New here? I can show you around in a minute.", [
      { label: 'Start the tour', icon: 'map', run: () => { hideHello(); startTour(); } },
      { label: 'Not now', quiet: true, run: () => { hideHello(); setPref('seen', true); } }
    ]);
  }, 1400));
}

build();
layoutActor();
wire();
greet();

window.KernelGuide = {
  open, close, startTour, ask,
  say: (t, o) => open().then((ok) => { if (ok) say(t, o); }),
  result: onResult,
  _cheerFor: cheerFor, _matchKB: matchKB, _stage: () => stage, _actor: () => Object.assign({}, actor), _line: () => lastLine
};
