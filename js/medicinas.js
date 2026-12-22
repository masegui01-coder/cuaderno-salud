// A machine that writes down speech often breaks the name of a medicine into words that mean nothing («en el april»
// for enalapril). This looks for words that SOUND like one of a short list of very common medicines and offers the
// name to the person, who decides: nothing here ever changes a text by itself.

// The medicines most often taken at home in Spain, by the name people say.
export const MEDICINES = ['enalapril', 'omeprazol', 'paracetamol', 'ibuprofeno', 'metformina', 'atorvastatina', 'simvastatina', 'amoxicilina',
  'losartán', 'amlodipino', 'levotiroxina', 'lorazepam', 'diazepam', 'metamizol', 'tramadol', 'salbutamol', 'bisoprolol', 'furosemida',
  'pantoprazol', 'sertralina', 'dexketoprofeno', 'prednisona', 'alprazolam', 'escitalopram', 'ramipril', 'valsartán', 'hidroclorotiazida',
  'naproxeno', 'diclofenaco', 'azitromicina', 'clopidogrel', 'apixabán', 'trankimazin'];

/** How a word sounds in Spanish, roughly: no accents, no silent h, b for v, s for z and soft c, k for hard c and qu. */
export function sound(text) {
  return String(text || '').toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/ph/g, 'f').replace(/th/g, 't').replace(/qu/g, 'k').replace(/c(?=[ei])/g, 's').replace(/c/g, 'k').replace(/g(?=[ei])/g, 'j')
    .replace(/[hH]/g, '').replace(/v/g, 'b').replace(/z/g, 's').replace(/x/g, 's').replace(/w/g, 'u').replace(/ll/g, 'y').replace(/y(?![aeiou])/g, 'i')
    .replace(/[^a-zñ]/g, '').replace(/(.)\1+/g, '$1');
}

/** How many letters have to change to turn one word into the other (stops counting past `max`). */
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) { next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); low = Math.min(low, next[j]); }
    if (low > max) return max + 1;
    row = next;
  }
  return row[b.length];
}

const NAMES = MEDICINES.map((name) => ({ name, key: sound(name) }));
// A long name may be off by a letter or two and still be itself; a short one has to sound exactly like it.
const slack = (key) => (key.length < 8 ? 0 : key.length < 10 ? 1 : 2);
const plain = (t) => t.toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// What the speech machine has really written for a name and no rule of sound can reach: [what it wrote, the name,
// what else the sentence must hold]. «me brazo» is also how it writes «mi brazo», so that one needs a sentence about
// taking medicines around it.
const TAKING = /\b(?:tomo|toma|tomas|tomar|tomando|tome|recet\w+|miligramos|mg|gramos?|pastillas?|capsulas?|comprimidos?|desayun\w+|en ayunas|protector|estomago)\b/;
const HEARD = [
  [/\ben el app?e+al\b/gi, 'enalapril'],
  [/\bo me pre[zs][oó]l?(?![\p{L}])/giu, 'omeprazol'],
  [/\bo me brazo\b/gi, 'omeprazol', TAKING],
];
function known(text) {
  const out = [];
  for (const [re, name, need] of HEARD) {
    for (const m of text.matchAll(re)) {
      const from = Math.max(text.lastIndexOf('.', m.index), text.lastIndexOf('\n', m.index)) + 1;
      const to = text.slice(m.index).search(/[.\n]/);
      if (need && !need.test(plain(text.slice(from, to < 0 ? text.length : m.index + to)))) continue;
      out.push({ heard: m[0], name, at: m.index, end: m.index + m[0].length });
    }
  }
  return out;
}

/**
 * The places where `text` seems to name a medicine without writing it: [{ heard, name }], `heard` being the exact
 * words in the text. A name that is already written right is never touched, nor the words around it.
 */
export function misheard(text) {
  const words = [...String(text || '').matchAll(/[\p{L}]+/gu)].map((m) => ({ w: m[0], at: m.index, end: m.index + m[0].length }));
  const found = [];
  for (let i = 0; i < words.length; i++) {
    for (let n = 1; n <= 4 && i + n <= words.length; n++) {
      const key = sound(words.slice(i, i + n).map((x) => x.w).join(''));
      if (key.length < 5) continue;
      for (const m of NAMES) {
        const d = distance(key, m.key, slack(m.key));
        if (d <= slack(m.key)) found.push({ i, n, d, name: m.name, heard: text.slice(words[i].at, words[i + n - 1].end) });
      }
    }
  }
  // The closest reading of each stretch of words wins; among equals, the one that takes fewer words.
  found.sort((a, b) => a.d - b.d || a.n - b.n);
  const taken = new Set(), out = known(String(text || ''));
  const sure = out.map((k) => [k.at, k.end]);
  for (const f of found) {
    const span = Array.from({ length: f.n }, (_, k) => f.i + k);
    if (span.some((k) => taken.has(k))) continue;
    if (sure.some(([a, b]) => words[f.i].at < b && words[f.i + f.n - 1].end > a)) continue;   // already read for sure
    for (const k of span) taken.add(k);
    if (plain(f.heard) !== plain(f.name)) out.push({ heard: f.heard, name: f.name, at: words[f.i].at });
  }
  return out.sort((a, b) => a.at - b.at).slice(0, 4).map(({ heard, name }) => ({ heard, name }));
}
