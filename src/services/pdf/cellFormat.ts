/** Shows an Excel number the way its cell format asks for: dates, times, percentages, decimals, currency. */

const BUILT_IN: Record<number, string> = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00',
  14: 'dd/mm/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'dd/mm/yyyy h:mm',
  37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss', 48: '0.0E+0',
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const two = (n: number) => String(n).padStart(2, '0');

function general(v: number): string {
  if (!Number.isFinite(v)) return '';
  if (v !== 0 && (Math.abs(v) >= 1e15 || Math.abs(v) < 1e-9)) return v.toExponential(5).replace(/\.?0+e/, 'E');
  return String(Number(v.toPrecision(11)));
}

function dateText(v: number, code: string, date1904: boolean): string {
  // Excel counts a 29 February 1900 that never existed, so earlier days are one off.
  const days = date1904 ? v + 1462 : v < 60 ? v + 1 : v;
  const seconds = Math.round(days * 86400);
  const d = new Date((seconds - 25569 * 86400) * 1000);
  const pm = /am\/pm|a\/p/i.test(code);
  const h = d.getUTCHours();
  const parts = code.match(/\[h+\]|am\/pm|a\/p|y+|m+|d+|h+|s+|"[^"]*"|\\.|[^]/gi) ?? [];
  // "m" means minutes when it follows hours or comes before seconds, and months otherwise.
  const near = (i: number, step: 1 | -1) => {
    for (let j = i + step; j >= 0 && j < parts.length; j += step) if (/^(\[?h+\]?|y+|m+|d+|s+)$/i.test(parts[j])) return parts[j].toLowerCase();
    return '';
  };
  return parts.map((p, i) => {
    const t = p.toLowerCase();
    if (t[0] === '"') return p.slice(1, -1);
    if (t[0] === '\\') return p.slice(1);
    if (/^\[h+\]$/.test(t)) return String(Math.floor(Math.round(v * 86400) / 3600));
    if (t === 'am/pm' || t === 'a/p') return h < 12 ? 'AM' : 'PM';
    if (/^y+$/.test(t)) return t.length > 2 ? String(d.getUTCFullYear()) : two(d.getUTCFullYear() % 100);
    if (/^d+$/.test(t)) {
      const name = DAYS[d.getUTCDay()];
      return t.length > 3 ? name : t.length === 3 ? name.slice(0, 3) : t.length === 2 ? two(d.getUTCDate()) : String(d.getUTCDate());
    }
    if (/^h+$/.test(t)) { const n = pm ? h % 12 || 12 : h; return t.length > 1 ? two(n) : String(n); }
    if (/^s+$/.test(t)) return t.length > 1 ? two(d.getUTCSeconds()) : String(d.getUTCSeconds());
    if (/^m+$/.test(t)) {
      if (/h/.test(near(i, -1)) || near(i, 1)[0] === 's') return t.length > 1 ? two(d.getUTCMinutes()) : String(d.getUTCMinutes());
      const name = MONTHS[d.getUTCMonth()];
      return t.length > 3 ? name : t.length === 3 ? name.slice(0, 3) : t.length === 2 ? two(d.getUTCMonth() + 1) : String(d.getUTCMonth() + 1);
    }
    return p;
  }).join('').trim();
}

/** "1234567" as "1,234,567", or "12,34,567" where the format groups the Indian way. */
function group(digits: string, indian: boolean): string {
  if (!indian || digits.length <= 3) return digits.replace(/\B(?=(\d{3})+$)/g, ',');
  return `${digits.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',')},${digits.slice(-3)}`;
}

export function formatCell(v: number, id: number, custom?: string, date1904 = false): string {
  const full = custom || BUILT_IN[id] || '';
  if (!full || /^general$/i.test(full)) return general(v);
  // Sections are split by ";": positive, negative, zero. Indian grouping uses them with conditions such as [>=10000000].
  const sections = full.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  const conditional = /\[[<>=]/.test(full);
  const own = !conditional && v < 0 && sections.length > 1;
  const pick = conditional ? sections[0] : own ? sections[1] : v === 0 && sections[2] ? sections[2] : sections[0];
  // Drop colours and conditions, keep the symbol out of [$₹-4009], drop padding marks.
  const code = pick.replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"').replace(/\[(?!h+\])[^\]]*\]/gi, '').replace(/[_*]./g, '')
    // Indian workbooks write the separators as plain characters: ##\\,##\\,##0
    .replace(/([0#?])\\,(?=[0#?])/g, '$1,');
  const bare = code.replace(/"[^"]*"|\\./g, '');
  if (/[ymdhs]/i.test(bare)) return v < 0 ? general(v) : dateText(v, code, date1904);
  if (!/[0#?]/.test(bare)) return bare.includes('@') ? general(v) : code.replace(/"([^"]*)"|\\(.)/g, '$1$2').trim();
  if (bare.includes('/')) return general(v); // fractions such as # ?/?

  const mask = /[0#?][0#?,]*(\.[0#?]*)?(E[+-]?0+)?/i.exec(bare)![0];
  const [whole, decimals = ''] = mask.replace(/E.*/i, '').split('.');
  const n = Math.abs(v) * (bare.includes('%') ? 100 : 1) / 1000 ** (/,+$/.exec(whole)?.[0].length ?? 0);
  let number: string;
  if (/E[+-]?0/i.test(mask)) number = n.toExponential(decimals.length).replace(/e([+-])(\d)$/, 'E$10$2').replace('e', 'E');
  else {
    const must = (decimals.match(/0/g) ?? []).length;
    // toFixed rounds 1.005 down because of how the number is stored, so round the shifted number instead.
    const places = Math.min(20, decimals.length), shift = 10 ** places;
    let [int, frac = ''] = (Math.round(Number((n * shift).toPrecision(14))) / shift).toFixed(places).split('.');
    while (frac.length > must && frac.endsWith('0')) frac = frac.slice(0, -1);
    int = int.padStart((whole.match(/0/g) ?? []).length, '0');
    number = (/[0#?],[0#?]/.test(whole) ? group(int, /##,##,/.test(whole)) : int) + (frac ? `.${frac}` : '');
  }
  const minus = v < 0 && !own && /[1-9]/.test(number) ? '-' : '';
  let done = false;
  const text = code.replace(/"([^"]*)"|\\(.)|[0#?][0#?,]*(?:\.[0#?]*)?(?:E[+-]?0+)?/gi, (_, quoted, escaped) => {
    if (quoted !== undefined) return quoted;
    if (escaped !== undefined) return escaped;
    if (done) return '';
    done = true;
    return number;
  });
  return `${minus}${text}`.trim();
}
