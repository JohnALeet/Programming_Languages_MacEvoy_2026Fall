'use strict';

// The server's input validation: the safety check every request goes through.
//
// The rules (the regular expressions) live in public/patterns.js, so the page
// checks exactly the same thing for quick feedback. But anyone can call the API
// without the page, so these are the checks that actually count. Every regex
// here runs through safe-regex.js, under a time limit, and fails closed.
//
// Each validator returns { value } or { error }, and never throws.

const Patterns = require('./public/patterns');
const { createSafeExecute } = require('./safe-regex');

const MAX_INT = 2147483647; // Postgres INTEGER

const check = Patterns.createChecker(createSafeExecute());

// Keep just { value } or { error } -- `reason` is for tests and the browser.
const outcome = ({ value, error }) => (error ? { error } : { value });

// Route parameters arrive as strings. Accept only plain positive integers that
// fit in a Postgres INTEGER, so "7abc", "1e3" or "99999999999" never reach SQL.
const parseId = (input) => {
  const text = typeof input === 'number' ? String(input) : input;
  const { value } = check('id', text);
  return value !== undefined && Number(value) <= MAX_INT ? Number(value) : null;
};

const normalizeTopic = (text) => Patterns.rules.topic.normalize(text);
const validateTopic = (input) => outcome(check('topic', input));

const validateUsername = (input) => outcome(check('username', input));

const validatePassword = (input) => outcome(check('password', input));

// For sign-in: not "is this a good password" (old accounts may predate a rule)
// but "could this possibly be one". Postgres can't store NUL, and nothing over
// the length cap was ever accepted. No regex needed.
const couldBePassword = (input) =>
  typeof input === 'string' &&
  input.length <= Patterns.rules.password.maxInputLength &&
  !input.includes('\u0000');

// What an admin may create: a role, plus a queue only when the role is TA.
const validateRole = (role = 'student', queueId = null) => {
  const checked = check('role', role);
  if (checked.error) return { error: checked.error };
  if (checked.value !== 'ta') return { value: { role: checked.value, queueId: null } };
  const id = parseId(queueId);
  if (id === null) return { error: 'A TA needs a queue' };
  return { value: { role: 'ta', queueId: id } };
};

// "Bearer <jwt>" -> the jwt, or null for anything else.
const bearerToken = (header = '') => {
  const { value } = check('bearer', header);
  return value === undefined ? null : value.slice('Bearer '.length);
};

module.exports = {
  MAX_INT,
  TOPIC_MAX: Patterns.TOPIC_MAX,
  PASSWORD_MIN: Patterns.PASSWORD_MIN,
  ROLES: Patterns.ROLES,
  charLength: Patterns.charLength,
  check,
  parseId,
  normalizeTopic,
  validateTopic,
  validateUsername,
  validatePassword,
  couldBePassword,
  validateRole,
  bearerToken,
};
