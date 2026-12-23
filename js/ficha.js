// The ficha is one document that several people (and the Claude notebook) may change from copies of different ages.
// Nothing here writes: these are the rules that decide what a save contains, so that it only carries what its
// writer really changed and never puts an old copy over someone else's newer words.

import { FICHA_FIELDS } from './model.js';

const val = (d, id) => { const v = d?.[id]; return v == null ? '' : String(v).trim(); };
/** True when a field holds the same in both (nothing and '' are the same). */
export const sameField = (a, b, id) => val(a, id) === val(b, id);
/** The fields in which `data` differs from `base`. Emptying one counts. */
export const changedFields = (base, data) => FICHA_FIELDS.filter((f) => !sameField(base, data, f.id)).map((f) => f.id);
const put = (d, id, from) => { if (val(from, id) === '') delete d[id]; else d[id] = from[id]; };

/**
 * Brings a form up to date with the latest saved version.
 *   base    what the form showed before the person touched it, field by field
 *   mine    what the form holds now
 *   theirs  the latest saved version
 *   hold    a field the cursor is in: it is never changed under it
 * Resolves, field by field: untouched → theirs; touched by one side only → that side; touched by both, differently →
 * a conflict, unless theirs is mine joined with another text (mine stays in the form; nobody's words are chosen in silence).
 * Returns { data, base, conflicts: [{ field, mine, theirs }] }. `base` is the new starting point: theirs wherever
 * the field is settled, the old one where a conflict (or the cursor) still waits.
 */
export function merge3(base, mine, theirs, hold = '') {
  const data = {}, next = {}, conflicts = [];
  for (const { id, type } of FICHA_FIELDS) {
    const touched = !sameField(mine, base, id), moved = !sameField(theirs, base, id);
    // Theirs is my text joined with another (someone chose «Juntar los dos»): there is nothing left to decide.
    if (touched && moved && type === 'text' && val(mine, id) && (val(theirs, id).startsWith(val(mine, id) + '\n') || val(theirs, id).endsWith('\n' + val(mine, id)))) { put(data, id, theirs); put(next, id, theirs); continue; }
    if (!touched && moved && id === hold) { put(data, id, mine); put(next, id, base); continue; }
    if (!touched) { put(data, id, theirs); put(next, id, theirs); continue; }
    if (!moved || sameField(theirs, mine, id)) { put(data, id, mine); put(next, id, theirs); continue; }
    put(data, id, mine); put(next, id, base);
    conflicts.push({ field: id, mine: val(mine, id), theirs: val(theirs, id) });
  }
  return { data, base: next, conflicts };
}

/** Two texts told for the same field, one after the other: neither is lost. */
/** Two texts as one, each on its line. A text that is already inside the other is not written twice. */
export function joinTexts(first, second) {
  const [a, b] = [first, second].map((t) => String(t ?? '').trim());
  if (!a || !b) return a || b;
  const has = (whole, part) => whole === part || whole.split('\n').map((l) => l.trim()).includes(part) || whole.includes('\n' + part + '\n') || whole.startsWith(part + '\n') || whole.endsWith('\n' + part);
  if (has(a, b)) return a;
  if (has(b, a)) return b;
  return a + '\n' + b;
}

/**
 * A text the form took from a version saved at the same moment, when someone else has settled that version since:
 * the field goes back to showing the latest, unless the person has written in it meanwhile.
 */
export function unfold(draft, goneIds, versions, cur) {
  const base = { ...draft.base }, data = { ...draft.data };
  for (const [field, id] of Object.entries(draft.from || {})) {
    if (!goneIds.includes(id)) continue;
    const v = versions.find((x) => x.id === id);
    if (v && sameField(data, v.data, field)) { put(data, field, cur); put(base, field, cur); }
  }
  return { ...draft, base, data };
}

/**
 * Versions whose changes are not in the current one: saved at the same moment from the same older copy.
 * `versions` is newest first; each says which versions it was written over (`over`: ids). A version from before
 * that was recorded (`over` null) was written from a whole form, and covers everything older than itself.
 * Returns [{ version, base }], where `base` is the data that version started from.
 */
export function strays(versions) {
  const top = versions[0];
  if (!top || !top.over) return [];
  const byId = new Map(versions.map((v) => [v.id, v]));
  const seen = new Set();
  let floor = '';   // everything saved before this moment is covered
  const walk = (v) => {
    if (!v || seen.has(v.id)) return;
    seen.add(v.id);
    if (!v.over) { if ((v.savedAt || '') > floor) floor = v.savedAt || ''; return; }
    for (const id of v.over) walk(byId.get(id));
  };
  walk(top);
  const out = [];
  for (let i = 1; i < versions.length; i++) {
    const v = versions[i];
    if (seen.has(v.id) || (v.savedAt || '') < floor || (!v.over && (v.savedAt || '') <= floor)) continue;
    const base = (v.over ? byId.get(v.over[0])?.data : versions[i + 1]?.data) || {};
    // Only a version that would still change something counts: one whose changes are all there already is settled.
    const m = merge3(base, v.data, top.data);
    if (m.conflicts.length || changedFields(top.data, m.data).length) out.push({ version: v, base });
  }
  return out;
}

/**
 * Folds stray versions into a form: what each of them changed is put where the form has nothing of its own.
 * Where the form (or another stray) changed the same field, texts are joined, so both stay in sight; a choice or a
 * number keeps the form's. Returns the form's new { base, data }.
 */
export function foldStrays(form, list) {
  const base = { ...form.base }, data = { ...form.data };
  // Each stray is folded ONCE: `folded` remembers which are already in the form (until a saved version says so with
  // its `over`), and `from` remembers whose text a field now shows, so the person is told who wrote what.
  const folded = [...(form.folded || [])], from$ = { ...(form.from || {}) };
  for (const { version, base: from } of list) {
    if (folded.includes(version.id)) continue;
    folded.push(version.id);
    for (const id of changedFields(from, version.data)) {
      if (sameField(data, version.data, id)) continue;
      const f = FICHA_FIELDS.find((x) => x.id === id);
      if (sameField(data, base, id)) { put(data, id, version.data); put(base, id, from); from$[id] = version.id; }
      else if (f.type === 'text') data[id] = joinTexts(data[id], version.data[id]);
    }
  }
  return { base, data, folded, from: from$ };
}

/**
 * The ficha as it should be READ (by Claude, in the doctor's report) when some version saved in the same instant as
 * the latest has not been folded into it yet: nothing anyone saved is left out. A field only the stray changed takes
 * its value; a text both changed holds both. Returns the data, or null when there is no ficha.
 */
export function readWhole(versions) {
  const top = versions[0];
  if (!top) return null;
  const data = { ...top.data };
  for (const { version, base } of strays(versions)) {
    for (const id of changedFields(base, version.data)) {
      if (sameField(data, version.data, id)) continue;
      const f = FICHA_FIELDS.find((x) => x.id === id);
      if (sameField(top.data, base, id)) put(data, id, version.data);
      else if (f.type === 'text' && !String(data[id] || '').includes(String(version.data[id] || '').trim())) data[id] = joinTexts(data[id], version.data[id]);
    }
  }
  return data;
}
