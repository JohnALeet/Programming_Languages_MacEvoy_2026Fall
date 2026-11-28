'use strict';

// Pure functions only: no database, no clock, no request objects. Everything a
// function needs arrives as an argument and nothing is mutated, so each rule
// here can be tested with fixed inputs (test/logic.test.js) -- the "pure
// function" argument from the field guide's section 9.3, applied to this app.

const DEFAULT_HELP_MINUTES = 10; // guess for a queue with no history yet
const RECENT_SAMPLE = 10; // how many recent sessions the average looks at

// Input validation lives in validate.js (with the shared regular expressions in
// public/patterns.js): it runs regexes under a time limit, which needs node:vm,
// and this file imports nothing.

// ---------------------------------------------------------------------------
// Permissions. The root account holds every role, as in the parking example.

const isAdmin = (user) => Boolean(user && (user.is_root || user.role === 'admin'));
const isStudent = (user) => Boolean(user && (user.is_root || user.role === 'student'));
const isTaFor = (user, queueId) =>
  Boolean(user && (user.is_root || (user.role === 'ta' && user.queue_id === queueId)));

// Open/close a queue and see who is in it (names and topics).
const canStaffQueue = (user, queueId) => isAdmin(user) || isTaFor(user, queueId);
// Take the next student.
const canHelpQueue = (user, queueId) => isTaFor(user, queueId);
// Mark a session finished: the TA who claimed it, or an admin cleaning up.
const canFinishTicket = (user, ticket) =>
  isAdmin(user) || Boolean(user && ticket.helper_id === user.id);

// ---------------------------------------------------------------------------
// Wait estimates.

const minutesBetween = (start, end) => (new Date(end) - new Date(start)) / 60000;

// Mean length of the most recent finished sessions. A pipeline -- filter,
// order, take, measure, sum -- with no mutable accumulator.
const averageHelpMinutes = (
  finished,
  { fallback = DEFAULT_HELP_MINUTES, sample = RECENT_SAMPLE } = {}
) => {
  const durations = finished
    .filter((ticket) => ticket.claimed_at && ticket.finished_at)
    .toSorted((a, b) => new Date(b.finished_at) - new Date(a.finished_at))
    .slice(0, sample)
    .map((ticket) => minutesBetween(ticket.claimed_at, ticket.finished_at));

  return durations.length === 0
    ? fallback
    : durations.reduce((total, minutes) => total + minutes, 0) / durations.length;
};

// Someone with `ahead` people in front of them, served by `helpers` TAs who
// each take `avgHelpMinutes` per student. When nobody is mid-session we still
// assume one TA, rather than promising an infinite or zero wait.
const estimateWaitMinutes = ({ ahead, avgHelpMinutes, helpers }) =>
  ahead <= 0 ? 0 : Math.ceil((ahead * avgHelpMinutes) / Math.max(1, helpers));

// Pure from the outside -- same input, same Map out, input untouched -- while
// using ordinary mutation inside, the "black-box functional" idea of section 4.6.
const groupBy = (items, keyOf) => {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
};

// Decorate a queue row (from SQL) with the numbers the board shows.
const summarizeQueue = (queue, finished) => {
  const avgHelpMinutes = averageHelpMinutes(finished);
  return {
    ...queue,
    avg_help_minutes: Math.round(avgHelpMinutes),
    // A closed queue takes no one new, so "how long if I join now" has no answer.
    est_wait_minutes: queue.is_open
      ? estimateWaitMinutes({ ahead: queue.waiting, avgHelpMinutes, helpers: queue.helping })
      : null,
  };
};

// Decorate one of a student's own tickets with their place in line.
const describeTicket = (ticket, finished, helpers) => {
  if (ticket.status !== 'waiting') return { ...ticket, position: null, est_wait_minutes: null };
  return {
    ...ticket,
    position: ticket.ahead + 1,
    est_wait_minutes: estimateWaitMinutes({
      ahead: ticket.ahead,
      avgHelpMinutes: averageHelpMinutes(finished),
      helpers,
    }),
  };
};

module.exports = {
  DEFAULT_HELP_MINUTES,
  RECENT_SAMPLE,
  isAdmin,
  isStudent,
  isTaFor,
  canStaffQueue,
  canHelpQueue,
  canFinishTicket,
  minutesBetween,
  averageHelpMinutes,
  estimateWaitMinutes,
  groupBy,
  summarizeQueue,
  describeTicket,
};
