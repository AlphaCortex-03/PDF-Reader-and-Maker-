import assert from 'node:assert/strict';
import test from 'node:test';
import { selectWords } from '../src/services/pdf/words';

// Two lines of three words each.
const words = [0.1, 0.14].flatMap((y) => [0.1, 0.3, 0.5].map((x) => ({ x, y, width: 0.18, height: 0.02 })));

test('a drag inside one word marks that word', () => {
  assert.deepEqual(selectWords(words, { x: 0.32, y: 0.11 }, { x: 0.36, y: 0.11 }), [words[1]]);
});
test('a drag over two lines gives one box per line, whichever way it goes', () => {
  const down = selectWords(words, { x: 0.35, y: 0.11 }, { x: 0.35, y: 0.15 })!;
  assert.equal(down.length, 2);
  assert.ok(Math.abs(down[0].x - 0.3) < 1e-9 && Math.abs(down[0].width - 0.38) < 1e-9);
  assert.ok(Math.abs(down[1].x - 0.1) < 1e-9 && Math.abs(down[1].width - 0.38) < 1e-9);
  assert.deepEqual(selectWords(words, { x: 0.35, y: 0.15 }, { x: 0.35, y: 0.11 }), down);
});
test('far from any text there is nothing to follow', () => {
  assert.equal(selectWords(words, { x: 0.5, y: 0.8 }, { x: 0.7, y: 0.85 }), null);
  assert.equal(selectWords([], { x: 0.5, y: 0.5 }, { x: 0.7, y: 0.5 }), null);
});
