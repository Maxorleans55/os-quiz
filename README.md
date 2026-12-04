# Kernel / Exam

A self-marking exam site for operating systems, built from Silberschatz, Galvin & Gagne's
*Operating System Concepts* (9th edition).

Two papers, 60 questions each:

| Paper | Scope | Fill-in | Multi-select |
|---|---|---|---|
| CPU Scheduling | Chapter 6 | 40 | 20 |
| Foundations | Chapters 1–3 | 40 | 20 |

Every multi-select question has exactly two or three correct options. Fill-in answers are
marked on normalized text, so case, punctuation, hyphens and spacing are ignored
(`CPU I/O burst cycle` = `cpu io burst cycle`).

## Features

- Exam mode (grade at the end) and instant-feedback study mode
- Optional question shuffle
- Question index rail with answered / correct / missed states
- Timer, running score in study mode, per-topic breakdown
- Full review with the answer key and a section-reference note
- Progress saved to `localStorage`; retake clears the attempt
- Keyboard: `Enter` to check/continue, `←` `→` to move
- Responsive, print-friendly, no build step, no dependencies at runtime

## Run locally

Any static file server works:

```bash
npx serve .
```

Then open the printed URL. Opening `index.html` directly with `file://` also works in most
browsers, but a server is recommended so `localStorage` and fonts behave normally.

## Deploy to Vercel

```bash
npm i -g vercel   # or use npx
vercel login
vercel --prod
```

The project is plain static HTML/CSS/JS, so no framework preset or build command is needed.
`vercel.json` adds clean URLs, a CSP and a few security headers.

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
index.html    three screens: home, quiz, result
styles.css    exam-paper visual system
app.js        quiz engine, grading, persistence, review
data.js       the question bank (window.QUIZ_SETS)
vercel.json   static hosting config + headers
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
- `correct` must contain two or three option letters.
- Chapter tags in the review are derived from the paper id and question index in `app.js`
  (`tagFor`); adjust that function if you add a new paper with different chapter boundaries.

## Source

Silberschatz, Galvin & Gagne — *Operating System Concepts*, 9th edition.
Question wording follows the textbook; the notes cite the relevant section.
