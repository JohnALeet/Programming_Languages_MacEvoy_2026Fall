'use strict';

// Runs the form-field regex checks off the page's main thread.
//
// A browser has no way to interrupt a regex that is running on the page
// itself: a runaway match would freeze the tab. A regex running in a Worker
// CAN be stopped -- the page calls worker.terminate() when an answer is late
// (see checkPattern in app.js) and treats the field as invalid. So this file
// does no timing of its own; the page holds the stopwatch.
//
// Messages in:  { id, rule, value }
// Messages out: { ready: true } once loaded, then { id, result } per request,
//               where result is { value } or { error, reason } from Patterns.

importScripts('patterns.js');

const check = Patterns.createChecker((pattern, value) => pattern.test(value));

self.addEventListener('message', ({ data }) => {
  let result;
  try {
    result = check(data.rule, data.value);
  } catch {
    // An unknown rule name, say. Refuse rather than report success.
    result = { error: 'This field could not be checked', reason: 'unchecked' };
  }
  self.postMessage({ id: data.id, result });
});

self.postMessage({ ready: true });
