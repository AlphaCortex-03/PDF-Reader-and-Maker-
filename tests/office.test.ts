import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCell } from '../src/services/pdf/cellFormat';
import { pickPages } from '../src/utils/format';

test('Excel numbers look the way their cell format asks', () => {
  const cases: Array<[number, number, string | undefined, string]> = [
    [1234.5, 0, undefined, '1234.5'], [0.1 + 0.2, 0, undefined, '0.3'], [-7, 0, undefined, '-7'],
    [1234567.891, 4, undefined, '1,234,567.89'], [0.256, 9, undefined, '26%'], [0.256, 10, undefined, '25.60%'],
    [1.005, 2, undefined, '1.01'], [5, 164, '000', '005'], [2.5, 164, '0.##', '2.5'],
    [-1500, 164, '#,##0;(#,##0)', '(1,500)'], [1500, 164, '"Rs. "#,##0.00', 'Rs. 1,500.00'],
    [99.5, 164, '[$₹-4009]\\ #,##0.00', '₹ 99.50'],
    [12345678, 164, '[>=10000000]##\\,##\\,##\\,##0;[>=100000]##\\,##\\,##0;##,##0', '1,23,45,678'],
    [0, 164, '0.00;-0.00;"-"', '-'], [-0.001, 2, undefined, '0.00'], [12000, 164, '0,"K"', '12K'], [12345, 11, undefined, '1.23E+04'],
  ];
  for (const [v, id, code, want] of cases) assert.equal(formatCell(v, id, code), want, `${v} as ${code ?? id}`);
});

test('Excel dates and times', () => {
  assert.equal(formatCell(46384, 14), '28/12/2026');
  assert.equal(formatCell(46384, 164, 'yyyy-mm-dd'), '2026-12-28');
  assert.equal(formatCell(46384.75, 164, 'd mmm yyyy h:mm AM/PM'), '28 Dec 2026 6:00 PM');
  assert.equal(formatCell(0.5, 20), '12:00');
  assert.equal(formatCell(1.5, 46), '36:00:00');
  assert.equal(formatCell(0.0104282407, 45), '15:01');
  assert.equal(formatCell(1, 14), '01/01/1900');
  assert.equal(formatCell(46384 - 1462, 14, undefined, true), '28/12/2026');
});

test('typed page numbers', () => {
  assert.deepEqual(pickPages('', 3), [0, 1, 2]);
  assert.deepEqual(pickPages('3, 1-2,2', 5), [0, 1, 2]);
  assert.deepEqual(pickPages('4-', 6), [3, 4, 5]);
  for (const bad of ['9', '0', '3-1', 'abc', '2-9', ',']) assert.throws(() => pickPages(bad, 4));
});
