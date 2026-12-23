// A speech model that cannot make out what it hears sometimes writes the same few words over and over
// («por favor por favor por favor…»). This tells such a text apart from someone who repeats a word to stress it.

const plain = (w) => w.toLowerCase().normalize('NFD').replace(/[^a-z0-9ñ]/g, '');

/** Where a text starts to go round in circles: { at, size, times } in words, or null. */
export function loopOf(text) {
  const words = String(text || '').split(/\s+/).map(plain).filter(Boolean);
  // How many times in a row the same group of words has to come: a single word six times, a long phrase three.
  const enough = (size) => (size === 1 ? 6 : size === 2 ? 5 : size === 3 ? 4 : 3);
  for (let at = 0; at < words.length; at++) for (let size = 1; size <= 14 && at + size * enough(size) <= words.length; size++) {
    let n = size;
    while (at + n < words.length && words[at + n] === words[at + n - size]) n++;
    const times = Math.floor(n / size);
    if (times >= enough(size)) return { at, size, times };
  }
  // The same without spaces («jajajaja…», «aaaaaa»), or a long text made of very few different words.
  if (/(.{1,12}?)\1{9,}/.test(String(text || '').toLowerCase().replace(/\s+/g, ''))) return { at: 0, size: 1, times: 10 };
  if (words.length >= 40 && new Set(words).size / words.length < 0.18) return { at: 0, size: words.length, times: 1 };
  return null;
}

/** What stands in a text for a stretch that could not be made out. */
export const GAP = '[no se entiende]';
/** The text up to where it goes round in circles, and a mark there. */
export function calm(text) {
  const loop = looped(text) && loopOf(text);
  if (!loop) return text;
  let n = 0;
  const before = text.split(/(\s+)/).filter((w) => !plain(w) || n++ < loop.at).join('').trim();
  return [before, GAP].filter(Boolean).join(' ');
}

/** The same, only yes or no, remembered for the texts already looked at (they are asked about at every repaint). */
const seen = new Map();
export function looped(text) {
  if (!text || text.length < 24) return false;
  if (!seen.has(text)) seen.set(text, !!loopOf(text));
  return seen.get(text);
}
