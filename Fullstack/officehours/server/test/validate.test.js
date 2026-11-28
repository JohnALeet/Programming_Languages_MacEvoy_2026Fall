'use strict';

// Unit tests for the server's validators (validate.js): the regex rules from
// public/patterns.js, run the way the server runs them -- through
// safe-regex.js, under a time limit. No database, no server.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const validate = require('../validate');

describe('parseId', () => {
  it('accepts plain positive integers', () => {
    assert.equal(validate.parseId('1'), 1);
    assert.equal(validate.parseId('42'), 42);
    assert.equal(validate.parseId(7), 7);
    assert.equal(validate.parseId('2147483647'), 2147483647);
  });

  it('rejects anything a Postgres INTEGER column would choke on', () => {
    for (const bad of ['0', '-1', '1.5', '1e3', '7abc', ' 7', '', 'NaN', '2147483648', '99999999999', null, undefined]) {
      assert.equal(validate.parseId(bad), null, `parseId(${JSON.stringify(bad)})`);
    }
  });
});

describe('validateTopic', () => {
  it('trims and collapses whitespace', () => {
    assert.deepEqual(validate.validateTopic('  closures\n\tvs   objects  '), { value: 'closures vs objects' });
  });

  it('rejects empty, blank and non-text topics', () => {
    assert.ok(validate.validateTopic('').error);
    assert.ok(validate.validateTopic('   \n ').error);
    assert.ok(validate.validateTopic(undefined).error);
    assert.ok(validate.validateTopic(42).error);
    assert.ok(validate.validateTopic({ $ne: '' }).error);
  });

  it('allows exactly TOPIC_MAX characters and no more', () => {
    assert.ok(validate.validateTopic('a'.repeat(validate.TOPIC_MAX)).value);
    assert.ok(validate.validateTopic('a'.repeat(validate.TOPIC_MAX + 1)).error);
  });

  it('counts characters the way Postgres does, not UTF-16 units', () => {
    // 200 emoji are 400 UTF-16 units but 200 characters to char_length().
    const emoji = '\u{1F41B}'.repeat(validate.TOPIC_MAX);
    assert.equal(emoji.length, 400);
    assert.equal(validate.charLength(emoji), 200);
    assert.ok(validate.validateTopic(emoji).value);
  });

  it('leaves markup alone -- escaping is the renderer\'s job, not the validator\'s', () => {
    const topic = '<img src=x onerror=alert(1)>';
    assert.deepEqual(validate.validateTopic(topic), { value: topic });
  });
});

describe('validateUsername', () => {
  it('normalizes case and surrounding space', () => {
    assert.deepEqual(validate.validateUsername('  Ada '), { value: 'ada' });
    assert.deepEqual(validate.validateUsername('ta/330'), { value: 'ta/330' });
  });

  it('rejects markup, spaces, and lengths outside 2-32', () => {
    for (const bad of ['<script>', 'a', 'has space', '-leading', 'x'.repeat(33), '', null, 7]) {
      assert.ok(validate.validateUsername(bad).error, `validateUsername(${JSON.stringify(bad)})`);
    }
  });
});

describe('validatePassword', () => {
  it('requires at least 8 characters', () => {
    assert.ok(validate.validatePassword('1234567').error);
    assert.deepEqual(validate.validatePassword('12345678'), { value: '12345678' });
  });

  it('rejects passwords bcrypt would silently truncate', () => {
    assert.ok(validate.validatePassword('x'.repeat(72)).value);
    assert.ok(validate.validatePassword('x'.repeat(73)).error);
    assert.ok(validate.validatePassword('é'.repeat(37)).error); // 74 bytes in UTF-8
  });

  it('rejects non-strings', () => {
    assert.ok(validate.validatePassword(12345678).error);
    assert.ok(validate.validatePassword(undefined).error);
  });
});

describe('validateRole', () => {
  it('defaults to student', () => {
    assert.deepEqual(validate.validateRole(), { value: { role: 'student', queueId: null } });
  });

  it('attaches a queue only to TAs', () => {
    assert.deepEqual(validate.validateRole('ta', '2'), { value: { role: 'ta', queueId: 2 } });
    assert.deepEqual(validate.validateRole('admin', '2'), { value: { role: 'admin', queueId: null } });
  });

  it('rejects unknown roles and TAs without a queue', () => {
    assert.ok(validate.validateRole('root').error);
    assert.ok(validate.validateRole('ta').error);
    assert.ok(validate.validateRole('ta', 'abc').error);
  });
});

describe('bearerToken', () => {
  it('takes the token out of a well-formed header', () => {
    assert.equal(validate.bearerToken('Bearer aaa.bbb.ccc'), 'aaa.bbb.ccc');
  });

  it('refuses anything that is not exactly "Bearer <three base64url parts>"', () => {
    for (const bad of [
      undefined, '', 'Bearer', 'Bearer ', 'bearer aaa.bbb.ccc', 'Basic aaa.bbb.ccc', 'Bearer  aaa.bbb.ccc',
      'Bearer aaa.bbb.ccc extra', 'Bearer aaa.bbb.', 'Bearer aaa.bbb', 'Bearer aaa.b+b.ccc', `Bearer a.${'b'.repeat(5000)}.c`,
    ]) {
      assert.equal(validate.bearerToken(bad), null, JSON.stringify(bad));
    }
  });
});

describe('couldBePassword (for sign-in)', () => {
  it('lets through anything that might be a stored password', () => {
    assert.equal(validate.couldBePassword('studentpass'), true);
    assert.equal(validate.couldBePassword('tab\there is fine at sign-in'), true);
  });

  it('refuses what no account can have', () => {
    for (const bad of ['x\u0000y', 'x'.repeat(257), 42, null]) assert.equal(validate.couldBePassword(bad), false);
  });
});
