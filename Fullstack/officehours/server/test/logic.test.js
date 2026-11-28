'use strict';

// Unit tests for the pure business rules. No database, no server: every input
// is spelled out, so a failure points at exactly one function.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const logic = require('../logic');

const at = (minutesAfterNine) => new Date(Date.UTC(2026, 9, 1, 9, minutesAfterNine)).toISOString();
const session = (claimedAt, finishedAt) => ({ claimed_at: at(claimedAt), finished_at: at(finishedAt) });

describe('permissions', () => {
  const root = { id: 1, role: 'admin', is_root: true, queue_id: null };
  const admin = { id: 2, role: 'admin', is_root: false, queue_id: null };
  const ta = { id: 3, role: 'ta', is_root: false, queue_id: 2 };
  const student = { id: 4, role: 'student', is_root: false, queue_id: null };

  it('lets staff of a queue manage it, and only that queue', () => {
    assert.equal(logic.canStaffQueue(ta, 2), true);
    assert.equal(logic.canStaffQueue(ta, 1), false);
    assert.equal(logic.canStaffQueue(admin, 1), true);
    assert.equal(logic.canStaffQueue(student, 2), false);
    assert.equal(logic.canStaffQueue(null, 2), false);
  });

  it('lets only that queue\'s TAs (and root) take students', () => {
    assert.equal(logic.canHelpQueue(ta, 2), true);
    assert.equal(logic.canHelpQueue(ta, 1), false);
    assert.equal(logic.canHelpQueue(admin, 2), false);
    assert.equal(logic.canHelpQueue(root, 1), true);
  });

  it('lets students (and root) join queues', () => {
    assert.equal(logic.isStudent(student), true);
    assert.equal(logic.isStudent(ta), false);
    assert.equal(logic.isStudent(root), true);
    assert.equal(logic.isStudent(undefined), false);
  });

  it('lets the claiming TA or an admin finish a ticket', () => {
    assert.equal(logic.canFinishTicket(ta, { helper_id: 3 }), true);
    assert.equal(logic.canFinishTicket(ta, { helper_id: 99 }), false);
    assert.equal(logic.canFinishTicket(admin, { helper_id: 99 }), true);
    assert.equal(logic.canFinishTicket(student, { helper_id: 3 }), false);
  });
});

describe('averageHelpMinutes', () => {
  it('falls back to the default when a queue has no history', () => {
    assert.equal(logic.averageHelpMinutes([]), logic.DEFAULT_HELP_MINUTES);
    assert.equal(logic.averageHelpMinutes([], { fallback: 4 }), 4);
  });

  it('averages claim-to-finish durations', () => {
    assert.equal(logic.averageHelpMinutes([session(0, 6), session(10, 18), session(20, 33)]), 9);
  });

  it('ignores sessions missing a timestamp', () => {
    assert.equal(logic.averageHelpMinutes([session(0, 6), { claimed_at: at(1), finished_at: null }]), 6);
  });

  it('uses only the most recent sessions, whatever order they arrive in', () => {
    const old = session(0, 60); // a 60-minute session long ago
    const recent = [session(100, 104), session(110, 114)];
    assert.equal(logic.averageHelpMinutes([old, ...recent], { sample: 2 }), 4);
    assert.equal(logic.averageHelpMinutes([recent[1], old, recent[0]], { sample: 2 }), 4);
  });

  it('does not reorder or modify its input', () => {
    const input = [session(0, 6), session(10, 30)];
    const before = structuredClone(input);
    logic.averageHelpMinutes(input, { sample: 1 });
    assert.deepEqual(input, before);
  });
});

describe('estimateWaitMinutes', () => {
  it('is zero for the person at the front', () => {
    assert.equal(logic.estimateWaitMinutes({ ahead: 0, avgHelpMinutes: 9, helpers: 1 }), 0);
  });

  it('scales with the line and divides by the TAs working it', () => {
    assert.equal(logic.estimateWaitMinutes({ ahead: 2, avgHelpMinutes: 9, helpers: 1 }), 18);
    assert.equal(logic.estimateWaitMinutes({ ahead: 2, avgHelpMinutes: 9, helpers: 2 }), 9);
  });

  it('rounds up, never promising less than the arithmetic says', () => {
    assert.equal(logic.estimateWaitMinutes({ ahead: 1, avgHelpMinutes: 7.2, helpers: 1 }), 8);
  });

  it('assumes one TA when nobody is mid-session', () => {
    assert.equal(logic.estimateWaitMinutes({ ahead: 3, avgHelpMinutes: 5, helpers: 0 }), 15);
  });
});

describe('groupBy', () => {
  it('groups without touching the input', () => {
    const rows = [{ q: 1 }, { q: 2 }, { q: 1 }];
    const groups = logic.groupBy(rows, (row) => row.q);
    assert.deepEqual(groups.get(1), [{ q: 1 }, { q: 1 }]);
    assert.deepEqual(groups.get(2), [{ q: 2 }]);
    assert.equal(groups.get(3), undefined);
    assert.deepEqual(rows, [{ q: 1 }, { q: 2 }, { q: 1 }]);
  });
});

describe('summarizeQueue', () => {
  const history = [session(0, 6), session(10, 18), session(20, 33)];

  it('estimates the wait for someone joining now', () => {
    const summary = logic.summarizeQueue({ id: 2, is_open: true, waiting: 2, helping: 0 }, history);
    assert.equal(summary.avg_help_minutes, 9);
    assert.equal(summary.est_wait_minutes, 18);
    assert.equal(summary.id, 2, 'keeps the original fields');
  });

  it('gives no estimate for a closed queue', () => {
    const summary = logic.summarizeQueue({ id: 3, is_open: false, waiting: 0, helping: 0 }, []);
    assert.equal(summary.est_wait_minutes, null);
    assert.equal(summary.avg_help_minutes, logic.DEFAULT_HELP_MINUTES);
  });
});

describe('describeTicket', () => {
  it('turns "people ahead" into a position and an estimate', () => {
    const ticket = logic.describeTicket({ id: 9, status: 'waiting', ahead: 1 }, [session(0, 10)], 0);
    assert.equal(ticket.position, 2);
    assert.equal(ticket.est_wait_minutes, 10);
  });

  it('has no position once a TA has claimed it', () => {
    const ticket = logic.describeTicket({ id: 9, status: 'helping', ahead: 0 }, [], 1);
    assert.equal(ticket.position, null);
    assert.equal(ticket.est_wait_minutes, null);
  });
});
