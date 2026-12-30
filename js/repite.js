// A speech model that cannot make out what it hears sometimes writes the same few words over and over
// («por favor por favor por favor…»). This tells such a text apart from someone who repeats a word to stress it, or
// reads a list of doses: it takes many repetitions in a row, more than anyone says.

const plain = (w) => w.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');
const ENOUGH = (size) => (size === 1 ? 12 : size <= 3 ? 7 : size <= 6 ? 6 : 4);

/** Where a text goes round in circles: { from, to } in characters, or null. */
export function loopOf(text) {
  const t = String(text || ''), words = [];
  for (const m of t.matchAll(/\S+/g)) { const w = plain(m[0]); if (w) words.push({ w, from: m.index, to: m.index + m[0].length }); }
  // (the same with a number in it may be readings someone took down: it takes many more)
  for (let at = 0; at < words.length; at++) for (let size = 1; size <= 30 && at + size * ENOUGH(size) <= words.length; size++) {
    let n = size;
    while (at + n < words.length && words[at + n].w === words[at + n - size].w) n++;
    if (n >= size * ENOUGH(size) && (n >= size * 20 || !words.slice(at, at + size).some((x) => /^\d+$/.test(x.w)))) return { from: words[at].from, to: words[at + n - 1].to };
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
  // (in a text already saved, only when it fills lines and lines: a short one may be how someone said it, and it was checked)
  if (!seen.has(text)) { if (seen.size > 500) seen.clear(); const x = loopOf(text); seen.set(text, !!x && x.to - x.from >= 150); }
  return seen.get(text);
}

/** The text with the words that go round in circles replaced by a mark; everything before and after stays. */
export const calm = (text) => (looped(text) ? unlooped(text) : text);
export function unlooped(text) {
  let t = text;
  for (let i = 0; i < 6; i++) { const x = loopOf(t); if (!x) break; t = t.slice(0, x.from) + GAP + t.slice(x.to); }
  return t;
}
