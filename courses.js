/* DCIT Prep: the courses.
   Each course brings its own papers, exam format, scope and history. To add a course, add a
   question bank file (data-dcit323.js shows the shape for single-answer multiple choice) and an
   entry below.

   generate: 'book'  Gemini writes papers from the textbook PDF the student loads (DCIT 301)
             'weeks' Gemini writes tests on any weeks from the course's bank (DCIT 323): just a key

   format.sections, in the order they appear in a paper:
     type   fill (type the missing term), multi (two or three right options), single (one right option)
     n      questions of that type in a full paper
     label  what the section is called on screen
     what   how the home page describes it
     short  how a paper card describes it */
(function () {
  'use strict';

  // DCIT 323: the IA paper over every week (the combined test), a test of the weeks you pick,
  // and a test for each week.
  function weekPapers(bank) {
    var qs = (bank && bank.questions) || [];
    var weeks = ((bank && bank.weeks) || []).filter(function (w) {
      return qs.some(function (q) { return q.wk === w.n; });
    });
    if (!qs.length || !weeks.length) return [];
    var first = weeks[0].n, last = weeks[weeks.length - 1].n;
    var span = first === last ? 'Week ' + first : 'Weeks ' + first + '–' + last;
    var sets = [{
      id: 'dcit323-ia',
      title: 'IA practice paper',
      eyebrow: span,
      blurb: 'The whole IA scope in one sitting. Every attempt draws a different 50 from the bank, ' +
        'spread over the weeks, least-seen questions first.',
      single: qs,
      seenKey: 'dcit323',          // a question seen in a week drill counts here too
      spread: 'wk',                // share the 50 out over the weeks
      mix: true,                   // and shuffle them, like the real paper
      gantt: false                 // it spans every week, so the chart shows the drills instead
    }, {
      id: 'dcit323-pick',
      title: 'Your own test',
      eyebrow: 'Any weeks',
      blurb: 'Tick the weeks you want to be tested on. You get the IA’s format, 50 questions in an hour, ' +
        'shared out over just those weeks.',
      single: qs,
      seenKey: 'dcit323',
      spread: 'wk',
      mix: true,
      gantt: false,
      noun: 'test',
      pick: { field: 'wk', unit: 'Week', units: weeks.map(function (w) { return { n: w.n, title: w.title }; }) }
    }];
    weeks.forEach(function (w) {
      var mine = qs.filter(function (q) { return q.wk === w.n; });
      sets.push({
        id: 'dcit323-w' + w.n,
        title: w.title,
        eyebrow: 'Week ' + w.n,
        blurb: w.blurb,
        single: mine,
        seenKey: 'dcit323',
        noun: 'test',
        format: {
          minutes: 24,               // the IA's pace: 50 questions in an hour
          sections: [{ type: 'single', n: 20, label: 'Multiple choice', what: 'multiple choice, one answer each',
            short: 'multiple-choice questions, one answer each' }]
        }
      });
    });
    return sets;
  }

  window.DCIT_COURSES = [
    {
      id: 'dcit301',
      code: 'DCIT 301',
      name: 'Operating Systems',
      unit: 'chapter',
      history: 'history',            // the original key, so attempts from before courses stay put
      generate: 'book',              // new papers with Gemini from the textbook PDF
      scope: { chapters: [1, 2, 3, 4, 6], by: 'TA Alex' },
      format: {
        minutes: 60,
        sections: [
          { type: 'fill', n: 40, label: 'Section A', what: 'fill in the blank', short: 'fill-in' },
          { type: 'multi', n: 20, label: 'Section B', what: 'multiple choice, two or three answers each', short: 'multiple choice' }
        ]
      },
      sets: window.QUIZ_SETS || [],
      copy: {
        title: 'Revise operating systems in short bursts.',
        lede: 'Self-marked papers from <cite>Operating System Concepts</cite>: 40 fill-in questions, ' +
          'then 20 multiple-choice questions with two or three right answers, in one hour. Load your ' +
          'PDF of the book and Gemini writes a new paper from any chapter whenever you want one.',
        gantt: 'Chapters covered, read like a Gantt chart. Pick a burst to jump to its paper.',
        colophon: 'Questions follow Silberschatz, Galvin &amp; Gagne, <cite>Operating System Concepts</cite>, ' +
          '9th edition. Progress and past attempts stay in this browser.'
      }
    },
    {
      id: 'dcit323',
      code: 'DCIT 323',
      name: 'Multimedia and Web Design',
      unit: 'week',
      history: 'history:dcit323',
      generate: 'weeks',             // new questions with Gemini on any weeks: only a key is needed
      bank: window.DCIT323_BANK,     // its questions, answers and notes are what Gemini works from
      exam: {
        label: 'IA', date: '2026-12-08', covers: 'lecture weeks 1 to 5',
        note: 'The IA is 50 multiple-choice questions in an hour.'
      },
      format: {
        minutes: 60,
        sections: [
          { type: 'single', n: 50, label: 'Multiple choice', what: 'multiple choice, one answer each',
            short: 'multiple-choice questions, one answer each' }
        ]
      },
      sets: weekPapers(window.DCIT323_BANK),
      copy: {
        title: 'Revise multimedia and web design week by week.',
        lede: 'Self-marked papers from the lecture slides for weeks 1 to 5: 50 multiple-choice questions ' +
          'with one right answer each, in one hour, like the IA. Every attempt draws a different mix. ' +
          'Each week has its own test too, or pick just the weeks you want. Add a free Gemini key and ' +
          'Gemini writes new questions on any of them.',
        gantt: 'Lecture weeks, read like a Gantt chart. Pick a week to jump to its test.',
        colophon: 'Questions follow the DCIT 323 lecture slides for weeks 1 to 5. ' +
          'Progress and past attempts stay in this browser.'
      }
    }
  ];
})();
