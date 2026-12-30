// Data layer. Nothing here ever deletes: entries, aclaraciones, ficha versions, valoraciones
// and suggested tests are only added, and a test's status keeps its own dated history.

import { looped, calm, GAP } from './repite.js';
import { num, isDay, isWhen, isStamp } from './dom.js';
import { readWhole, joinTexts } from './ficha.js';
import { INTENSITY, DOC_TYPES, KINDS, TRIGGERS, URGENCY, FICHA_FIELDS, MEASURE_INPUTS, AXIS, EVIDENCE } from './model.js';
import { moment, PRECS } from './when.js';
import { pniAnswers } from './pni.js';

import { newId, makeDb, makeAssets, memberCode } from './backend.js';
import { OWNER_NAME } from './config.js';

const COLLECTIONS = ['profiles', 'fichas', 'entries', 'addenda', 'analyses', 'tests', 'requests'];

export const S = {
  mode: window.claude?.use ? 'owner' : 'web',   // owner: the Claude notebook, which values; web: the family's page
  source: null,              // the Supabase project, through the connector (owner) or supabase-js (web)
  problem: '',               // why there is no source: nomcp | noschema | unreachable | nodb
  db: null, sample: null, assets: null,
  capsReady: false,          // every claude.use() has answered
  canWrite: true,            // false once the platform says this viewer cannot save
  promptLimit: null,         // sample.limits().maxPromptBytes
  imageLimits: null,         // sample.limits().images, when this view can send images
  status: 'loading',         // loading | ready | nodb
  slow: false,               // 10 s passed without a confirmed read
  confirmed: false,          // every collection has been read from the store, not from a cache
  dead: false,               // a listener ended with an error
  names: new Map(),
  me: '',                    // the account this page speaks for: whoever signed in, or the one that runs the notebook
  people: null,              // pid → who sees it [{ id, name, role }]; null when the notebook has no accounts
  away: new Map(),           // pid → those it is shared with who have no access now
  owners: new Map(),         // pid → { id, active }: whose each notebook is
  noPeople: false,           // who sees what could not be read yet
  onPeople: null,            // told what has changed in who sees what
  others: [],                // Claude notebook only: people whose notebook is not shared with `me`. Valued, never shown
  profiles: [], fichas: [], entries: [], addenda: [], analyses: [], tests: [], requests: [],
};

/** True on the family's page: Claude reads and values later, from the Claude notebook. */
export const later = () => S.mode === 'web';
export const laterText = () => (OWNER_NAME ? `cuando ${OWNER_NAME} abra su cuaderno de Claude` : 'la próxima vez que se abra el cuaderno de Claude');

const got = new Set();
const fresh = new Set();
const cache = new Map();     // path → { sig, doc }: an unchanged document keeps the same object
let unsubs = [];
let notify = () => {};
let slowTimer;

const nowISO = () => new Date().toISOString();

// ---------- Shape of stored documents ----------
// Anything can be in the store (an older version, another device, a hand edit): every document is
// brought to the shape the views expect before they see it, so one odd document cannot stop the page.
const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
// Direction overrides (U+202E…) would show a name or a note backwards: they never belong in this notebook's text.
const BIDI = /[\u202a-\u202e\u2066-\u2069]/g;
const txt = (v) => (typeof v === 'string' ? v.replace(BIDI, '') : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const txts = (v) => arr(v).map(txt).filter(Boolean);
const objs = (v) => arr(v).filter((x) => x && typeof x === 'object' && !Array.isArray(x));
// A value that names an entry of a vocabulary, and only its own entries (never 'constructor' or '__proto__').
const oneOf = (v, table, fallback = '') => (typeof v === 'string' && Object.hasOwn(table, v) ? v : fallback);
const LEVELS = { alta: 1, media: 1, baja: 1 };
const STATES = { normal: 1, alto: 1, bajo: 1, desconocido: 1 };
// A measurement keeps only known values inside the range the form accepts.
const RANGES = Object.fromEntries(MEASURE_INPUTS.map((m) => [m.id, m]));
const numbers = (v) => Object.fromEntries(Object.entries(obj(v)).filter(([k, x]) => Object.hasOwn(RANGES, k) && typeof x === 'number' && x >= RANGES[k].min && x <= RANGES[k].max));
// A stamp that is not a real moment (or lies in the future) counts as missing: it sorts last and reads «Sin fecha».
const stamp = (v) => (isStamp(v) ? v : '');
// A day further ahead than tomorrow cannot have been written by the app's forms.
const when = (v) => (isWhen(v) && v.slice(0, 10) <= tomorrow() ? v : '');
const tomorrow = () => { const d = new Date(Date.now() + 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function reading(r) {
  if (!r || typeof r !== 'object') return { status: 'pending' };
  // 'missing': its pages are not in the database, so it cannot be read (not tried again by itself).
  const out = { ...r, status: r.status === 'done' ? 'done' : r.status === 'missing' ? 'missing' : 'pending' };
  for (const k of ['tipo', 'titulo', 'resumen', 'fecha']) out[k] = txt(r[k]);
  out.valores = objs(r.valores).map((v) => ({ nombre: txt(v.nombre), valor: txt(v.valor), unidad: txt(v.unidad), referencia: txt(v.referencia), estado: oneOf(v.estado, STATES, 'desconocido') })).filter((v) => v.nombre);
  out.hallazgos = txts(r.hallazgos);
  if (r.paginas != null && !Number.isFinite(r.paginas)) delete out.paginas;
  if (r.leidas != null && !Number.isFinite(r.leidas)) delete out.leidas;
  return out;
}

function result(r) {
  const x = obj(r);
  const list = (v, map) => objs(v).map(map).filter((y) => y.nombre);
  return {
    ...x,
    urgencia: oneOf(x.urgencia, URGENCY, 'rutina'), urgencia_motivo: txt(x.urgencia_motivo), resumen: txt(x.resumen), respuesta: txt(x.respuesta),
    posibilidades: list(x.posibilidades, (c) => ({ nombre: txt(c.nombre), probabilidad: oneOf(c.probabilidad, LEVELS, 'media'), explicacion: txt(c.explicacion), a_favor: txts(c.a_favor), en_contra: txts(c.en_contra) })),
    pruebas: list(x.pruebas, (t) => ({ nombre: txt(t.nombre), para_que: txt(t.para_que), prioridad: oneOf(t.prioridad, LEVELS, 'media'), quien: txt(t.quien) })),
    // Present only in a valoración made with a PNI questionnaire.
    pni: x.pni && typeof x.pni === 'object' ? pniResult(x.pni) : null,
    preguntas: txts(x.preguntas), senales_alarma: txts(x.senales_alarma), mientras_tanto: txts(x.mientras_tanto),
  };
}

function pniResult(x) {
  const out = {
    resumen: txt(x.resumen),
    ejes: objs(x.ejes).map((a) => ({ nombre: txt(a.nombre), estado: oneOf(a.estado, AXIS, 'sin_datos'), explicacion: txt(a.explicacion), evidencia: oneOf(a.evidencia, EVIDENCE) })).filter((a) => a.nombre),
    conexiones: txts(x.conexiones),
    plan: objs(x.plan).map((a) => ({ que: txt(a.que), como: txt(a.como), plazo: txt(a.plazo) })).filter((a) => a.que),
  };
  return out.resumen || out.ejes.length ? out : null;
}

// The answers of a PNI questionnaire, with the moments told in them.
function pniData(v) {
  const x = obj(v), answers = pniAnswers(x.answers), whens = {};
  for (const [k, m] of Object.entries(obj(x.whens))) { const w = moment(m); if (w && Object.hasOwn(answers, k)) whens[k] = w; }
  return { complete: x.complete === true, anew: x.anew === true, total: Number.isFinite(x.total) ? x.total : 0, answers, whens };
}

const STATUS = { pendiente: 1, hecha: 1, descartada: 1 };
// Only the ficha's own fields, each in its own form: a choice from its list, a finite number, a real day or text.
function fichaData(raw) {
  const d = obj(raw), out = {};
  for (const f of FICHA_FIELDS) {
    if (!Object.hasOwn(d, f.id)) continue;
    const v = d[f.id];
    if (f.type === 'number') { const n = typeof v === 'number' ? v : num(v); if (Number.isFinite(n)) out[f.id] = n; }
    else if (f.type === 'select') { if (f.options.some(([k]) => k && k === v)) out[f.id] = v; }
    else if (f.type === 'date') { if (isDay(v)) out[f.id] = v; }
    else if (txt(v)) out[f.id] = txt(v);
  }
  return out;
}

// When something was written, and by whom, is what the database says (_at, _by), not what the writer's clock said.
// Only a notebook kept without a database (tests, older copies) falls back to the date inside the data.
const saved = (d, key) => stamp(d._at) || stamp(d[key]);
const MAX_FILES = 20;
const MAX_CLIPS = 120;   // audios in one document: a conversation of 20 answers with 6 each (the same limit as check_shape)
// An audio someone told something with: where its parts are stored, and what it was said for (`slot`: the entry's own
// text, one answer, one field of the ficha or a question). `auto` is what the machine heard, before anyone corrected it.
const BLOB_ID = /^[A-Za-z0-9_-]{8,64}$/;
const clips = (v) => objs(v).filter((c) => BLOB_ID.test(c.id) && arr(c.parts).length && arr(c.parts).every((p) => BLOB_ID.test(p))).slice(0, MAX_CLIPS)
  .map((c) => ({ id: c.id, parts: c.parts.slice(0, 25), mime: txt(c.mime), secs: Number.isFinite(c.secs) && c.secs > 0 ? c.secs : 0, slot: txt(c.slot) || 'text', auto: txt(c.auto), typed: c.typed === true, src: c.src === 'file' ? 'file' : 'rec', at: stamp(c.at) }));
// The parts of an audio are never pages: whatever a document says, they stay out of what Claude reads as images.
const pages = (d) => { const sound = new Set(clips(d.audio).flatMap((c) => c.parts)); return objs(d.files).filter((f) => typeof f.id === 'string' && !sound.has(f.id)); };
// (a machine that went round in circles wrote pages of the same words: they are read as a gap; what is stored stays)
const unlooped = (data) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, typeof v === 'string' ? calm(v) : v]));
const SHAPE = {
  profiles: (d) => ({ ...d, fromDb: !!stamp(d._at), name: txt(d.name) || 'Sin nombre', hue: Number.isFinite(d.hue) ? ((Math.round(d.hue) % 360) + 360) % 360 : 250, createdAt: saved(d, 'createdAt'), by: txt(d._by) }),
  // `over`: the versions this one was written over (null in versions from before that was recorded); see ficha.js.
  fichas: (d) => ({ ...d, fromDb: !!stamp(d._at), pid: txt(d.pid), savedAt: saved(d, 'savedAt'), by: txt(d._by), data: unlooped(fichaData(d.data)), audio: clips(d.audio), over: Array.isArray(d.over) ? txts(d.over).slice(0, 8) : null, merged: d.merged === true }),
  entries: (d) => ({
    ...d, pid: txt(d.pid), kind: oneOf(d.kind, KINDS, 'note'), date: when(d.date), prec: oneOf(d.prec, PRECS, 'day'), onset: moment(d.onset), ended: d.ended === true, time: /^\d{2}:\d{2}$/.test(d.time) ? d.time : '', createdAt: saved(d, 'createdAt'), by: txt(d._by), fromDb: !!stamp(d._at), title: txt(d.title),
    text: txt(d.text), note: txt(d.note), since: txt(d.since), intensity: oneOf(d.intensity, INTENSITY), docType: oneOf(d.docType, DOC_TYPES, 'otro'), pdfText: txt(d.pdfText),
    files: [...new Map(pages(d).map((f) => [f.id, f])).values()].slice(0, MAX_FILES), audio: clips(d.audio), voice: null, about: txt(d.about), qa: objs(d.qa).map((x) => ({ id: txt(x.id), q: txt(x.q), a: txt(x.a), ...(moment(x) || {}) })).filter((x) => x.a),
    // Aclaraciones inside the entry only exist in notebooks kept before the database; from the database they are separate, dated and signed.
    addenda: d._at ? [] : objs(d.addenda).map((a) => ({ text: txt(a.text), at: stamp(a.at) })).filter((a) => a.text), metrics: numbers(d.metrics),
    ...(d.kind === 'file' ? { reading: reading(d.reading) } : {}),
    ...(d.kind === 'pni' ? { pni: pniData(d.pni) } : { pni: null }),
  }),
  // An aclaración; or, with `voice`, the text of an audio that was saved without it and transcribed afterwards.
  addenda: (d) => ({ ...d, audio: clips(d.audio), fromDb: !!stamp(d._at), entryId: txt(d.entryId), host: txt(d.host), pid: txt(d.pid), text: calm(txt(d.text)), loop: looped(txt(d.text)), at: saved(d, 'at'), by: txt(d._by), voice: d.voice === true, clip: txt(d.clip), auto: txt(d.auto), date: when(d.date), prec: oneOf(d.prec, PRECS, 'day') }),
  analyses: (d) => ({ ...d, audio: clips(d.audio), fromDb: !!stamp(d._at), pid: txt(d.pid), createdAt: saved(d, 'createdAt'), trigger: oneOf(d.trigger, TRIGGERS, 'manual'), question: calm(txt(d.question)), loop: looped(txt(d.question)), askedBy: txt(d.askedBy), requestIds: txts(d.requestIds), entryIds: Array.isArray(d.entryIds) ? txts(d.entryIds) : null, covers: stamp(d.covers), result: result(d.result) }),
  requests: (d) => ({ ...d, audio: clips(d.audio), fromDb: !!stamp(d._at), pid: txt(d.pid), question: calm(txt(d.question)).slice(0, 8000), loop: looped(txt(d.question)), fromClip: txt(d.fromClip), createdAt: saved(d, 'createdAt'), by: txt(d._by) }),
  tests: (d) => ({ ...d, fromDb: !!stamp(d._at), pid: txt(d.pid), name: txt(d.name), why: txt(d.why), who: txt(d.who), priority: oneOf(d.priority, LEVELS, 'media'), status: oneOf(d.status, STATUS, 'pendiente'), statusAt: stamp(d.statusAt), createdAt: saved(d, 'createdAt'), history: objs(d.history).map((x) => ({ status: oneOf(x.status, STATUS, 'pendiente'), at: stamp(x.at) })) }),
};

// What has nothing to show is left out of the page (it stays stored).
const KEEP = {
  addenda: (d) => !!d.text && !!d.entryId,
  tests: (d) => !!d.name,
  analyses: (d) => !!(d.result.resumen || d.result.posibilidades.length || d.result.pruebas.length),
};

// ---------- Audio put into words later ----------
// Nobody but the Claude notebook may change an entry, so the text of an audio that was saved «sin transcribir» is a
// document of its own (an aclaración marked `voice`, naming the audio in `clip`). The page sees the entry with that
// text already in it:
//   entry.text   what was written when saving, followed by what was transcribed afterwards
//   entry.qa     an answer told with several audios has the later transcripts after its own text
//   entry.voice  { pending: [clip ids still without text], late: [{ id, at }] transcripts added afterwards }
// The same holds for an audio kept anywhere else (a version of the ficha, an aclaración, a question): see voiceOf.
const R = { entries: [], profiles: [] };      // entries as they are stored
// An audio nobody has put into words: it has no text of its own, or the entry it is the text of was saved empty
// (whatever the audio says about itself, an entry without a word still needs its transcription).
const mute = (c) => !c.auto && !c.typed;
// Nor has one for which the machine went round in circles («por favor por favor…») and whose text was saved like that:
// it can be put into words again. If the person had corrected it, there is nothing to do.
const stuck = (e, c) => looped(c.auto) && looped(c.slot === 'note' ? e.note : c.slot.startsWith('qa:') ? e.qa.find((x) => x.id === c.slot.slice(3))?.a : e.text);
const wordless = (e, c) => mute(c) || stuck(e, c) || (c.slot === 'text' && !e.text.trim() && !e.qa.length);
// The same in a document that is not an entry (in the ficha, only while the version in force still has the gap).
const wants = (doc, c) => mute(c) || (looped(c.auto) && (doc.loop || (c.slot.startsWith('f:') && String(fichaVersions(doc.pid)[0]?.data[c.slot.slice(2)] || '').includes(GAP))));
// A transcript that is itself a loop waits for a better one, which takes its place.
const firstGood = (a, b) => !!a.loop - !!b.loop || (a.at || '').localeCompare(b.at || '') || a.id.localeCompare(b.id);
const heardMemo = new Map();      // entry id → { raw, key, doc }: the same object while nothing changes
// The transcripts saved afterwards, by the document that holds their audio. One for each audio: the first that
// was saved (two devices may have done it at once).
let saidMemo = { list: null, map: null };
function said() {
  if (saidMemo.list === S.addenda) return saidMemo.map;
  const map = new Map();
  for (const a of S.addenda) if (a.voice && a.clip) { const k = a.host || a.entryId; if (!map.has(k)) map.set(k, []); map.get(k).push(a); }
  for (const list of map.values()) list.sort(firstGood);
  saidMemo = { list: S.addenda, map };
  return map;
}
let clipMemo = { list: null, map: null };
/** The first transcript saved for each audio, whatever document it was saved under. */
function saidClip() {
  if (clipMemo.list === S.addenda) return clipMemo.map;
  const map = new Map();
  for (const a of [...S.addenda].sort(firstGood)) if (a.voice && a.clip && !map.has(a.clip)) map.set(a.clip, a);
  clipMemo = { list: S.addenda, map };
  return map;
}
const firstSaid = (id, audio, needs) => {
  const mine = new Map();
  for (const t of said().get(id) || []) if (!mine.has(t.clip) && audio.some((c) => c.id === t.clip && needs(c))) mine.set(t.clip, t);
  return mine;
};
function hear() {
  S.entries = R.entries.map((e) => {
    if (!e.audio.length) return e;
    const mine = firstSaid(e.id, e.audio, (c) => wordless(e, c));
    const key = [...mine.values()].map((t) => t.id).join();
    const hit = heardMemo.get(e.id);
    if (hit && hit.raw === e && hit.key === key) return hit.doc;
    const late = [...mine.values()];
    const dated = late.find((t) => t.date);
    // Each transcript goes where its audio was told: an answer, the note of a document, or the entry's own text.
    const slotOf = (t) => e.audio.find((c) => c.id === t.clip)?.slot || 'text';
    // A machine that went round in circles wrote pages of the same words: that is read as a gap (what is stored stays).
    // Once all of them have been put into words again, the gap is filled: its mark goes too.
    const own = (t, slot) => {
      const bad = e.audio.filter((c) => c.slot === slot && looped(c.auto));
      if (!bad.length || !looped(t)) return t;
      return bad.every((c) => mine.has(c.id) && !mine.get(c.id).loop) ? calm(t).replaceAll(GAP, '').replace(/ {2,}/g, ' ').trim() : calm(t);
    };
    const answer = (t) => { const s = slotOf(t); return s.startsWith('qa:') && e.qa.some((x) => x.id === s.slice(3)) ? s.slice(3) : ''; };
    const forNote = (t) => slotOf(t) === 'note' && e.kind === 'file';
    const doc = {
      ...e,
      text: [own(e.text, 'text'), ...late.filter((t) => !answer(t) && !forNote(t)).map((t) => t.text)].filter(Boolean).join('\n\n'),
      note: [own(e.note, 'note'), ...late.filter(forNote).map((t) => t.text)].filter(Boolean).join('\n\n'),
      qa: late.some(answer) ? e.qa.map((x) => ({ ...x, a: [x.a, ...late.filter((t) => answer(t) === x.id).map((t) => t.text)].join('\n') })) : e.qa,
      ...(!e.date && dated ? { date: dated.date, prec: dated.prec } : {}),
      audio: e.audio.map((c) => (mine.has(c.id) ? { ...c, auto: mine.get(c.id).auto || mine.get(c.id).text, late: mine.get(c.id).id } : c)),
      voice: { pending: e.audio.filter((c) => wordless(e, c) && (!mine.has(c.id) || mine.get(c.id).loop)).map((c) => c.id), late: late.map((t) => ({ id: t.id, at: t.at, by: t.by })) },
    };
    heardMemo.set(e.id, { raw: e, key, doc });
    return doc;
  });
}
/** An entry that is only an audio nobody has put into words yet: there is nothing in it for Claude to value. */
export const unheard = (e) => !!e.voice?.pending.length && !e.text && !e.qa?.length && !e.files?.length && e.kind !== 'pni' && e.kind !== 'measure';
/** The ids a valoración has seen of an entry: its own and those of what was transcribed afterwards. */
export const seenIds = (e) => [e.id, ...(e.voice?.late || []).map((t) => t.id)];
/**
 * The audios of a document that is not an entry (a version of the ficha, an aclaración, a question):
 * { pending: [clips nobody has put into words], late: [transcripts saved afterwards, each naming its `clip`] }.
 */
export function voiceOf(doc) {
  const audio = doc?.audio || [];
  if (!audio.length) return { pending: [], late: [] };
  const mine = firstSaid(doc.id, audio, (c) => wants(doc, c));
  // The same audio may be kept by two documents (a question, and the valoración that answered it): put into words
  // under either, it is heard in both.
  for (const c of audio) if (wants(doc, c) && (!mine.has(c.id) || mine.get(c.id).loop)) { const t = saidClip().get(c.id); if (t) mine.set(c.id, t); }
  return { pending: audio.filter((c) => wants(doc, c) && (!mine.has(c.id) || mine.get(c.id).loop)), late: [...mine.values()] };
}
/**
 * Every audio of a person that nobody has put into words, wherever it is kept: [{ coll, doc, clip }].
 * Claude cannot take them into account, and says so; the report for the doctor counts them.
 */
export function unheardClips(pid) {
  const out = [];
  for (const e of S.entries) if (e.pid === pid) for (const id of e.voice?.pending || []) out.push({ coll: 'entries', doc: e, clip: e.audio.find((c) => c.id === id) });
  // Each audio is counted once, by its own id: a question's audio is also kept by the valoración that answered it.
  const seen = new Set(out.map((u) => u.clip?.id));
  for (const coll of ['fichas', 'addenda', 'requests', 'analyses']) {
    for (const d of S[coll]) if (d.pid === pid && d.audio?.length && !d.voice) for (const clip of voiceOf(d).pending) { if (seen.has(clip.id)) continue; seen.add(clip.id); out.push({ coll, doc: d, clip }); }
  }
  return out;
}

// A fingerprint that does not depend on the order of the keys.
const sig = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.keys(x).sort().reduce((o, key) => { o[key] = x[key]; return o; }, {}) : x));

function subscribe() {
  got.clear(); fresh.clear();
  S.confirmed = false; S.dead = false; S.slow = false;
  clearTimeout(slowTimer);
  slowTimer = setTimeout(() => { if (!S.confirmed) { S.slow = true; notify(); } }, 10000);
  unsubs = COLLECTIONS.map((name) => S.db.collection(name).onSnapshot((snap) => {
    // One document that cannot be read (a strange shape, far too deep) is left out; it never stops the others.
    const list = snap.docs.map((d) => {
      try {
        const raw = d.data();
        const key = name + '/' + d.id;
        const mark = (raw._at || '') + '|' + sig(raw);
        const hit = cache.get(key);
        if (hit && hit.sig === mark) return hit.doc;
        const doc = { ...SHAPE[name](obj(raw)), id: d.id };
        cache.set(key, { sig: mark, doc });
        return doc;
      } catch (err) {
        console.warn('Documento omitido', name, d.id, err?.message);
        return null;
      }
    }).filter((doc) => doc && (!KEEP[name] || KEEP[name](doc)));
    if (name === 'entries') R.entries = list; else if (name === 'profiles') { R.profiles = list; sortOut(); } else S[name] = list;
    if (name === 'entries' || name === 'addenda') hear();
    // Something written by an account this page has not heard of (approved a moment ago): its name is asked for now.
    if (S.source?.names && S.names && list.some((doc) => doc.by && !S.names.has(doc.by))) namesSoon();
    got.add(name);
    S.dead = false;   // data arrived: whatever failed before has recovered
    if (!snap.metadata?.fromCache) fresh.add(name);
    if (got.size === COLLECTIONS.length && S.status !== 'auth') S.status = 'ready';   // (a screen that asks something is not taken away)
    if (fresh.size === COLLECTIONS.length && !S.confirmed) { S.confirmed = true; S.slow = false; clearTimeout(slowTimer); }
    notify();
  }, () => {
    clearTimeout(slowTimer);
    S.dead = true;
    // Nothing read yet: that is not an empty notebook, and must never look like one.
    if (S.status === 'loading') S.status = 'failed';
    notify();
  }));
}

/**
 * Starts reading the notebook from its source (see backend.js). Without one, `problem` says why,
 * and the page explains it instead of showing an empty notebook.
 */
export async function initStore(onChange, source, problem = '') {
  notify = onChange;
  const use = (name) => (window.claude?.use ? window.claude.use(name).catch(() => null) : Promise.resolve(null));

  use('sample').then(async (sample) => {
    S.sample = sample;
    if (sample) {
      const limits = await sample.limits().catch(() => null);
      S.imageLimits = limits?.images || null;
      S.promptLimit = limits?.maxPromptBytes || null;
    }
    notify();
  });
  S.source = source || null;
  S.problem = source ? '' : problem || 'nodb';
  S.assets = source?.putBlob ? makeAssets(source) : null;
  S.canWrite = source?.canWrite !== false;
  S.db = source ? makeDb(source, { pollMs: S.mode === 'owner' ? 20000 : 60000 }) : null;
  S.capsReady = true;
  if (!S.db) { S.status = 'nodb'; notify(); return; }
  subscribe();
}

/** After a listener died or never answered, a fresh subscription is the way back. */
export function reconnect() {
  if (!S.db) return;
  for (const off of unsubs) { try { off?.(); } catch { /* already gone */ } }
  if (S.status === 'failed') S.status = 'loading';
  subscribe();
  S.db.refresh().catch(() => {});   // read now, not at the next poll (a failure reaches the listeners)
  notify();
}

// ---------- Selectors ----------
const byNewest = (a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || '');
// Oldest first, with anything undated after the dated ones.
const oldestFirst = (k) => (a, b) => (!a[k] - !b[k]) || (a[k] || '').localeCompare(b[k] || '');

export const profile = (pid) => S.profiles.find((p) => p.id === pid) || S.others.find((p) => p.id === pid) || null;
/** A notebook this page works on but does not show. */
export const hidden = (pid) => S.others.some((p) => p.id === pid);
/** One's own notebooks first (the page opens on the first), then those others share; each group, oldest first. */
export const profilesSorted = () => { const own = (p) => (S.me && S.people ? S.people.get(p.id)?.some((x) => x.id === S.me && x.role === 'dueno') || made.has(p.id) : true); return [...S.profiles].sort((a, b) => !own(a) - !own(b) || oldestFirst('createdAt')(a, b)); };
export const fichaVersions = (pid) => S.fichas.filter((f) => f.pid === pid).sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
export const ficha = (pid) => fichaVersions(pid)[0] || null;
/** The latest ficha for reading: with whatever a version saved in the same instant added, even if no one has opened the ficha since. */
export const fichaWhole = (pid) => {
  const vs = fichaVersions(pid);
  if (!vs[0]) return null;
  const data = fichaData(readWhole(vs));
  // …and with what an audio of the ficha said, when it was put into words but could not be written into its field yet.
  for (const t of fichaOwed(pid)) data[t.field] = joinTexts(data[t.field], t.text);
  return { ...vs[0], data };
};
/**
 * Texts that belong in a field of the ficha and are not there: an audio told for that field (or as the answer to one
 * of the ficha's questions) was transcribed afterwards, and the new version of the ficha did not get saved (the
 * connection fell between the two writes, or the text did not fit). [{ id, field, text }]. A version that takes one
 * in names it in `over`, so it is never added twice, not even if someone removes that text later.
 */
export function fichaOwed(pid) {
  const vs = fichaVersions(pid);
  if (!vs.length) return [];
  const done = new Set(vs.flatMap((v) => v.over || []));
  const byId = new Map(vs.map((v) => [v.id, v]));
  const whole = readWhole(vs) || {};
  const out = [];
  for (const t of S.addenda) {
    if (!t.voice || t.pid !== pid || !t.text || done.has(t.id)) continue;
    const host = byId.get(t.entryId) || S.entries.find((e) => e.id === t.entryId && e.kind === 'interview');
    const slot = host?.audio?.find((c) => c.id === t.clip)?.slot || '';
    const id = slot.startsWith('f:') ? slot.slice(2) : slot.startsWith('qa:ficha-') ? slot.slice(9) : '';
    if (!FICHA_FIELDS.some((f) => f.id === id && f.type === 'text')) continue;
    if (String(whole[id] || '').includes(t.text.trim())) continue;
    out.push({ id: t.id, field: id, text: t.text.trim() });
  }
  return out;
}
export const entriesOf = (pid) => S.entries.filter((e) => e.pid === pid).sort(byNewest);
export const entry = (id) => S.entries.find((e) => e.id === id) || null;
/** Aclaraciones of an entry, oldest first. Older notebooks kept them inside the entry itself. */
export const addendaOf = (entryId) => [
  ...(entry(entryId)?.addenda || []),
  ...S.addenda.filter((a) => a.entryId === entryId),
  // (the text of an audio told inside an aclaración is one more aclaración; that of the entry's own audio is in its text)
].filter((a) => !a.voice || a.host).sort(oldestFirst('at'));
export const analysesOf = (pid) => S.analyses.filter((a) => a.pid === pid).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
// A question told with several audios has what was transcribed afterwards after its own words.
const heardRequest = (r) => { const late = r.audio.length ? voiceOf(r).late : []; return late.length ? { ...r, question: [r.question, ...late.map((t) => t.text)].filter(Boolean).join('\n') } : r; };
export const requestsOf = (pid) => S.requests.filter((r) => r.pid === pid).sort(byNewest).map(heardRequest);
/** Requests for a valoración that no valoración has answered yet. */
export function openRequests(pid) {
  const answered = new Set(S.analyses.flatMap((a) => a.requestIds || []));
  return requestsOf(pid).filter((r) => !answered.has(r.id));
}
/** What is waiting for Claude for this person: files to read and new things since the last valoración. */
// A valoración lists the entries it saw (entryIds). Older ones, without that list, cover what was saved before them.
export function pendingFor(pid) {
  const done = analysesOf(pid);
  const seen = new Set(done.flatMap((a) => a.entryIds || []));
  const legacy = done.find((a) => !a.entryIds);
  const before = legacy ? legacy.covers || legacy.createdAt || '' : '';
  const entries = S.entries.filter((e) => e.pid === pid);
  const isNew = (id, at) => !seen.has(id) && !(before && at && at <= before);
  return {
    unread: entries.filter((e) => e.kind === 'file' && e.files?.length && e.reading?.status === 'pending'),
    fresh: entries.filter((e) => (['symptom', 'file', 'answers', 'interview'].includes(e.kind) || (e.kind === 'pni' && e.pni.complete))
      // An audio without its text is not something to value yet; once transcribed, it is as new as if just written.
      && !unheard(e) && (isNew(e.id, e.createdAt) || (e.voice?.late || []).some((t) => isNew(t.id, t.at)))),
    requests: openRequests(pid),
  };
}
/** The PNI questionnaires of a person, newest first (by when they were saved). */
export const pniOf = (pid) => S.entries.filter((e) => e.pid === pid && e.kind === 'pni').sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
export const testsOf = (pid) => S.tests.filter((t) => t.pid === pid).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

/**
 * Every numeric value Claude has read from this person's documents, grouped by parameter
 * and ordered from oldest to newest: what lets a value be compared with the previous analítica.
 */
let seriesMemo = { entries: null, pid: null, map: null };
export function labSeries(pid) {
  if (seriesMemo.entries === S.entries && seriesMemo.pid === pid) return seriesMemo.map;
  const map = new Map();
  for (const e of entriesOf(pid).reverse()) {
    if (e.kind !== 'file' || e.reading?.status !== 'done') continue;
    const seen = new Set();
    for (const v of e.reading.valores || []) {
      const n = num(String(v.valor ?? '').replace(/[<>≤≥]/g, '').trim());
      const key = norm(v.nombre);
      if (n == null || !key || seen.has(key)) continue;
      seen.add(key);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push({ key, entryId: e.id, date: e.date || '', n, nombre: v.nombre, valor: v.valor, unidad: v.unidad || '', referencia: v.referencia || '', estado: v.estado });
    }
  }
  seriesMemo = { entries: S.entries, pid, map };
  return map;
}

// ---------- Writes ----------
async function guard(run) {
  if (!S.db) throw { code: 'nodb' };
  try { return await run(); } catch (e) {
    if (e?.code === 'unavailable') {
      await new Promise((r) => setTimeout(r, 600 + Math.random() * 600));
      return run();
    }
    if (e?.code === 'invalid_argument' && S.canWrite) { S.canWrite = false; notify(); }
    throw e;
  }
}

// What this page has just written is visible to its own code at once, without waiting
// for the store to send it back; the next snapshot replaces it with the stored copy.
function local(collection, id, data) {
  const stored = collection === 'entries';
  const list = stored ? R.entries : collection === 'profiles' ? R.profiles : S[collection];
  // A new document takes the shape the page expects, as it will when it comes back from the store.
  const old = list.find((d) => d.id === id);
  const doc = old ? { ...old, ...data } : { ...SHAPE[collection](data), id };
  const { id: _, ...raw } = doc;
  cache.set(collection + '/' + id, { sig: sig(raw), doc });
  const next = old ? list.map((d) => (d.id === id ? doc : d)) : [...list, doc];
  if (stored) R.entries = next; else if (collection === 'profiles') { R.profiles = next; sortOut(id); } else S[collection] = next;
  if (stored || collection === 'addenda') hear();
  notify();
}

// A write that failed may have arrived all the same (the reply was lost on the way). Saving the same thing again
// uses the same id and the same data, so it can never be stored twice.
const done = new Map();    // explicit id → the content this page saved under it
const tries = new Map();   // collection + content → { id, data }
const WHEN_SAVED = ['createdAt', 'savedAt', 'at'];
const content = (collection, data) => collection + '|' + sig(Object.fromEntries(Object.entries(data).filter(([k]) => !WHEN_SAVED.includes(k))));

async function create(collection, data, id) {
  if (!S.db) throw { code: 'nodb' };
  const key = content(collection, data);
  // A try that failed (or whose reply was lost) is repeated with the very same document, hour included: the database
  // then sees it is the same and says «saved», never «already there with another text».
  const slot = id ? '#' + id : key;
  // Asked again to save what this page has already saved under that id (the second write of a pair failed, and the
  // whole step is being repeated): it is there, and nothing is sent.
  if (id && done.get(id) === key) return id;
  const before = tries.get(slot);
  if (before && before.key === key) data = before.data;
  const ref = S.db.collection(collection).doc(id || before?.id);   // one id, so a retried write cannot duplicate
  try { await guard(() => ref.set(data)); } catch (e) {
    tries.set(slot, { id: ref.id, data, key });
    if (tries.size > 200) tries.delete(tries.keys().next().value);
    throw e;
  }
  tries.delete(slot);
  if (id) { done.set(id, key); if (done.size > 300) done.delete(done.keys().next().value); }
  local(collection, ref.id, data);
  return ref.id;
}

async function patch(collection, id, data) {
  await guard(() => S.db.doc(collection + '/' + id).update(data));
  local(collection, id, data);
}

export const addProfile = (name, hue) => create('profiles', { name, hue, createdAt: nowISO() });
/** `over`: the ids of the versions this one was written over, so that two saved at once can be told apart later. */
export const saveFicha = (pid, data, audio = [], over = [], merged = false) => create('fichas', { pid, data, over, savedAt: nowISO(), ...(merged ? { merged: true } : {}), ...(audio.length ? { audio } : {}) });
/** Reads the notebook now, and resolves once what is stored at this moment is on the page. Throws if it cannot. */
export const freshen = async () => { if (!S.db) throw { code: 'nodb' }; await S.db.refresh(); };
export const addEntry = (data, id) => create('entries', { ...data, createdAt: nowISO() }, id);
export const updateEntry = (id, data) => patch('entries', id, data);
/** With an id, saving it again (after an error) cannot make a second copy. */
export const addAnalysis = (data, id) => create('analyses', { ...data, createdAt: nowISO() }, id);
export const newDocId = () => newId();
export const addRequest = (pid, question, audio = [], id, extra = {}) => create('requests', { pid, question, createdAt: nowISO(), ...extra, ...(audio.length ? { audio } : {}) }, id);

/** Each aclaración is its own document, so two people adding one at once never overwrite each other. */
export const addAddendum = (entryId, pid, text, audio = []) => create('addenda', { entryId, pid, text, at: nowISO(), ...(audio.length ? { audio } : {}) });
/** The text of an audio that was saved without it. `id` is fixed by the caller, so trying again cannot save it twice. */
export const addTranscript = (entryId, pid, clip, { text, auto, date, prec, host }, id) => create('addenda', { entryId, pid, clip, voice: true, text, auto, ...(host ? { host } : {}), ...(date ? { date, prec } : {}), at: nowISO() }, id);

export const norm = (s) => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('es').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Adds the tests a valoración suggests, skipping any that is already pending for that person. */
export async function addTests(pid, analysisId, tests) {
  const pending = new Set(testsOf(pid).filter((t) => t.status === 'pendiente').map((t) => norm(t.name)));
  for (const t of tests) {
    const key = norm(t.nombre);
    if (!key || pending.has(key)) continue;
    pending.add(key);
    await create('tests', {
      pid, analysisId, name: t.nombre, why: t.para_que || '', who: t.quien || '', priority: t.prioridad || 'media',
      status: 'pendiente', createdAt: nowISO(),
    });
  }
}

/** A test's status can always be changed back; every change stays in its dated history. */
export function setTestStatus(id, status) {
  const at = nowISO();
  const t = S.tests.find((x) => x.id === id);
  let before = t?.history || [];
  // A test changed before histories existed keeps its earlier state as the first step.
  if (!before.length && t && t.status !== 'pendiente') before = [{ status: t.status, at: t.statusAt || t.createdAt || at }];
  return patch('tests', id, { status, statusAt: at, history: [...before, { status, at }] });
}

/** A connector error, as text a person can read: the message inside any JSON, without braces or quotes. */
export function plainError(m) {
  let t = String(m || '');
  const found = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(t);
  if (found) { try { t = JSON.parse(`"${found[1]}"`); } catch { t = found[1]; } }
  return t.replace(/[{}"\[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140);
}

// ---------- Whose each notebook is ----------
const made = new Set();   // created here a moment ago: shown before the database has said whose they are
const gone = new Set();   // no longer shared with this account: out of the page at once, even if it cannot be read again now
/**
 * Which notebooks are shown. In the Claude notebook every person's data arrives (it values them all): only those shared
 * with its account are shown and, while nobody has said which account that is, only those made here that belong to no
 * account. (One an account has just made arrives before the list that says whose it is: it carries who wrote it.)
 */
function sortOut(id) {
  if (id && !R.profiles.find((p) => p.id === id)?.fromDb) made.add(id);
  const list = (p) => S.people?.get(p.id) || [];
  const seen = (p) => S.mode !== 'owner' ? !gone.has(p.id) : !S.people ? !S.source?.people : made.has(p.id) || (S.me ? list(p).some((x) => x.id === S.me) : !p.by && !S.owners.has(p.id));
  S.profiles = R.profiles.filter(seen);
  S.others = S.mode === 'owner' ? R.profiles.filter((p) => !seen(p)) : [];
}
let askedFor = '';   // the account the last answer was sorted for
const KNOWN = 'csf.known';   // which notebooks this account saw the last time, to say what has changed since
/**
 * Reads who sees what. When the notebooks this account sees have changed, everything is read again: a notebook
 * shared today brings what was written in it before.
 * Tells S.onPeople what changed, at once: { lost: [{ pid, name, own }], gained: [{ pid, by }], given: [pid], ready }.
 * `ready` settles when what was written in the new ones has been read; nothing waits for it to leave the screen.
 */
let asks = 0, heard = 0;   // an answer that arrives after a later one is old news
let leaving = '';          // the notebook this account has just left by itself
export async function loadPeople() {
  if (!S.source?.people) return;
  const n = ++asks;
  let rows;
  try {
    if (S.source.manager && !S.me) S.me = await S.source.manager();
    rows = await S.source.people();
  } catch (e) { if (!S.people) { S.noPeople = true; notify(); } throw e; }
  if (n < heard) return;
  heard = n;
  const out = { lost: [], gained: [], given: [], first: !S.people, ready: Promise.resolve() };
  const map = new Map(), away = new Map();
  S.owners = new Map(rows.filter((r) => r.role === 'dueno').map((r) => [r.pid, { id: r.user_id, active: r.active !== false }]));
  for (const r of rows) {
    if (r.active === false) {   // without access now: they do not see it, but it is still shared with them (or theirs)
      if (r.role !== 'dueno') away.set(r.pid, [...(away.get(r.pid) || []), { id: r.user_id, name: txt(r.name).trim() || 'Sin nombre', was: r.was === true }]);
      continue;
    }
    if (!map.has(r.pid)) map.set(r.pid, []);
    map.get(r.pid).push({ id: r.user_id, name: txt(r.name).trim() || 'Sin nombre', role: r.role === 'dueno' ? 'dueno' : 'comparte' });
  }
  for (const list of map.values()) list.sort((a, b) => (a.role === 'dueno' ? -1 : b.role === 'dueno' ? 1 : a.name.localeCompare(b.name, 'es')));
  const mine = (m) => new Map([...(m || [])].map(([pid, l]) => [pid, l.find((x) => x.id === S.me)?.role]).filter(([, role]) => role));
  const first = !S.people, now = mine(map);
  const same = !first && sig([...S.away]) === sig([...away]);
  S.away = away; S.noPeople = false;
  if (same && askedFor === S.me && sig([...S.people]) === sig([...map])) return;
  let before = mine(S.people);
  if (first) {
    try { const k = JSON.parse(localStorage.getItem(KNOWN)); before = k?.me && k.me === S.me ? new Map(Object.entries(k.pids)) : null; } catch { before = null; }
  } else if (askedFor !== S.me) before = null;
  askedFor = S.me;
  S.people = map;
  if (S.me) try { localStorage.setItem(KNOWN, JSON.stringify({ me: S.me, pids: Object.fromEntries(now) })); } catch { /* private mode */ }
  const lost = before ? [...before.keys()].filter((pid) => !now.has(pid)) : [];
  out.lost = lost.map((pid) => ({ pid, name: profile(pid)?.name || '', own: pid === leaving }));
  if (before) {
    out.gained = [...now].filter(([pid, role]) => !before.has(pid) && !made.has(pid) && role === 'comparte').map(([pid]) => ({ pid, by: map.get(pid).find((x) => x.role === 'dueno')?.name || '' }));
    out.given = [...now].filter(([pid, role]) => role === 'dueno' && !made.has(pid) && before.get(pid) !== 'dueno').map(([pid]) => pid);
  }
  const again = !first && S.mode === 'web' && (lost.length || [...now.keys()].some((pid) => !before?.has(pid) && !made.has(pid)));
  for (const pid of now.keys()) { gone.delete(pid); made.delete(pid); }
  for (const pid of lost) { gone.add(pid); made.delete(pid); }
  if (lost.length && S.mode === 'web') {
    R.entries = R.entries.filter((d) => !gone.has(d.pid));
    for (const k of ['fichas', 'addenda', 'analyses', 'tests', 'requests']) S[k] = S[k].filter((d) => !gone.has(d.pid));
    hear();
  }
  sortOut();
  if (again) out.ready = Promise.resolve(S.db?.restart()).catch(() => {});
  if (out.lost.length || out.gained.length || out.given.length) S.onPeople?.(out);
  notify();
}
/** True when this account is known not to see that notebook (any more). */
export const unseen = (pid) => !!(S.people && S.me && !made.has(pid) && !(S.people.get(pid) || []).some((x) => x.id === S.me));
/** A name as it can be told apart: two accounts with the same one carry the code each of them sees in «Tu cuenta». */
export function accountName(id, name) {
  const n = name || 'Sin nombre';
  return [...S.names.values()].filter((x) => norm(x) === norm(n)).length > 1 ? `${n} (código ${memberCode(id).replace(' ', '\u00a0')})` : n;
}
/** What the page says about who sees a notebook: { list, away, owner, mine, rest } or null when that is not known. */
export function seenBy(pid) {
  if (!S.people || !S.me) return null;
  const list = (S.people.get(pid) || (made.has(pid) ? [{ id: S.me, name: S.names.get(S.me) || '', role: 'dueno' }] : [])).map((x) => ({ ...x, name: accountName(x.id, x.name) }));
  const owner = list.find((x) => x.role === 'dueno') || null;
  const away = (S.away.get(pid) || []).map((x) => ({ ...x, name: accountName(x.id, x.name) }));
  return { list, away, owner, mine: owner?.id === S.me, rest: list.filter((x) => x.id !== S.me) };
}
/** A person's name on the page; when two notebooks share it, the one that is somebody else's says whose it is. */
export function labelOf(p) {
  if (S.profiles.filter((x) => norm(x.name) === norm(p.name)).length < 2) return p.name;
  const s = seenBy(p.id);
  return s && !s.mine && s.owner ? `${p.name} (de ${s.owner.name})` : p.name;
}
/** Changes who sees a notebook. A change that was saved but whose new list could not be read is not a failure: { code: 'stale' }. */
export async function share(pid, userId, role) {
  await guard(() => S.source.share(pid, userId, role));
  leaving = userId === S.me && role === 'fuera' ? pid : '';
  try { await loadPeople(); } catch { throw { code: 'stale' }; }
}

// ---------- Who wrote it ----------
/** Names of approved accounts, to say who wrote what. Loaded from the source; empty in a notebook without accounts. */
let namesAt = 0;
/** Reads the names again, at most once every few seconds. */
function namesSoon() { if (Date.now() - namesAt > 8000) { namesAt = Date.now(); loadNames(); } }
export async function loadNames() {
  if (!S.source?.names) return;
  try {
    const list = await S.source.names();
    S.names = new Map(list.map((m) => [m.user_id, String(m.name || '').trim()]));
    notify();
  } catch { /* names are a nicety: without them nothing is said */ }
}
/** Who wrote it («Marta»), or '' when the notebook has no accounts. Things written from the Claude notebook have no account. */
export function byText(item) {
  if (!S.source?.names) return '';
  // Only what the database says has no account behind it was written from the Claude notebook.
  if (!item?.by) return item?.fromDb ? `el cuaderno de Claude${OWNER_NAME ? ' de ' + OWNER_NAME : ''}` : '';
  const name = S.names?.get(item.by);
  // An account this page has not heard of yet (approved a moment ago, or removed since): the names are read again,
  // at most once every few seconds, and meanwhile nothing is claimed about that person.
  if (!name) { namesSoon(); return 'otra persona'; }
  return name.length > 40 ? name.slice(0, 39) + '…' : name;
}

export function writeErrorCopy(e) {
  switch (e?.code) {
    case 'nodb': return 'No hay conexión con el cuaderno. Comprueba tu conexión y vuelve a abrir la página.';
    case 'denied': S.onDenied?.(); return 'No se ha guardado: tu cuenta ya no tiene permiso para esto. Habla con quien gestiona el cuaderno.';
    case 'sql': return `Supabase no ha aceptado el cambio${e.message ? ' (' + plainError(e.message) + ')' : ''}. No se ha guardado nada.`;
    case 'exists': return 'Esto ya estaba guardado de un intento anterior, con otro texto. Cierra y míralo en el cuaderno: si quieres cambiar algo, añádelo como aclaración.';
    case 'too_big': return 'Es demasiado grande para guardarlo de una vez. Divídelo en varias anotaciones.';
    case 'bad_reply': return 'El conector de Supabase ha contestado algo que no se entiende. Vuelve a intentarlo; si se repite, reconéctalo en Ajustes → Conectores.';
    case 'not_connected': return 'El conector de Supabase no está conectado. Conéctalo en los ajustes de claude.ai y vuelve a intentarlo.';
    case 'quota_exceeded': return 'El cuaderno ha llegado a su límite de espacio. Avisa a quien lo creó.';
    case 'invalid_argument': return 'Tu cuenta solo puede leer este cuaderno. Pide a quien lo creó que te invite como editor.';
    case 'revoked': case 'not_granted': return 'Se ha perdido el acceso al cuaderno. Vuelve a abrir la página.';
    case 'resource_exhausted': return 'Demasiadas operaciones seguidas. Espera un momento y vuelve a intentarlo.';
    // The write may have arrived although its answer did not: it is not said to have failed, and trying again is safe.
    default: return 'No se ha podido confirmar que se haya guardado. Comprueba tu conexión y vuelve a intentarlo: no se guardará dos veces.';
  }
}
