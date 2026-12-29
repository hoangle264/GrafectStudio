// Every letter of Vietnamese must be in a JetBrains Mono file the app ships, else WebView2 takes that one letter from
// another font and it comes out in another size ("ĐANG ĐI" with a small Đ). Reads the files, not their names.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const css = path.resolve(__dirname, '..', '..', 'src', 'web', 'css');

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

/** Code points of a .woff2 file: its cmap table, which WOFF2 stores unchanged inside one Brotli stream. */
function charsOf(file) {
  const b = fs.readFileSync(file), tables = b.readUInt16BE(12);
  if (b.toString('latin1', 0, 4) !== 'wOF2') throw new Error(file + ' is not WOFF2');
  let at = 48, offset = 0, cmap = null;
  const base128 = () => { let value = 0, byte; do { byte = b[at++]; value = value * 128 + (byte & 127); } while (byte & 128); return value; };
  for (let i = 0; i < tables; i++) {
    const flags = b[at++], known = flags & 63;                      // 0 = cmap, 10 = glyf, 11 = loca, 63 = the tag is written out
    if (known === 63) at += 4;
    let length = base128();
    if ((known === 10 || known === 11) ? flags >> 6 !== 3 : flags >> 6 !== 0) length = base128();
    if (known === 0) cmap = [offset, offset + length];
    offset += length;
  }
  const c = zlib.brotliDecompressSync(b.subarray(at, at + b.readUInt32BE(20))).subarray(...cmap), chars = new Set();
  for (let i = 0; i < c.readUInt16BE(2); i++) {
    const t = c.readUInt32BE(8 + i * 8), format = c.readUInt16BE(t);
    if (format === 4) {
      const n = c.readUInt16BE(t + 6);
      for (let s = 0; s < n; s += 2) for (let x = c.readUInt16BE(t + 16 + n + s); x <= c.readUInt16BE(t + 14 + s) && x < 65535; x++) chars.add(x);
    } else if (format === 12) {
      for (let g = 0, p = t + 16; g < c.readUInt32BE(t + 12); g++, p += 12) for (let x = c.readUInt32BE(p); x <= c.readUInt32BE(p + 4); x++) chars.add(x);
    }
  }
  return chars;
}

const faces = (fs.readFileSync(path.join(css, 'grafcet-studio.css'), 'utf8').match(/@font-face\{[^}]*\}/g) || []).map(text => {
  const get = pattern => (text.match(pattern) || [])[1] || '';
  const ranges = get(/unicode-range:([^;}]+)/).split(',').filter(Boolean).map(r => r.trim().slice(2).split('-').map(x => parseInt(x, 16)));
  const file = path.join(css, get(/url\('([^']+)'\)/));
  return { family: get(/font-family:'([^']+)'/), weight: get(/font-weight:(\d+)/), file: path.basename(file), chars: charsOf(file),
    inRange: x => !ranges.length || ranges.some(([from, to = from]) => x >= from && x <= to) };
}).filter(f => f.family === 'JetBrains Mono');

const lower = Array.from('aăâeêioôơuưy').flatMap(v => ['', '\u0300', '\u0301', '\u0309', '\u0303', '\u0323'].map(tone => (v + tone).normalize('NFC'))).concat('đ');
const letters = lower.concat(lower.map(x => x.toUpperCase()));
const missing = (weight, chars) => chars.filter(ch => !faces.some(f => f.weight === weight && f.inRange(ch.codePointAt(0)) && f.chars.has(ch.codePointAt(0)))).join('') || 'none';

run('Vietnamese has 146 letters with a tone mark or without, all single characters', () => letters.length + ' ' + letters.every(x => x.length === 1), 'OK 146 true');
['400', '500', '700'].forEach(weight => run('letters missing at weight ' + weight, () => missing(weight, letters), 'OK none'));
// A character of a file outside its range is not lost as long as another file of that weight serves it.
const all = Array.from(new Set(faces.flatMap(f => Array.from(f.chars)))).filter(x => x > 32).map(x => String.fromCodePoint(x));
run('the ranges leave out no character the files have', () => ['400', '500', '700'].map(weight => missing(weight, all)).join(' '), 'OK none none none');
