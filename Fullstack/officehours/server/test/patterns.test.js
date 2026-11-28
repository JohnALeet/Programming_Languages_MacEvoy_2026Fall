'use strict';

// The regular expressions in public/patterns.js, tested on their own: no
// browser, no server, no database. If a rule changes, these say exactly which
// inputs it now lets through or stops.
//
//   1. every rule accepts and rejects what test/pattern-cases.js says
//   2. the anchors and the (?: ) around alternatives do what the comments claim
//   3. the auditor rejects each unsafe construct, and every shipped pattern passes it
//   4. limits: over-long input is refused before any regex runs
//   5. timeouts: a runaway regex is stopped, and the input is REFUSED
//   6. the shipped patterns stay fast on their worst inputs
//   7. the file loads in a browser-like global scope, not just in Node

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Patterns = require('../public/patterns');
const { createSafeExecute, REGEX_TIMEOUT_MS } = require('../safe-regex');
const { CASES } = require('./pattern-cases');

const quiet = { warn: () => {} };
const plain = Patterns.createChecker((pattern, value) => pattern.test(value));
const safe = Patterns.createChecker(createSafeExecute({ log: quiet }));

const show = (text) => JSON.stringify(text.length > 40 ? `${text.slice(0, 20)}...(${text.length})` : text);

// ---------------------------------------------------------------------------

describe('each rule lets through exactly what the case table says', () => {
  it('has cases for every rule, and a rule for every case', () => {
    assert.deepEqual(Object.keys(CASES).sort(), Object.keys(Patterns.rules).sort());
  });

  for (const [name, { accept, reject }] of Object.entries(CASES)) {
    describe(name, () => {
      it('accepts, and tidies to the expected value', () => {
        for (const [input, expected] of Object.entries(accept)) {
          assert.deepEqual(safe(name, input), { value: expected }, `${name} ${show(input)}`);
        }
      });

      it('rejects, with a message', () => {
        for (const input of reject) {
          const result = safe(name, input);
          assert.equal(result.value, undefined, `${name} let through ${show(input)}`);
          assert.equal(typeof result.error, 'string');
          assert.ok(result.error.length > 0);
        }
      });

      it('refuses anything that is not a string', () => {
        for (const input of [undefined, null, 7, true, ['ada'], { $ne: '' }]) {
          assert.equal(safe(name, input).reason, 'type', `${name} ${JSON.stringify(input)}`);
        }
      });

      it('gives the same answers with or without the time limit', () => {
        for (const input of [...Object.keys(accept), ...reject]) {
          assert.deepEqual(plain(name, input), safe(name, input), show(input));
        }
      });
    });
  }

  it('explains each kind of topic problem differently', () => {
    assert.equal(plain('topic', '  ').error, 'Say what you need help with');
    assert.match(plain('topic', 'a'.repeat(201)).error, /200 characters or fewer/);
    assert.match(plain('topic', 'a\u0000b').error, /control or text-direction/);
  });

  it('explains each kind of password problem differently', () => {
    assert.match(plain('password', 'short').error, /at least 8/);
    assert.match(plain('password', 'x'.repeat(73)).error, /too long/);
    assert.equal(plain('password', 'é'.repeat(37)).reason, 'extra'); // regex OK, byte limit not
    assert.match(plain('password', 'tab\there!!').error, /control characters/);
  });

  it('refuses an unknown rule name loudly instead of passing the input', () => {
    assert.throws(() => plain('nickname', 'ada'), /No pattern named nickname/);
    assert.throws(() => plain('constructor', 'ada'), /No pattern named/);
    assert.throws(() => plain('__proto__', 'ada'), /No pattern named/);
  });
});

// ---------------------------------------------------------------------------

describe('the syntax means what the comments say', () => {
  it('^ and $ make the WHOLE value match, not just part of it', () => {
    const { pattern } = Patterns.rules.username;
    assert.equal(pattern.test('ada'), true);
    assert.equal(pattern.test('<script>ada'), false);
    assert.equal(pattern.test('ada</script>'), false);
    // Without the anchors, a username hidden inside markup would pass:
    assert.equal(new RegExp(pattern.source.slice(1, -1), 'u').test('<script>ada'), true);
  });

  it('(?: ) makes ^ and $ apply to every alternative (rule 5)', () => {
    const grouped = Patterns.rules.role.pattern;
    const ungrouped = /^student|ta|admin$/u; // what it looks like it means, but isn't
    for (const role of ['student', 'ta', 'admin']) {
      assert.equal(grouped.test(role), true);
      assert.equal(ungrouped.test(role), true);
    }
    // ungrouped really means (^student) OR (ta anywhere) OR (admin$):
    for (const sneaky of ['xxtaxx', 'studentx', 'xadmin', 'meta']) {
      assert.equal(ungrouped.test(sneaky), true, sneaky);
      assert.equal(grouped.test(sneaky), false, sneaky);
    }
    assert.deepEqual(Patterns.auditPattern(ungrouped.source).length > 0, true);
  });

  it('a {min,max} repeat counts code points, as Postgres does, thanks to the u flag', () => {
    const emoji = '\u{1F41B}'.repeat(200);
    assert.equal(emoji.length, 400);
    assert.equal(Patterns.rules.topic.pattern.test(emoji), true);
    // Without u, each emoji is two "characters" and 200 of them are too many:
    assert.equal(new RegExp('^[^\\0]{1,200}$').test(emoji), false);
  });

  it('every pattern has the u flag and neither g nor y', () => {
    for (const [name, { pattern }] of Object.entries(Patterns.rules)) {
      assert.equal(pattern.flags, 'u', name);
    }
  });

  it('gives the same answer every time (no lastIndex state)', () => {
    for (let i = 0; i < 3; i++) assert.deepEqual(plain('username', 'ada'), { value: 'ada' });
  });
});

// ---------------------------------------------------------------------------

describe('verbose`` source', () => {
  it('drops comments and layout, keeping escapes as written', () => {
    const source = Patterns.verbose`
      ^
      [a-z]{1,3}   # some letters
      \x20         # a literal space has to be written out
      \.           # a literal dot
      $
    `;
    assert.equal(source, '^[a-z]{1,3}\\x20\\.$');
  });

  it('refuses a stray # rather than silently truncating the pattern', () => {
    assert.throws(() => Patterns.verbose`^a#b$`, /A # survived/);
  });

  it('refuses ${} substitutions, so every pattern is written out in full', () => {
    const part = 'a{1,2}';
    assert.throws(() => Patterns.verbose`^${part}$`, /no \$\{\} substitutions/);
  });
});

// ---------------------------------------------------------------------------

describe('the safety audit', () => {
  it('passes every pattern the app ships', () => {
    for (const [name, { pattern }] of Object.entries(Patterns.rules)) {
      assert.deepEqual(Patterns.auditPattern(pattern.source), [], name);
    }
  });

  const refuses = {
    'unanchored start': ['[a-z]{1,5}$', /rule 1/],
    'unanchored end': ['^[a-z]{1,5}', /rule 1/],
    '^ in the middle': ['^a^b$', /rule 1/],
    'escaped $ is not an anchor': ['^a\\$', /rule 1/],
    'unbounded *': ['^a*$', /rule 2/],
    'unbounded +': ['^a+$', /rule 2/],
    'open-ended {n,}': ['^a{2,}$', /rule 2/],
    'huge repeat': ['^a{1,100000}$', /rule 2/],
    'min above max': ['^a{5,2}$', /minimum above/],
    'nested quantifiers (a{1,9}){1,9}': ['^(?:a{1,9}){1,9}$', /rule 3/],
    'nested quantifiers, deeper': ['^(?:(?:a?){1,9}b){1,9}$', /rule 3/],
    'nested quantifiers, classic (a+)+': ['^(?:a+)+$', /rule 3/],
    'repeated alternation (a|a){1,9}': ['^(?:a|a){1,9}$', /rule 4/],
    'repeated alternation (a|ab)?': ['^(?:a|ab)?$', /rule 4/],
    'top-level alternation': ['^student|ta$', /rule 5/],
    'duplicate alternatives': ['^(?:ta|ta)$', /rule 6/],
    'prefix alternatives': ['^(?:ta|tam)$', /rule 6/],
    'the any-character dot': ['^a.b$', /rule 7/],
    'capturing group': ['^(a)$', /rule 7/],
    'lookahead': ['^(?=a)a$', /rule 7/],
    'negative lookbehind': ['^(?<!a)b$', /rule 7/],
    'named group': ['^(?<x>a)$', /rule 7/],
    'backreference': ['^(?:a)\\1$', /rule 7/],
    'word boundary': ['^\\ba$', /rule 7/],
    'lazy quantifier': ['^a{1,3}?$', /rule 7/],
    'unclosed group': ['^(?:a$', /never closed/],
    'unclosed class': ['^[a-z$', /never closed/],
  };

  for (const [what, [source, problem]] of Object.entries(refuses)) {
    it(`refuses ${what}: /${source}/`, () => {
      const problems = Patterns.auditPattern(source);
      assert.ok(
        problems.some((message) => problem.test(message)),
        `expected ${problem} in ${JSON.stringify(problems)}`
      );
    });
  }

  it('does not mistake characters inside a [class] for syntax', () => {
    // * + . | ( and $ are all literals inside [ ].
    assert.deepEqual(Patterns.auditPattern('^[*+.|($]{1,3}$'), []);
    assert.deepEqual(Patterns.auditPattern('^[\\]a]{1,3}$'), []); // an escaped ] doesn't close it
  });

  it('allows one repeat on a group that has none inside', () => {
    assert.deepEqual(Patterns.auditPattern('^(?:ab){1,3}$'), []);
    assert.deepEqual(Patterns.auditPattern('^(?:student|ta)$'), []);
  });

  it('stops definePattern from building an unsafe regex at all', () => {
    assert.throws(() => Patterns.definePattern('^(?:a{1,9}){1,9}$'), /Unsafe pattern[\s\S]*rule 3/);
    assert.ok(Patterns.definePattern('^a{1,9}$') instanceof RegExp);
  });
});

// ---------------------------------------------------------------------------

describe('limits: long input is refused before any regex runs', () => {
  const counting = () => {
    const calls = [];
    const check = Patterns.createChecker((pattern, value) => {
      calls.push(value);
      return pattern.test(value);
    });
    return { calls, check };
  };

  for (const [name, rule] of Object.entries(Patterns.rules)) {
    it(`${name}: ${rule.maxInputLength} units is the most it will look at`, () => {
      const { calls, check } = counting();
      const result = check(name, 'a'.repeat(rule.maxInputLength + 1));
      assert.equal(result.reason, 'too-long');
      assert.equal(calls.length, 0, 'the regex should never have run');
    });
  }

  it('lets the regex run at exactly the limit', () => {
    const { calls, check } = counting();
    check('topic', ' '.repeat(Patterns.rules.topic.maxInputLength));
    assert.equal(calls.length, 1);
  });
});

// ---------------------------------------------------------------------------

describe('timeouts: a check that cannot finish refuses the input', () => {
  // A deliberately catastrophic regex, of the kind the audit forbids: on
  // "aaaa...!" it tries every way of splitting the a's, 2^n of them.
  const evil = /^(a+)+$/;
  const attack = `${'a'.repeat(40)}!`;

  it('safe-regex stops a runaway regex at its time limit', () => {
    const execute = createSafeExecute({ timeoutMs: 50, log: quiet });
    const started = performance.now();
    assert.throws(() => execute(evil, attack), { code: 'ERR_SCRIPT_EXECUTION_TIMEOUT' });
    const elapsed = performance.now() - started;
    assert.ok(elapsed < 1000, `took ${Math.round(elapsed)}ms to give up`);
  });

  it('the checker turns that timeout into a refusal, not a pass', () => {
    const execute = createSafeExecute({ timeoutMs: 50, log: quiet });
    // Swap the evil regex in for the shipped one, to see what the checker does
    // when its executor throws.
    const check = Patterns.createChecker(() => execute(evil, attack));
    const result = check('username', 'ada');
    assert.equal(result.value, undefined);
    assert.equal(result.reason, 'unchecked');
    assert.match(result.error, /could not be checked, so it was refused/);
  });

  it('logs the timeout, so a slow pattern gets noticed', () => {
    const warnings = [];
    const execute = createSafeExecute({ timeoutMs: 20, log: { warn: (message) => warnings.push(message) } });
    assert.throws(() => execute(evil, attack));
    assert.match(warnings[0], /timed out after 20ms on 41 characters; input refused/);
  });

  it('fails closed on any executor failure, and on any answer but true', () => {
    const answers = [
      () => {
        throw new Error('boom');
      },
      () => undefined,
      () => 1,
      () => 'true',
      () => ({}),
      () => false,
    ];
    for (const answer of answers) {
      const result = Patterns.createChecker(answer)('username', 'ada');
      assert.equal(result.value, undefined, String(answer));
      assert.ok(result.error);
    }
  });

  it('refuses a g or y regex, whose lastIndex would make answers depend on history', () => {
    const execute = createSafeExecute({ log: quiet });
    assert.throws(() => execute(/a/g, 'a'), TypeError);
    assert.throws(() => execute(/a/y, 'a'), TypeError);
    assert.throws(() => execute(/a/, 42), TypeError);
  });

  it('has a short default limit', () => {
    assert.ok(REGEX_TIMEOUT_MS > 0 && REGEX_TIMEOUT_MS <= 100);
    assert.throws(() => createSafeExecute({ timeoutMs: 0 }));
    assert.throws(() => createSafeExecute({ timeoutMs: Infinity }));
  });
});

// ---------------------------------------------------------------------------

describe('the shipped patterns stay fast on their worst inputs', () => {
  // The longest input each rule will look at, built to make a backtracking
  // engine work as hard as possible: almost-matches that fail at the very end.
  const worst = {
    username: ['a'.repeat(63) + '!', `a${'.'.repeat(62)}!`],
    password: ['x'.repeat(255) + '\u0000', '\u{1F511}'.repeat(128)],
    topic: ['a'.repeat(1999) + '\u0000', 'a '.repeat(1000), '\u{1F41B}'.repeat(1000)],
    id: ['9'.repeat(10), '1'.repeat(9) + 'x'],
    role: ['studen' + 't'.repeat(10), 'a'.repeat(16)],
    bearer: [`Bearer ${'a'.repeat(200)}.${'b'.repeat(1000)}.${'c'.repeat(200)}!`, `Bearer ${'a.'.repeat(1000)}`],
  };

  it('covers every rule', () => {
    assert.deepEqual(Object.keys(worst).sort(), Object.keys(Patterns.rules).sort());
  });

  for (const [name, inputs] of Object.entries(worst)) {
    it(`${name} answers each in well under the time limit`, () => {
      for (const input of inputs) {
        const started = performance.now();
        for (let i = 0; i < 100; i++) Patterns.rules[name].pattern.test(Patterns.rules[name].normalize(input));
        const each = (performance.now() - started) / 100;
        assert.ok(each < 1, `${name} took ${each.toFixed(3)}ms on ${show(input)}`);
        // ...and none of them times out under the real limit.
        assert.notEqual(safe(name, input).reason, 'unchecked', show(input));
      }
    });
  }
});

// ---------------------------------------------------------------------------

describe('one file for both sides', () => {
  it('defines a global Patterns when loaded as a browser <script> or worker', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'patterns.js'), 'utf8');
    // A fresh global scope with no `module`, as in a page or a worker.
    const browserish = vm.createContext({ TextEncoder });
    vm.runInContext(source, browserish);
    const { Patterns: inBrowser } = browserish;
    assert.ok(inBrowser, 'expected a global Patterns');
    assert.deepEqual(Object.keys(inBrowser.rules), Object.keys(Patterns.rules));
    for (const name of Object.keys(Patterns.rules)) {
      assert.equal(inBrowser.rules[name].pattern.source, Patterns.rules[name].pattern.source, name);
    }
    const check = inBrowser.createChecker((pattern, value) => pattern.test(value));
    assert.deepEqual({ ...check('username', '  Ada ') }, { value: 'ada' });
  });

  it('is frozen, so neither side can change a rule at runtime', () => {
    assert.ok(Object.isFrozen(Patterns));
    assert.ok(Object.isFrozen(Patterns.rules));
    for (const rule of Object.values(Patterns.rules)) assert.ok(Object.isFrozen(rule));
  });
});
