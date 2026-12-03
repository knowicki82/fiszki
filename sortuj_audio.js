// sortuj_audio.js — sorts word pronunciation mp3s from audio/ into audio/words/<kategoria>/
//
// Usage (in the ~/fiszki folder):
//   node sortuj_audio.js            -> PREVIEW only, moves nothing
//   node sortuj_audio.js --wykonaj  -> actually moves files + writes audio/words/audio_index.js
//
// How it works:
//  1. Loads every words_*.js (the same way the browser does) and collects each word's
//     Norwegian text + category (a category set on a whole batch is inherited by its words).
//  2. Matches every mp3 lying directly in audio/ to a word by a normalized name
//     ("en skihopper" -> en_skihopper, ø->o, æ->ae, å->a, ...).
//  3. Moves matched files to audio/words/<category>/. Files it cannot match stay where they are
//     and are listed in raport_sortowania.txt. Subfolders (app-sounds, idiom-sounds,
//     przyslowia-sounds) are never touched.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = __dirname;
const AUDIO = path.join(ROOT, 'audio');
const TARGET = path.join(AUDIO, 'words');
const DO = process.argv.includes('--wykonaj');

const CAT_KEYS = ['category', 'kategoria', 'cat', 'kat', 'categoryName'];
const NO_KEYS = ['no', 'nor', 'nb', 'norsk', 'norwegian', 'word', 'term', 'front'];

// ---------- name normalization ----------
function norm(s, alt = false) {
  let t = String(s).toLowerCase();
  t = alt
    ? t.replace(/ø/g, 'oe').replace(/æ/g, 'a').replace(/å/g, 'aa')
    : t.replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/å/g, 'a');
  t = t.replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '');
  return t.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}
// Some mp3 generators dropped letters like é/ü ("kafé" -> "kaf", "gründer" -> "gr_nder"),
// so also build names where such letters are removed or replaced with "_".
function oddChars(s, mode) {
  const t = String(s).toLowerCase().replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/å/g, 'a');
  return t.replace(/[^a-z0-9\s\-()]/g, mode === 'drop' ? '' : '_');
}
function variants(word) {
  const out = new Set();
  const raw = [word, String(word).replace(/\([^)]*\)/g, ' ')]; // also without "(...)"
  const bases = raw.flatMap(b => [b, oddChars(b, 'drop'), oddChars(b, 'underscore')]);
  for (const b of bases) {
    for (const alt of [false, true]) {
      const n = norm(b, alt);
      if (!n) continue;
      out.add(n);
      out.add(n.replace(/^(a|aa)_/, ''));          // without infinitive marker "å"
      out.add(n.replace(/^(en|ei|et)_/, ''));      // without article
    }
  }
  return [...out].filter(Boolean);
}
const slug = cat => norm(cat) || 'bez_kategorii';

// ---------- 1. load vocabulary ----------
// word packs live in words_base/ (older setup: directly in the app folder)
const WORDS_DIR = fs.existsSync(path.join(ROOT, 'words_base')) ? path.join(ROOT, 'words_base') : ROOT;
const files = fs.readdirSync(WORDS_DIR)
  .filter(f => WORDS_DIR === ROOT ? /^words_.*\.js$/.test(f) : (/\.js$/.test(f) && !f.startsWith('_')))
  .sort();
if (!files.length) { console.log('Nie znaleziono paczek słówek w ' + WORDS_DIR); process.exit(1); }

const ctx = { console };
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
const words = []; // {no, cat, file}
const seen = new Set();
let currentFile = '';
function pick(obj, keys) {
  for (const k of keys) if (typeof obj[k] === 'string' && obj[k].trim()) return obj[k].trim();
  return null;
}
function walk(node, inheritedCat) {
  if (!node || typeof node !== 'object' || seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) { node.forEach(n => walk(n, inheritedCat)); return; }
  const cat = pick(node, CAT_KEYS) || inheritedCat;
  const no = pick(node, NO_KEYS);
  if (no) words.push({ no, cat, file: currentFile });
  for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v, cat);
}
// load files one by one and walk after each, so every word is attributed to its file
for (const f of files) {
  currentFile = f;
  try { vm.runInContext(fs.readFileSync(path.join(WORDS_DIR, f), 'utf8'), ctx, { filename: f }); }
  catch (e) { console.log(`⚠️  Błąd przy wczytywaniu ${f}: ${e.message}`); }
  for (const k of Object.keys(ctx)) {
    if (['console', 'window', 'self', 'globalThis'].includes(k)) continue;
    const v = ctx[k];
    // WORD_BATCHES is shared: walk its elements so already-seen batches are skipped
    if (Array.isArray(v)) v.forEach(x => walk(x, null)); else walk(v, null);
  }
}
console.log(`Wczytano ${files.length} plików słówek, znaleziono ${words.length} wpisów.\n`);
console.log('Plik słówek                              wpisów   bez kategorii');
for (const f of files) {
  const ws = words.filter(w => w.file === f);
  console.log(`  ${f.padEnd(38)} ${String(ws.length).padStart(6)}   ${String(ws.filter(w => !w.cat).length).padStart(6)}`);
}

// variant -> category (first definition wins)
const index = new Map();
for (const w of words) for (const v of variants(w.no)) if (!index.has(v)) index.set(v, w.cat || 'bez_kategorii');

// ---------- 2. match mp3 files ----------
if (!fs.existsSync(AUDIO)) { console.log('Brak folderu audio/'); process.exit(1); }
const mp3s = fs.readdirSync(AUDIO, { withFileTypes: true })
  .filter(d => d.isFile() && /\.mp3$/i.test(d.name)).map(d => d.name);

const plan = [], unmatched = [];
for (const file of mp3s) {
  const base = file.replace(/\.mp3$/i, '');
  const keys = [norm(base), norm(base).replace(/^(a|aa)_/, ''), norm(base).replace(/^(en|ei|et)_/, '')];
  const k = keys.find(x => index.has(x));
  if (k) plan.push({ file, cat: index.get(k) }); else unmatched.push(file);
}

// ---------- 3. summary ----------
const perCat = {};
plan.forEach(p => { perCat[slug(p.cat)] = (perCat[slug(p.cat)] || 0) + 1; });
console.log(`\nPliki mp3 w audio/: ${mp3s.length} | dopasowane: ${plan.length} | niedopasowane: ${unmatched.length}\n`);
console.log('Folder docelowy (audio/words/...)      plików');
Object.entries(perCat).sort().forEach(([c, n]) => console.log(`  ${c.padEnd(36)} ${n}`));
if (unmatched.length) {
  console.log('\nNiedopasowane (zostaną w audio/), pierwsze 20:');
  unmatched.slice(0, 20).forEach(f => console.log('  ' + f));
}

const report = [
  `Raport ${new Date().toISOString()}  tryb: ${DO ? 'WYKONANIE' : 'PODGLĄD'}`,
  '', '== Przeniesienia ==', ...plan.map(p => `${p.file} -> audio/words/${slug(p.cat)}/`),
  '', '== Niedopasowane ==', ...unmatched
].join('\n');
fs.writeFileSync(path.join(ROOT, 'raport_sortowania.txt'), report);

if (!DO) {
  console.log('\nTo był PODGLĄD — nic nie zostało przeniesione. Pełna lista: raport_sortowania.txt');
  console.log('Żeby przenieść pliki: node sortuj_audio.js --wykonaj');
  process.exit(0);
}

// ---------- 4. move + audio index ----------
const audioIndex = {};
// keep entries from a previous run
const idxFile = path.join(TARGET, 'audio_index.js');
if (fs.existsSync(idxFile)) {
  try { const c = { window: {} }; vm.createContext(c); vm.runInContext(fs.readFileSync(idxFile, 'utf8'), c); Object.assign(audioIndex, c.window.AUDIO_INDEX || {}); } catch (e) {}
}
let moved = 0, skipped = 0;
for (const p of plan) {
  const dir = path.join(TARGET, slug(p.cat));
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, p.file);
  if (fs.existsSync(dest)) { skipped++; console.log(`  pomijam (już istnieje): ${dest}`); continue; }
  fs.renameSync(path.join(AUDIO, p.file), dest);
  audioIndex[p.file] = `audio/words/${slug(p.cat)}/${p.file}`;
  moved++;
}
fs.mkdirSync(TARGET, { recursive: true });
fs.writeFileSync(idxFile,
  '// Generated by sortuj_audio.js — mp3 file name -> path. Do not edit by hand.\n' +
  'window.AUDIO_INDEX = ' + JSON.stringify(audioIndex, null, 1) + ';\n');
console.log(`\nGotowe: przeniesiono ${moved}, pominięto ${skipped}. Zapisano audio/words/audio_index.js`);
