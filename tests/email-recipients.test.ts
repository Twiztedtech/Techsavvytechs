import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeCcRecipients, parseEmailList } from '../api/_lib/email-recipients.js';

test('parses comma, semicolon and space separated lists', () => {
  assert.deepEqual(parseEmailList('Evelyn@PlanB.net, joe@planb.net; joe@planb.net  x@y.co'), { valid: ['evelyn@planb.net', 'joe@planb.net', 'x@y.co'], invalid: [] });
  assert.deepEqual(parseEmailList('joe@, ok@a.co'), { valid: ['ok@a.co'], invalid: ['joe@'] });
  assert.deepEqual(parseEmailList(''), { valid: [], invalid: [] });
  assert.deepEqual(parseEmailList(['a@b.co', 'A@B.co']), { valid: ['a@b.co'], invalid: [] });
});

test('merges saved and extra Cc without the main recipient or duplicates', () => {
  assert.deepEqual(mergeCcRecipients(['ap@co.com'], ['joe@co.com', 'ap@co.com', 'main@co.com'], 'Main@co.com'), ['ap@co.com', 'joe@co.com']);
  assert.deepEqual(mergeCcRecipients([], undefined, 'a@b.co'), []);
});

test('rejects bad or too many extra recipients', () => {
  assert.throws(() => mergeCcRecipients([], ['nope'], 'a@b.co'), /Not a valid email address: nope/);
  assert.throws(() => mergeCcRecipients([], ['1@a.co', '2@a.co', '3@a.co', '4@a.co', '5@a.co', '6@a.co'], 'a@b.co'), /at most 5/);
});
