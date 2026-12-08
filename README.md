# DCIT Prep

Self-marking practice papers for DCIT courses, one app for all of them. Tabs at the top of the
home page switch course, and each course keeps its own papers, exam format, scope and past
attempts (`courses.js` lists the courses; add a course there with a question bank file).

| Course | Questions | Papers |
|---|---|---|
| DCIT 301 Operating Systems | `data.js`, from Silberschatz, Galvin & Gagne's *Operating System Concepts* (9th edition) | 40 fill-in + 20 multiple choice (two or three right answers) in an hour |
| DCIT 323 Multimedia and Web Design | `data-dcit323.js`, 422 questions written from the lecture slides for weeks 1–5 | 50 multiple choice (one right answer) in an hour, like the IA |

A new visitor starts on the course whose exam comes first (DCIT 323's IA on 8 December 2026,
shown as an "IA tomorrow" or "IA today" tag that follows the date); after that the app opens
on the course last used. `?course=dcit301` or `?course=dcit323` opens a course directly.

## DCIT 323 Multimedia and Web Design

The IA covers lecture weeks 1–5 as 50 multiple-choice questions in an hour.

| Paper | What it draws | Time |
|---|---|---|
| IA practice paper (the combined test) | 50 questions, ten from each week, mixed | 60 minutes |
| Your own test | Tick any weeks: 50 questions shared out equally over them | 60 minutes |
| Week 1 to Week 5 tests | 20 questions from that week | 24 minutes |

| Week | Lecture | Questions |
|---|---|---|
| 1 | Introduction to Multimedia and Web Technologies | 84 |
| 2 | Git and JavaScript Essentials | 95 |
| 3 | Introduction to TypeScript | 67 |
| 4 | Node.js and npm | 85 |
| 5 | Building an API with Node.js | 91 |

Every question has one right option and a note explaining the answer. Options are shuffled
every attempt, and the least-seen questions are drawn first (counted across all DCIT 323
papers), so repeated attempts work through the whole bank. Questions have permanent ids
(`w2-17`): add new ones with new ids and saved attempts keep working. The A to E keys pick an
option.

### New DCIT 323 questions with Gemini

Like DCIT 301, DCIT 323 can have new questions written by Gemini, but there is nothing to
upload: only a Gemini API key is needed (expand **New questions with Gemini** above the papers
and paste it, as in step 3 below). Then press **Generate with Gemini** on any card:

| Card | What Gemini writes | Requests |
|---|---|---|
| IA practice paper | 50 questions, ten per week, in an hour | five, one per week |
| Your own test | 50 questions over the ticked weeks | two to six |
| A week test | 20 questions on that week, in 24 minutes | two |

- Gemini works from the notes behind the built-in questions: for each week, its topics and
  every bank question with its answer and note (`generateQuestions` in `generator.js`). The
  lecture slides are not in the repository, and nothing from them is sent.
- A week asked for more than 13 questions is cut into parts, each with its own run of the
  week's notes, so the requests cover different material. Three requests run at a time.
- Every question is checked: exactly four options with one correct, no duplicates, no
  "all of the above" or options that point at other options, a note that never names an
  option by letter, and no near-copy of a built-in question or a recently generated one.
  A week that comes up short asks again for the rest.
- A generated test keeps its card's format and time, is saved with the DCIT 301 papers in
  IndexedDB, and can be retaken from its card or reopened from **Past attempts**.

## DCIT 301 Operating Systems

Three built-in papers, each laid out like a real exam, plus new papers generated from your
own PDF of the book for any chapter (see below):

| Paper | Scope | Section A: fill-in | Section B: multiple choice |
|---|---|---|---|
| Foundations | Chapters 1–3 | 40 | 20 |
| Threads | Chapter 4 | 40 | 20 |
| CPU Scheduling | Chapter 6 | 40 | 20 |

These three papers are the exam scope TA Alex gave in class: chapters 1–4 and 6. Students can
change their own scope with **Change scope** above the papers (to practise chapter 5, say); the
app then cautions them, on the page and in the dialog, that anything outside TA Alex's scope
may not come up in the exam. A chapter added to the scope gets its own card, and Gemini writes
its papers from the PDF, because there is no built-in bank for it. **Use TA Alex's scope**
puts it back.

Each paper has a one-hour limit and is marked automatically when time runs out. Every
multiple-choice question has two or three correct options, and all of them must be ticked.
Fill-in answers are marked on normalized text, so case, punctuation, hyphens and spacing
are ignored (`CPU I/O burst cycle` = `cpu io burst cycle`). The answer shown in the key is
always accepted, with or without its bracketed abbreviation.

## Features

- **Ada, a 3D guide:** a full-length 3D character who walks onto the page along the bottom
  edge of the window, moving with motion-captured idle, talking, walking and dancing clips.
  On the tour she walks over to each part of the app, points at it and
  explains it from a speech balloon beside her head. She talks (browser voice) with
  lip-synced mouth shapes, waves, explains, thinks, shrugs, cheers and hops; her head
  follows your mouse, a click makes her react and a sideways drag spins her round. She
  answers questions about the app by text or microphone, keeps out of the way while you sit
  a paper, and after every paper she walks back in to congratulate you and suggest what to
  do next, based on your score, your strongest section and your previous attempt

- **Install it as an app:** on Android, iPhone, iPad and computers DCIT Prep installs to
  the home screen and opens offline (the built-in papers work without a connection). The app
  invites people to install it the way their browser allows, and there are also real
  Android and iOS apps built from the same files (see below). The installed app opens with
  a short launch screen: a playhead draws the logo's three Gantt bars under the name
  DCIT Prep, then the screen lifts as the home page's own chart draws itself

- **New papers from your PDF:** load the textbook once and Gemini writes a fresh
  40 + 20 paper for a built-in paper's chapters, or for any chapters you pick, every time
  you press Generate

- Questions come in a new order every attempt, and multiple-choice options are shuffled.
  When a bank holds more than 40 + 20 questions, each attempt draws the least-seen ones first.
- One-hour countdown (pro rata for a single section), with a warning at five minutes
- Exam mode (marked at the end) or instant-feedback mode
- A Gantt-chart strip of every question: click any slice to go back to it
- Results with a breakdown by section and chapter (or by week), and every answer visible in the review
- Past attempts are saved in the browser, per course, and can be reopened in full
- Retry only the questions you missed
- Progress saved to `localStorage`, so an unfinished paper can be resumed
- Keyboard: `Enter` to check/continue, `←` `→` to move, `A` to `E` to pick options
- Responsive, respects reduced motion, print-friendly, no build step

## The logo

The mark is a Gantt chart of three rows on navy: each bar starts later and runs longer than
the one below it, so the plan climbs up and to the right (blue, green, then amber at the top),
in the same colours as the app's charts. `img/icons/mark.svg` is the master; the top bar
draws it in CSS (`.brand-mark`) so it can move, and the launch screen draws it with a
playhead. Every icon size comes from the SVG through open-source tools from GitHub:

```bash
cd brand && npm install          # SVGO (svg/svgo) and resvg-js (yisibl/resvg-js)
node make-icons.mjs sheet        # compare candidate marks side by side
node make-icons.mjs build ..     # img/icons/* and native/assets/icon-*.png
```

CI then cuts the Android and iOS icons from `native/assets/` with `@capacitor/assets`
(ionic-team/capacitor-assets). Ada's shirt keeps your own orange logo (`make_ada.py`).

## Run locally

Any static file server works:

```bash
npx serve .
```

Then open the printed URL (http://localhost:3000 for `serve`). A server is needed for
reading the PDF; opening `index.html` directly with `file://` only runs the built-in papers.

## Generate new DCIT 301 papers from your PDF

1. Open the site through a server (above) and expand **New questions from your textbook**.
2. Choose your PDF of *Operating System Concepts*, 9th edition. It is read in the browser
   with pdf.js (about 5–30 seconds for 944 pages) and never uploaded. Chapters are found
   from the running page headers (`184 Chapter 4 Threads`), and the chapter text, without
   exercises, is kept in the browser's IndexedDB.
3. Paste a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey). The
   free tier is enough. The key is checked against the API, saved in this browser's
   `localStorage`, and never sent anywhere except Google. The model defaults to
   `gemini-flash-latest`; any model your key can use can be picked instead.
4. Press **Generate a new paper** on a paper, or tick up to four chapters on
   **Your own paper**.

What happens on Generate:

- The chapter text is split into two or more parts at section boundaries, and Gemini is
  asked for its share of 40 fill-in and 20 multiple-choice questions per part (two parts
  at a time). Each paper uses two to four requests.
- Every question is checked before it is used: one blank per fill-in, an answer that
  actually appears in the chapter text and is not given away in the sentence, 4–5 options
  with exactly 2–3 correct, no "all of the above", and no near-copies of the built-in bank
  or of your recent generated papers. Rejected questions are replaced with a follow-up request.
- Rate limits are retried after the delay Gemini asks for. The daily free quota resets at
  midnight Pacific time.
- Generated papers are saved in IndexedDB (the latest 60, plus any in your history), so
  they can be retaken and reopened from **Past attempts**.

Notes:

- Free-tier requests may be used by Google to improve its products.
- Google recommends keeping API keys off public web pages. Here each person pastes their own
  key into their own browser, and nothing is stored in the repository. To limit a leaked
  key, add an HTTP-referrer restriction for your site's address to the key in Google AI Studio
  or the Google Cloud console.
- Generated questions come from a language model. They are checked automatically, not by a
  person, so treat a surprising answer as a reason to look up the section cited in the note.

## Ada, the guide

- She is drawn on a transparent canvas the size of her body, moved along the bottom of the
  window. Her body moves with motion-captured clips from Quaternius' Universal Animation
  Library (CC0): idle, talking (while she speaks), walking, dancing (for a great score) and
  reaching out (when you click her). They were retargeted onto her skeleton once with
  `build/retarget_ual.py` (not shipped) into `vendor/guide/motions.json`, and are
  cross-faded with three.js's AnimationMixer. Pointing, waving, thinking and the other
  gestures blend over whichever clip is playing, and her head still follows your mouse.
  Her walking speed on screen is the walk clip's measured stride, so her feet don't slide.
  Close her balloon and she walks off; Ask Ada brings her back. On phones she keeps to a
  corner with her balloon beside her, and a tap anywhere else sends her off after a
  compliment. With reduced motion turned on she appears in place instead of walking.
- Her look: full-size outfit, skin and hair textures, a thin anime outline, a soft lavender
  rim light and warm skin shading, with lighting tuned to match.
- Her 3D model (`vendor/guide/ada.vrm`, 5.4 MB) and three.js load only when she is first
  needed (or quietly during your first paper, so she can congratulate you at the end); the
  home page uses two small still images (`img/`). Without WebGL she still talks, using the
  still image.
- Voice uses the browser's speech synthesis; the mouth follows the text and resyncs on the
  word events the voice reports. The speaker button mutes her; the words always show.
- Questions are matched against about 30 built-in answers. Anything else goes to Gemini
  when a key is saved (one short request), otherwise she suggests what she can help with.
  The microphone button uses the browser's speech recognition (Chrome and Edge).
- Her compliments after a paper can be switched off with
  `localStorage['kernel-exam/v2:guide']` `{"cheer": false}`.
- Credits: model by pixiv Inc. (VRM Public License 1.0, credit not required; see
  `vendor/guide/README.txt`), motions by Quaternius (Universal Animation Library, CC0),
  three.js and three-vrm (MIT), icons by Lucide (ISC, `vendor/lucide/LICENSE`).

## Install it as an app

DCIT Prep is an installable web app (`manifest.webmanifest`, `sw.js`, `install.js`):

- **Android (Chrome, Edge, Samsung Internet) and computers (Chrome, Edge):** a banner on the
  papers page and an **Install app** button in the top bar open the browser's own install
  prompt.
- **iPhone and iPad:** the same banner and button show the steps: Share, then
  **Add to Home Screen**.
- **Other Android browsers:** the menu steps, plus a link to the Android app (APK).
- The banner never appears inside the installed app, inside the Android or iOS app, or
  during a paper; **Not now** hides it for two weeks (the top-bar button stays). If the app
  is uninstalled, the offer comes back: the browser's own install prompt (or, on Chrome for
  Android, `getInstalledRelatedApps`) outranks the note that it was installed. Ada also
  answers "how do I install the app?" and offers it once after your first paper.
- **Launch screen** (`launch.js`, LAUNCH SCREEN in `styles.css`): only when the app opens
  installed (home screen, desktop app, or the Android and iOS builds). It draws the mark at
  least once (about 1.4 s), finishes the run it is on once the page is ready, and never stays
  longer than 10 s; with reduced motion it is a still logo. Add `?launch` to the address to
  see it in a normal tab. The mark draws itself from an empty timeline, so there is no still
  logo first. The Android and iOS apps open on a plain screen in the same colour, with no icon
  (`native/scripts/android-launch.mjs` sets Android's own startup screen), so they go straight
  into the animation. A copy installed from Chrome shows Chrome's icon screen while the app
  starts, which a website can't turn off; it opens from the saved copy, so that screen only
  flashes.
- **Opening the installed app** (`start_url` is `./?source=app`): the service worker serves
  the page and its files from the saved copy at once, so the launch screen shows straight away
  even on a slow connection. In the background it checks every saved file; when a new version
  is out, it saves the whole set together (never a mix of old and new) and the app says
  "DCIT Prep has been updated. Close and reopen it to get the new version." A copy installed
  before this change picks it up when Chrome next updates the app, or straight away if you
  reinstall it.
- In a browser tab the service worker keeps the website working offline: pages, scripts and
  data come from the network first and from the cache when offline; pictures, fonts, the 3D model, Ada's motions
  and pdf.js are cached on first use. Generating new papers still needs a connection.
- The two typefaces (Bricolage Grotesque, Atkinson Hyperlegible Next; SIL Open Font
  License) are served with the app from `vendor/fonts/`, so the type looks the same offline
  and in the Android and iOS apps, and the app name on the launch screen appears in its own
  typeface from the first frame.

## Android and iOS apps

`native/` turns the same website into real apps with [Capacitor](https://capacitorjs.com)
(MIT). The site is copied into the app, so it runs without a server and works offline.

```bash
cd native
npm install
npm run android       # open the Android project in Android Studio (run it on a phone or emulator)
npm run android:apk   # build an installable APK: native/dist/dcit-prep.apk
npm run ios           # macOS only: open the iOS project in Xcode
npm run ios:check     # macOS only: build for the iOS Simulator without signing
```

You need Node 22 or newer; for Android, Android Studio (it brings JDK 21 and the Android
SDK); for iOS, a Mac with Xcode. The `android/` and `ios/` projects are generated the first
time (with the DCIT Prep icon and plain splash screens from `native/assets/`, and Android's
startup screen made plain by `scripts/android-launch.mjs`); commit them if you start changing
native code.

- **GitHub Actions** (`.github/workflows/apps.yml`) builds the APK on every pull request and
  push to `main`, and on `main` publishes it at
  <https://github.com/Maxorleans55/os-quiz/releases/download/android/dcit-prep.apk>, the
  link the install steps offer on Android. It also checks that the iOS app builds.
- The APK is a debug build, fine for installing directly on a phone. For Google Play, create
  a release keystore and build a signed bundle in Android Studio (Build > Generate Signed
  App Bundle).
- iPhones only install apps signed by Apple: in Xcode, choose your team under Signing &
  Capabilities to run it on your own iPhone, or join the Apple Developer Program for
  TestFlight and the App Store. Until then the Add to Home Screen app is the way to put
  DCIT Prep on an iPhone.

## Deploy to Vercel

```bash
npm i -g vercel   # or use npx
vercel login
vercel --prod
```

The project is plain static HTML/CSS/JS, so no framework preset or build command is needed.
`vercel.json` adds clean URLs, a CSP and a few security headers. The CSP allows the
Gemini API (`connect-src https://generativelanguage.googleapis.com`), the pdf.js worker
served from the site itself, `blob:` images for the 3D model's textures, and the
microphone for the site itself (`Permissions-Policy: microphone=(self)`).

### Deploy from GitHub instead

Import the repository at <https://vercel.com/new>, then:

| Setting | Value |
|---|---|
| Framework preset | Other |
| Build command | *(leave empty)* |
| Output directory | *(leave empty — the repo root)* |

Every push to `main` then redeploys automatically.

## Files

```
index.html      three screens: home, quiz, result (and the launch screen's markup)
launch.js       the launch screen of the installed app (loaded first, in <head>)
styles.css      visual system (Gantt-chart theme), fonts, launch screen
app.js          quiz engine, timer, grading, history, review, generate buttons, chapter scope
generator.js    PDF reading, chapter detection, Gemini requests, question checks, DCIT 323 week tests
guide.js        Ada: walking on the page, tour, speech + lip sync, questions, compliments (ES module)
guide-stage.js  Ada's 3D body: model, motion-captured clips, pointing, poses, gestures, expressions
install.js      install prompts (Android, iPhone, computers) and the service worker registration
sw.js           service worker: the app opens offline
manifest.webmanifest  app name, colours and icons for installing
data.js         the built-in question bank (window.QUIZ_SETS)
img/            still pictures of Ada for the hero and her button; img/icons/ app icons
vendor/pdfjs/   pdf.js 6.5 (Apache-2.0), served locally so the CSP can stay 'self'
vendor/guide/   three.js + three-vrm bundle (MIT), ada.vrm (pixiv, VRM 1.0 licence) and
                motions.json (Quaternius, CC0)
vendor/lucide/  licence for the inline icon sprite
vendor/fonts/   Bricolage Grotesque and Atkinson Hyperlegible Next (SIL OFL 1.1), Latin subsets
vercel.json     static hosting config + headers (.vercelignore keeps native/ out)
native/         the Android and iOS apps (Capacitor): config, build scripts, icon sources
.github/        GitHub Actions: builds the Android APK and checks the iOS build
```

## Editing questions

`data.js` exposes `window.QUIZ_SETS`, an array of papers:

```js
{
  id: "cpu-scheduling",
  title: "CPU Scheduling",
  eyebrow: "Chapter 6",
  blurb: "…",
  source: "…",
  fill: [
    { q: "Question with a ________ blank.", a: ["accepted", "alternatives"], d: "Display answer", note: "§6.1" }
  ],
  multi: [
    { q: "Which statements are correct?", options: ["A text", "B text", "…"], correct: ["A", "C"], note: "§6.2" }
  ]
}
```

- `a` holds every accepted answer; matching is normalized and space-insensitive.
- `d` is optional and only controls how the answer is printed in the key.
- `correct` must contain two or three option letters. Option order is shuffled at run time,
  so notes should not refer to options by letter.
- Chapter tags in the review are derived from the paper id and question index in `app.js`
  (`tagFor`); adjust that function if you add a new paper with different chapter boundaries.

## Source

Silberschatz, Galvin & Gagne — *Operating System Concepts*, 9th edition.
Built-in questions follow the textbook; the notes cite the relevant section. The book itself
is not part of this repository: generated papers are made from each user's own copy.
