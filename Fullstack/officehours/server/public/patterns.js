'use strict';

// Every regular expression that decides what input is allowed, in ONE file
// shared by both halves of the app:
//
//   browser  <script src="patterns.js"> defines the global `Patterns`; the page
//            and public/pattern-worker.js use it to check fields as you type.
//   server   require('./public/patterns') -- server/validate.js checks every
//            request again, because anyone can skip the page and call the API.
//
// One copy means the two sides cannot drift apart. test/patterns.test.js tests
// these expressions on their own: no browser, no server, no database.
//
// =============================================================================
// HOW TO READ THE PATTERNS BELOW
//
// Each pattern is written one piece per line with a comment, the way Python's
// re.VERBOSE (or Perl's /x) allows. The verbose`` helper turns it into a normal
// regex by deleting:
//   - comments: a # at the start of a line or after a space, up to end of line
//   - all whitespace (spaces, tabs, newlines) -- it's layout, never content
// So a literal space must be written \x20 and a literal # must be \x23. The
// helper refuses a pattern with any # left over, so this can't go wrong quietly.
//
// Syntax used, and what each piece means:
//   ^ ... $        the WHOLE string must match, start to end -- not just part of it
//   [abc]          ONE character, any of a, b, c
//   [^abc]         ONE character, anything EXCEPT a, b, c
//   a-z            inside [ ]: a range, a through z
//   {2,31}         the piece just before, repeated 2 to 31 times (both inclusive)
//   {0,9}          ... 0 to 9 times, i.e. optional but at most 9
//   (?: x | y )    a group: exactly ONE of the alternatives x or y. "(?:" means
//                  the group only groups -- it captures nothing.
//   \p{Cc}         any Unicode control character (NUL, tab, ESC, DEL, ...)
//   \u{202E}       the one character with that code point
//   \x20           a space; \/ \. \- are a literal / . -
//
// Every pattern is compiled with the u (Unicode) flag. That makes an emoji one
// character, the way Postgres counts, and makes sloppy syntax an error instead
// of a silent literal (in u mode "\_" or "{,5}" throw rather than mean "_").
// No pattern uses g or y: those make a RegExp remember where its last match
// ended (lastIndex), so testing the same string twice could give two answers.
//
// =============================================================================
// SAFETY RULES -- enforced by auditPattern() when this file loads
//
// A pattern that breaks any rule throws at startup, so the server will not run
// and the tests fail; it can never quietly ship. The rules keep matching time
// proportional to input length (no "catastrophic backtracking"):
//
//   1. Anchored:   starts with ^ and ends with $, so the whole value is judged.
//   2. Bounded:    no * or + or {n,}. Every repeat states its maximum, so the
//                  pattern itself is a length limit.
//   3. No nested quantifiers: a repeated group may not contain a repeat.
//                  (a{1,9}){1,9} can split "aaaa..." in exponentially many ways,
//                  and a failing match tries all of them.
//   4. No repeated alternation: a repeated group may not contain |. (?:a|a){1,30}
//                  has the same problem as rule 3 when alternatives overlap.
//   5. Alternation is grouped: | only inside (?: ), never at the top level.
//                  ^student|ta|admin$ means "(starts with student) OR (contains
//                  ta) OR (ends with admin)" -- "xxtaxx" passes! ^(?:student|ta|
//                  admin)$ means what it looks like it means.
//   6. Alternatives are distinct: no literal alternative repeats, or is a prefix
//                  of a later one, so the left-to-right order JS tries them in
//                  can never change the answer.
//   7. Say what you mean: no "." (it silently skips newlines), no capturing
//                  groups, lookarounds, backreferences, \b, or lazy quantifiers.
//                  None is needed to test a whole field, and each one hides
//                  either extra meaning or extra backtracking.
//
// A clean audit is not the only defense. Input length is checked BEFORE any
// regex runs, and the regex itself runs under a time limit (server/safe-regex.js
// on the server, a Web Worker that is killed after a deadline in the browser).
// If the check can't finish -- timeout, crash, anything -- the input is
// REFUSED. A check that didn't run is never treated as a check that passed.

(function share(root, build) {
  const Patterns = build();
  if (typeof module === 'object' && module.exports) {
    module.exports = Patterns; // Node: require('./public/patterns')
  } else {
    root.Patterns = Patterns; // browser page or worker: the global Patterns
  }
})(globalThis, () => {
  const MAX_REPEAT = 1000; // largest {n,m} any pattern may use (rule 2)

  // ---------------------------------------------------------------------------
  // verbose`...`: commented, multi-line pattern source -> compact source.

  const verbose = (strings, ...substitutions) => {
    if (substitutions.length > 0) {
      throw new Error('verbose`` patterns take no ${} substitutions: write the pattern out in full');
    }
    const source = strings.raw[0]
      .split('\n')
      .map((line) => line.replace(/(?:^|\s)#.*$/u, '')) // drop the comment
      .join('')
      .replace(/\s/gu, ''); // drop the layout
    if (source.includes('#')) {
      throw new Error(`A # survived in ${source}: put a space before comments, write a literal # as \\x23`);
    }
    return source;
  };

  // ---------------------------------------------------------------------------
  // auditPattern(source): the safety rules above, checked by reading the
  // pattern's source one token at a time. Returns a list of problems; [] is clean.

  const SIMPLE_ESCAPES = new Set(['d', 'D', 's', 'S', 'w', 'W']);
  const SYNTAX_ESCAPES = new Set([...'^$\\.*+?()[]{}|/-']);

  const auditPattern = (source) => {
    const problems = [];
    const groups = []; // open (?: groups, innermost last
    let lastAtom = null; // what a quantifier right here would repeat
    let i = 0;

    const openGroup = () => ({ hasQuantifier: false, hasAlternation: false, branchStart: i, branches: [] });
    const top = openGroup(); // the whole pattern behaves like an outer group

    const current = () => groups.at(-1) ?? top;
    const fail = (message) => problems.push(`at ${i}: ${message}`);

    // Reads {m} or {m,n} at i; returns its length, or 0 if this isn't one.
    const readBraces = () => {
      const match = /^\{(\d{1,6})(,(\d{0,6}))?\}/u.exec(source.slice(i, i + 16));
      if (!match) return 0;
      const min = Number(match[1]);
      const max = match[2] === undefined ? min : match[3] === '' ? Infinity : Number(match[3]);
      if (max === Infinity) fail(`{${min},} has no maximum -- give one (rule 2)`);
      else if (max > MAX_REPEAT) fail(`{..${max}} is over the ${MAX_REPEAT} repeat limit (rule 2)`);
      if (min > max) fail(`{${min},${max}} has its minimum above its maximum`);
      return match[0].length;
    };

    const quantify = (length) => {
      if (!lastAtom) {
        fail('a repeat with nothing before it to repeat');
      } else if (lastAtom.group) {
        if (lastAtom.group.hasQuantifier) fail('a repeated group contains a repeat: nested quantifiers (rule 3)');
        if (lastAtom.group.hasAlternation) fail('a repeated group contains |: repeated alternation (rule 4)');
      }
      current().hasQuantifier = true;
      i += length;
      if (source[i] === '?') {
        fail('lazy quantifier (rule 7)');
        i += 1;
      }
      lastAtom = null; // a{2}{3} is not allowed
    };

    const endBranch = (group) => {
      group.branches.push(source.slice(group.branchStart, i));
      group.branchStart = i + 1;
    };

    // Rule 6, for branches made only of plain letters and digits.
    const checkBranches = (group) => {
      const literal = group.branches.filter((branch) => /^[A-Za-z0-9]{1,100}$/u.test(branch));
      literal.forEach((branch, index) => {
        for (const later of literal.slice(index + 1)) {
          if (later === branch) fail(`alternative "${branch}" appears twice (rule 6)`);
          else if (later.startsWith(branch)) {
            fail(`alternative "${branch}" is a prefix of later "${later}", so order matters (rule 6)`);
          }
        }
      });
    };

    if (source[0] !== '^') problems.push('the pattern must start with ^ (rule 1)');

    while (i < source.length) {
      const char = source[i];

      if (char === '\\') {
        const next = source[i + 1];
        const braced = /^\\[pPu]\{[A-Za-z0-9_=]{1,40}\}/u.exec(source.slice(i, i + 48));
        const hex = /^\\(?:x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4})/u.exec(source.slice(i, i + 6));
        if (braced) i += braced[0].length;
        else if (hex) i += hex[0].length;
        else if (SIMPLE_ESCAPES.has(next) || SYNTAX_ESCAPES.has(next)) i += 2;
        else {
          fail(`\\${next} is not allowed (rule 7: backreferences, \\b and friends)`);
          i += 2;
        }
        lastAtom = { group: null };
      } else if (char === '[') {
        // A character class is one character, however long its list. Skip to
        // the ] that closes it (an escaped \] does not).
        let j = i + 1;
        if (source[j] === '^') j += 1;
        if (source[j] === ']') j += 1; // []abc] -- ] first is a literal
        while (j < source.length && source[j] !== ']') j += source[j] === '\\' ? 2 : 1;
        if (j >= source.length) fail('[ is never closed');
        i = j + 1;
        lastAtom = { group: null };
      } else if (char === '(') {
        if (!source.startsWith('(?:', i)) {
          fail('only (?: ) groups are allowed: no capturing groups or lookarounds (rule 7)');
        }
        i += source.startsWith('(?', i) ? 3 : 1;
        const group = openGroup();
        group.branchStart = i;
        groups.push(group);
        lastAtom = null;
      } else if (char === ')') {
        const group = groups.pop();
        if (!group) {
          fail(') with no matching (');
          i += 1;
          continue;
        }
        endBranch(group);
        checkBranches(group);
        if (group.hasQuantifier) current().hasQuantifier = true;
        if (group.hasAlternation) current().hasAlternation = true;
        i += 1;
        lastAtom = { group };
      } else if (char === '|') {
        if (groups.length === 0) fail('| outside a group: wrap the alternatives in (?: ) (rule 5)');
        current().hasAlternation = true;
        endBranch(current());
        i += 1;
        lastAtom = null;
      } else if (char === '*' || char === '+') {
        fail(`${char} repeats without a maximum -- use {min,max} (rule 2)`);
        quantify(1);
      } else if (char === '?') {
        quantify(1);
      } else if (char === '{') {
        const length = readBraces();
        if (length === 0) {
          fail('{ that is not a {min,max} repeat -- write a literal { as \\{');
          i += 1;
        } else {
          quantify(length);
        }
      } else if (char === '^') {
        if (i !== 0) fail('^ anywhere but the very start (rule 1)');
        i += 1;
        lastAtom = null;
      } else if (char === '$') {
        if (i !== source.length - 1) fail('$ anywhere but the very end (rule 1)');
        i += 1;
        lastAtom = null;
      } else if (char === '.') {
        fail('"." is ambiguous (it skips newlines) -- list the characters you mean (rule 7)');
        i += 1;
        lastAtom = { group: null };
      } else {
        i += 1; // an ordinary literal character
        lastAtom = { group: null };
      }
    }

    if (groups.length > 0) problems.push('a ( is never closed');
    if (!source.endsWith('$') || source.endsWith('\\$')) problems.push('the pattern must end with $ (rule 1)');
    return problems;
  };

  // Audit, then compile. Throws (at load time) rather than build an unsafe regex.
  const definePattern = (source) => {
    const problems = auditPattern(source);
    if (problems.length > 0) {
      throw new Error(`Unsafe pattern /${source}/:\n  ${problems.join('\n  ')}`);
    }
    return new RegExp(source, 'u');
  };

  // ---------------------------------------------------------------------------
  // Helpers the rules share. None uses a regex on untrusted input.

  // Code points, the way Postgres char_length counts (an emoji is 1, not 2).
  const charLength = (text) => Array.from(text).length;
  const utf8Bytes = (text) => new TextEncoder().encode(text).length;

  const TOPIC_MAX = 200; // must match the topic_length CHECK in sql/init.sql
  const PASSWORD_MIN = 8;
  const PASSWORD_MAX_BYTES = 72; // bcrypt ignores everything past 72 bytes
  const ROLES = Object.freeze(['student', 'ta', 'admin']);

  // ---------------------------------------------------------------------------
  // The rules. Each one has:
  //   label           the field's name in messages
  //   summary         what is allowed, in plain words (shown on the page too)
  //   maxInputLength  longest raw input (UTF-16 units) we will even look at --
  //                   checked BEFORE normalizing or running the regex
  //   normalize       how the raw input is tidied before it is tested
  //   pattern         the regex the tidied value must match in full
  //   explain(value)  the message for a value that doesn't match
  //   extra(value)    (optional) a rule a regex can't express; null when it passes

  const rules = Object.freeze({
    username: Object.freeze({
      label: 'Username',
      summary: '2-32 characters: lowercase letters, digits, and . _ - /, starting with a letter or digit',
      maxInputLength: 64,
      normalize: (text) => text.trim().toLowerCase(),
      // Same rule as the username_format CHECK in sql/init.sql
      // ('^[a-z0-9][a-z0-9/._-]{1,31}$'); test/schema.test.js runs the same
      // examples through both to prove they agree.
      pattern: definePattern(verbose`
        ^
        [a-z0-9]            # 1st character: a lowercase letter or a digit
        [a-z0-9._\/\-]{1,31}  # then 1 to 31 more, each a lowercase letter, digit, . _ / or -
        $
      `),
      explain: () => 'Username must be 2-32 characters: lowercase letters, digits, and . _ - /, starting with a letter or digit',
    }),

    password: Object.freeze({
      label: 'Password',
      summary: `At least ${PASSWORD_MIN} characters (up to ${PASSWORD_MAX_BYTES} bytes), no control characters`,
      maxInputLength: 256,
      normalize: (text) => text, // never tidy a password: what you type is what counts
      pattern: definePattern(verbose`
        ^
        [^\p{Cc}]{8,72}     # 8 to 72 characters, each anything EXCEPT a control character
        $                   #   (NUL, tab, newline, ESC, DEL, ...); spaces and emoji are fine
      `),
      explain: (value) =>
        charLength(value) < PASSWORD_MIN
          ? `Password must be at least ${PASSWORD_MIN} characters`
          : charLength(value) > PASSWORD_MAX_BYTES
            ? 'Password is too long'
            : "Password can't contain control characters (tab, newline, ...)",
      // A byte limit, which a regex over characters can't express: "é" is one
      // character but two bytes, so 37 of them pass the regex and fail here.
      extra: (value) => (utf8Bytes(value) > PASSWORD_MAX_BYTES ? 'Password is too long' : null),
    }),

    topic: Object.freeze({
      label: 'Topic',
      summary: `Up to ${TOPIC_MAX} characters. Line breaks and runs of spaces become one space.`,
      maxInputLength: 2000,
      // Every run of whitespace (spaces, tabs, line breaks) becomes one space,
      // then the ends are trimmed. Splitting on a single \s -- no quantifier at
      // all -- does this in one linear pass.
      normalize: (text) =>
        text
          .split(/\s/u)
          .filter((word) => word !== '')
          .join(' '),
      // Whitespace is already tidied, so what's left to refuse is invisible
      // characters that would corrupt or disguise the text on the TA's screen.
      pattern: definePattern(verbose`
        ^
        [^                  # one character, anything EXCEPT:
          \p{Cc}            #   a control character (NUL, BEL, ESC, DEL, ...)
          \p{Cs}            #   half of a broken UTF-16 surrogate pair
          \u{202A}-\u{202E} #   a bidi embed/override, which can display text backwards
          \u{2066}-\u{2069} #   a bidi isolate, same problem
        ]{1,200}            # ... 1 to 200 such characters (= TOPIC_MAX)
        $
      `),
      explain: (value) => {
        if (value === '') return 'Say what you need help with';
        if (charLength(value) > TOPIC_MAX) return `Keep the topic to ${TOPIC_MAX} characters or fewer`;
        return "Topic can't contain invisible control or text-direction characters";
      },
    }),

    // Route parameters such as /api/queues/:id. The exact ceiling, 2147483647
    // (a Postgres INTEGER), is checked numerically in validate.parseId.
    id: Object.freeze({
      label: 'Id',
      summary: 'A positive whole number, 1 to 10 digits, no leading zero',
      maxInputLength: 10,
      normalize: (text) => text, // " 7" is not an id
      pattern: definePattern(verbose`
        ^
        [1-9]               # 1st digit: 1-9, so no 0, no leading zeros
        [0-9]{0,9}          # then 0 to 9 more digits
        $                   # nothing else: refuses "-1", "1.5", "1e3", "7abc"
      `),
      explain: () => 'Id must be a positive whole number',
    }),

    role: Object.freeze({
      label: 'Role',
      summary: 'One of: student, ta, admin',
      maxInputLength: 16,
      normalize: (text) => text, // exact spelling only: "Admin" is not a role
      // The (?: ) is what makes ^ and $ apply to every alternative -- see rule 5.
      pattern: definePattern(verbose`
        ^
        (?:                 # exactly one of:
          student
          | ta
          | admin
        )
        $
      `),
      explain: () => 'Role must be student, ta or admin',
    }),

    // The Authorization header: "Bearer " then a JWT, three base64url parts
    // joined by dots. The dot is in none of the three classes, so each repeat
    // has exactly one place it can stop -- adjacent repeats never compete for
    // the same characters, and matching can't backtrack between them.
    bearer: Object.freeze({
      label: 'Authorization header',
      summary: 'Bearer <token>',
      // This app's tokens are ~200 characters: {"alg":"HS256",...} header,
      // a few claims, a 43-character HS256 signature. The bounds leave room.
      maxInputLength: 2048,
      normalize: (text) => text,
      pattern: definePattern(verbose`
        ^
        Bearer\x20          # the scheme, exactly so, then one space
        [A-Za-z0-9_\-]{1,200}   # JWT header, base64url
        \.
        [A-Za-z0-9_\-]{1,1000}  # JWT claims, base64url
        \.
        [A-Za-z0-9_\-]{1,200}   # signature, base64url (an unsigned "alg: none" token has none, so fails here)
        $
      `),
      explain: () => 'Authorization must be "Bearer <token>"',
    }),
  });

  // ---------------------------------------------------------------------------
  // createChecker(execute): returns check(ruleName, input) -> { value } or
  // { error, reason }.
  //
  // `execute(pattern, value)` runs the regex. The server passes one with a
  // hard time limit; the browser worker passes pattern.test. Either way it is
  // FAIL-CLOSED: only a literal `true` from execute counts as a match, and a
  // throw (timeout, crash) refuses the input with reason 'unchecked'.
  //
  //   reason: 'type'        not a string
  //           'too-long'    longer than maxInputLength -- the regex never ran
  //           'no-match'    the regex ran and said no
  //           'unchecked'   the regex could not finish -- refused, not waved through
  //           'extra'       matched, but failed the rule's extra check

  const createChecker = (execute) => {
    if (typeof execute !== 'function') throw new Error('createChecker needs an execute(pattern, value) function');

    return (name, input) => {
      if (!Object.hasOwn(rules, name)) throw new Error(`No pattern named ${name}`);
      const rule = rules[name];

      if (typeof input !== 'string') return { error: `${rule.label} must be text`, reason: 'type' };
      if (input.length > rule.maxInputLength) return { error: rule.explain(input), reason: 'too-long' };

      const value = rule.normalize(input);
      let matched;
      try {
        matched = execute(rule.pattern, value);
      } catch {
        return { error: `${rule.label} could not be checked, so it was refused. Try a shorter value.`, reason: 'unchecked' };
      }
      if (matched !== true) return { error: rule.explain(value), reason: 'no-match' };

      const extra = rule.extra?.(value) ?? null;
      return extra ? { error: extra, reason: 'extra' } : { value };
    };
  };

  return Object.freeze({
    MAX_REPEAT,
    TOPIC_MAX,
    PASSWORD_MIN,
    PASSWORD_MAX_BYTES,
    ROLES,
    rules,
    verbose,
    auditPattern,
    definePattern,
    createChecker,
    charLength,
    utf8Bytes,
  });
});
