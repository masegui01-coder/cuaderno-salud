// A speech model that cannot make out what it hears sometimes writes the same few words over and over
// («por favor por favor por favor…»). This tells such a text apart from someone who repeats a word to stress it, or
// reads a list of doses: it takes many repetitions in a row, more than anyone says.

const plain = (w) => w.toLowerCase().normalize('NFD').replace(/[^a-z0-9ñ]/g, '');
const ENOUGH = (size) => (size === 1 ? 9 : size <= 3 ? 7 : size <= 6 ? 6 : 4);

/** Where a text goes round in circles: { from, to } in characters, or null. */
export function loopOf(text) {
  const t = String(text || ''), words = [];
  for (const m of t.matchAll(/\S+/g)) { const w = plain(m[0]); if (w) words.push({ w, from: m.index, to: m.index + m[0].length }); }
  // (numbers one after another are readings someone took down, not a loop)
  for (let at = 0; at < words.length; at++) for (let size = 1; size <= 14 && at + size * ENOUGH(size) <= words.length; size++) {
    let n = size;
    while (at + n < words.length && words[at + n].w === words[at + n - size].w) n++;
    if (n >= size * ENOUGH(size) && !words.slice(at, at + size).every((x) => /^\d+$/.test(x.w))) return { from: words[at].from, to: words[at + n - 1].to };
  }
  // The same inside one word without spaces: «lalalalalala…».
  for (const x of words) if (x.w.length > 40 && /^(.{1,10}?)\1{11,}/.test(x.w)) return { from: x.from, to: x.to };
  return null;
}

/** What stands in a text for a stretch that could not be made out. */
export const GAP = '[no se entiende]';

/** The same, only yes or no, remembered for the texts already looked at (they are asked about at every repaint). */
const seen = new Map();
export function looped(text) {
  if (!text || text.length < 24) return false;
  if (!seen.has(text)) { if (seen.size > 500) seen.clear(); seen.set(text, !!loopOf(text)); }
  return seen.get(text);
}

/** The text with the words that go round in circles replaced by a mark; everything before and after stays. */
export function calm(text) {
  let t = text;
  for (let i = 0; i < 6 && looped(t); i++) { const x = loopOf(t); t = t.slice(0, x.from) + GAP + t.slice(x.to); }
  return t;
}
