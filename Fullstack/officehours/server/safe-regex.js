'use strict';

// Run a regular expression with a hard time limit.
//
// JavaScript's RegExp has no timeout of its own: a pattern that backtracks
// catastrophically will hold the event loop -- and so every other request --
// for as long as it takes, which can be years. public/patterns.js audits its
// patterns so that shouldn't happen, but "the audit says it's fine" is an
// assumption, and a time limit is a guarantee.
//
// node:vm can stop a script after `timeout` milliseconds, and V8 checks for
// that interrupt inside the regex engine's backtracking loop, so even a
// runaway match is stopped. The script runs in one shared, empty context (no
// globals, nothing to reach), and the pattern and value are handed in as
// variables -- never pasted into the script's source.
//
// When the limit is hit, vm throws ERR_SCRIPT_EXECUTION_TIMEOUT. We let that
// propagate: Patterns.createChecker catches it and REFUSES the input. A check
// that didn't finish never counts as a pass.

const vm = require('node:vm');

const REGEX_TIMEOUT_MS = 50; // a real check takes microseconds; 50ms is "something is wrong"

const createSafeExecute = ({ timeoutMs = REGEX_TIMEOUT_MS, log = console } = {}) => {
  if (!(Number.isInteger(timeoutMs) && timeoutMs > 0)) throw new Error('timeoutMs must be a positive integer');

  const context = vm.createContext(Object.create(null));
  const script = new vm.Script('pattern.test(value) === true', { filename: 'safe-regex' });

  return (pattern, value) => {
    if (!(pattern instanceof RegExp) || pattern.global || pattern.sticky) {
      throw new TypeError('safe-regex needs a RegExp without the g or y flag');
    }
    if (typeof value !== 'string') throw new TypeError('safe-regex only tests strings');

    context.pattern = pattern;
    context.value = value;
    try {
      return script.runInContext(context, { timeout: timeoutMs });
    } catch (err) {
      if (err?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
        // Worth knowing about: either an attack or a pattern that needs fixing.
        log.warn(`Regex ${pattern} timed out after ${timeoutMs}ms on ${value.length} characters; input refused`);
      }
      throw err;
    } finally {
      context.pattern = undefined;
      context.value = undefined;
    }
  };
};

module.exports = { REGEX_TIMEOUT_MS, createSafeExecute };
