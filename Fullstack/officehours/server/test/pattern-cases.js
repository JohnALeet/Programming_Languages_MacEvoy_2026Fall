'use strict';

// What each rule in public/patterns.js must let through and must stop, as
// plain data. test/patterns.test.js runs every case against the regexes; the
// username cases also run against Postgres's username_format CHECK in
// test/schema.test.js, to prove the two languages' regexes agree.
//
// `accept` maps raw input -> the tidied value the rule should produce.
// `reject` lists raw inputs the rule must refuse.

const CASES = {
  username: {
    accept: {
      ada: 'ada',
      '  Ada  ': 'ada', // trimmed and lowercased before the regex runs
      'ada\n': 'ada', // trim() removes surrounding line breaks too
      'ta/330': 'ta/330',
      'j.leet': 'j.leet',
      a_b: 'a_b',
      'a-b': 'a-b',
      '7up': '7up',
      ab: 'ab', // shortest: 2
      ['a'.repeat(32)]: 'a'.repeat(32), // longest: 32
    },
    reject: [
      '',
      'a', // too short
      'a'.repeat(33), // too long
      '-ada', // must start with a letter or digit
      '.ada',
      '/ada',
      '_ada',
      'has space',
      'ada\tlovelace',
      'ad\na', // ...but not one in the middle
      '<script>',
      "o'brien",
      'ada@example',
      'adá', // only ASCII letters
      'ada\u0000',
      'ada\u202E',
      'ａｄａ', // fullwidth letters
    ],
  },

  password: {
    accept: {
      '12345678': '12345678', // the only rules are length and no control characters
      'correct horse battery staple': 'correct horse battery staple',
      '  spaces count  ': '  spaces count  ', // never trimmed
      'pässwörd': 'pässwörd',
      ['x'.repeat(72)]: 'x'.repeat(72),
      ['\u{1F511}'.repeat(18)]: '\u{1F511}'.repeat(18), // 18 emoji = 72 bytes exactly
    },
    reject: [
      '',
      '1234567', // 7 characters
      'x'.repeat(73),
      'é'.repeat(37), // 37 characters but 74 bytes: bcrypt would cut it short
      '\u{1F511}'.repeat(19), // 76 bytes
      'tab\there!!',
      'newline\nhere',
      'nul\u0000here!',
      'escape\u001b[2J',
      'del\u007fhere!!',
    ],
  },

  topic: {
    accept: {
      'Why is my loop off by one?': 'Why is my loop off by one?',
      '  closures\n\tvs   objects  ': 'closures vs objects', // whitespace tidied first
      '<img src=x onerror=alert(1)>': '<img src=x onerror=alert(1)>', // escaping is the renderer's job
      "'); DROP TABLE tickets; --": "'); DROP TABLE tickets; --",
      'Rust の借用チェッカー': 'Rust の借用チェッカー',
      'x': 'x',
      ['a'.repeat(200)]: 'a'.repeat(200),
      ['\u{1F41B}'.repeat(200)]: '\u{1F41B}'.repeat(200), // 400 UTF-16 units, 200 characters
    },
    reject: [
      '',
      '   \n\t ',
      'a'.repeat(201),
      '\u{1F41B}'.repeat(201),
      'a '.repeat(150), // 299 characters even after tidying
      'nul\u0000',
      'bell\u0007',
      'escape \u001b[31mred',
      'del\u007f',
      'c1 \u0085 control',
      'abc\u202Edcba', // right-to-left override
      'isolate \u2066x\u2069',
      'lone \uD800 surrogate',
      'x'.repeat(2001), // over maxInputLength: refused before the regex runs
    ],
  },

  id: {
    accept: { 1: '1', 42: '42', 2147483647: '2147483647', 9999999999: '9999999999' },
    reject: ['', '0', '01', '-1', '+1', '1.5', '1e3', '0x1f', '7abc', ' 7', '7 ', '١٢', '12345678901', 'NaN'],
  },

  role: {
    accept: { student: 'student', ta: 'ta', admin: 'admin' },
    reject: ['', 'root', 'Admin', ' ta', 'ta ', 'xxtaxx', 'studentx', 'xadmin', 'student|ta', 'tata'],
  },

  bearer: {
    accept: { 'Bearer aaa.bbb.ccc': 'Bearer aaa.bbb.ccc', 'Bearer a-_9.B-_0.c': 'Bearer a-_9.B-_0.c' },
    reject: [
      '',
      'Bearer',
      'Bearer aaa.bbb.',
      'Bearer aaa..ccc',
      'bearer aaa.bbb.ccc',
      'Bearer  aaa.bbb.ccc',
      'Bearer aaa.bbb.ccc.ddd',
      'Bearer aaa.b=b.ccc',
      'Basic dXNlcjpwYXNz',
    ],
  },
};

module.exports = { CASES };
