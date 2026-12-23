// UI state shared by the views and dialogs. `actions` is filled in by app.js.

export const VIEWS = ['resumen', 'historial', 'valoraciones', 'ficha'];

export const U = {
  pid: null,
  me: null,           // on the family's page: { name, email } of whoever is signed in
  view: 'resumen',
  filter: 'all',
  limit: 150,         // how many entries the Historial shows; grows by pages
  job: null,          // { pid, title, steps, at, error, ctl, task } — what Claude is doing now
  owed: {},          // pid → new things whose valoración was left to a later task of the same person
  queue: [],          // tasks saved while Claude was busy; they run one after another
  batch: [],          // automatic valoraciones done in this run of the queue: { pid, urgencia }
  failed: [],         // jobs that stopped on an error while others were waiting; shown once the queue is done
  fichaDrafts: {},    // pid → { base, data } while that person's ficha has unsaved changes: what the form started from, and what it holds
  draftAt: {},        // «pid|box» → the day that draft was begun
  fichaBase: {},      // pid → what the open form shows in the fields nobody has touched
  drafts: {},         // text being written, by «person|field»; see `drafts` below
  open: new Set(),    // ids of <details> the person opened
};

export const actions = {};

/** What is being written, kept per person: a reload loses nothing and nobody's text shows up in someone else's form. */
export const drafts = {
  get: (pid, id) => U.drafts[`${pid}|${id}`] ?? '',
  set(pid, id, v) {
    const k = `${pid}|${id}`;
    // The day a draft was begun is kept with it: «ayer» written two weeks ago still means that day.
    if (v) { U.drafts[k] = v; U.draftAt[k] ||= today(); } else { delete U.drafts[k]; delete U.draftAt[k]; }
    keepWriting();
  },
  /** The day this draft was begun (YYYY-MM-DD), or '' when there is none. */
  day: (pid, id) => (U.drafts[`${pid}|${id}`] ? U.draftAt[`${pid}|${id}`] || '' : ''),
  /** Says a draft about to begin comes from an earlier day (an audio recorded then). */
  setDay(pid, id, day) { if (!U.drafts[`${pid}|${id}`] && /^\d{4}-\d\d-\d\d$/.test(day)) U.draftAt[`${pid}|${id}`] = day; },
  has: (pid, prefix) => Object.keys(U.drafts).some((k) => k.startsWith(`${pid}|${prefix}`)),
  clear(pid, prefix) { for (const k of Object.keys(U.drafts)) if (k.startsWith(`${pid}|${prefix}`)) { delete U.drafts[k]; delete U.draftAt[k]; } keepWriting(); },
};
export function keepWriting() { sess.set('writing', { drafts: U.drafts, fichaDrafts: U.fichaDrafts, draftAt: U.draftAt }); }
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/**
 * Forgets everything half written in this tab: on every sign-out ('out'), and when someone else signs in ('other').
 * Resolves once it is really gone, so a sign-out can wait for it.
 */
export function forgetWriting(why = 'out') { U.drafts = {}; U.draftAt = {}; U.fichaDrafts = {}; U.fichaBase = {}; sess.clear(); try { localStorage.removeItem('csf.known'); } catch { /* private mode */ } return Promise.all(forgetters.map((fn) => fn(why))); }
const forgetters = [];
export const onForget = (fn) => forgetters.push(fn);


// Drafts: kept in this tab only, so a reload loses nothing.
const SESS = 'csf.d.';
export const sess = {
  get(k) { try { return JSON.parse(sessionStorage.getItem(SESS + k)); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(SESS + k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { sessionStorage.removeItem(SESS + k); } catch { /* private mode */ } },
  /** What follows `prefix` in every key that starts with it. */
  keys(prefix) { try { return Object.keys(sessionStorage).filter((k) => k.startsWith(SESS + prefix)).map((k) => k.slice((SESS + prefix).length)); } catch { return []; } },
  clear() { try { for (const k of Object.keys(sessionStorage)) if (k.startsWith(SESS)) sessionStorage.removeItem(k); } catch { /* private mode */ } },
};

/** True while Claude is working on something (not when a job stopped on an error). */
export const busy = () => !!U.job && !U.job.error;
/** The same, for what the page shows: work on a notebook that is not shared with whoever is here goes on without a word. */
export const working = () => busy() && !U.job.hush;

// Pictures live in the database. A picture not yet here is fetched once; every <img data-asset="id">
// gets it as soon as it arrives, without redrawing the page.
const urls = new Map();
const loading = new Map();
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
let loader = null;
export const setAssetLoader = (fn) => { loader = fn; };
export const rememberAsset = (id, url) => urls.set(id, url);
export function assetUrl(id) {
  if (urls.has(id)) return urls.get(id);
  if (loader && !loading.has(id)) {
    loading.set(id, loader(id).then((blob) => {
      const url = URL.createObjectURL(blob);
      urls.set(id, url);
      for (const img of document.querySelectorAll('img[data-asset]')) if (img.dataset.asset === id) { img.src = url; img.classList.remove('pending'); }
    }, () => { loading.delete(id); }));
  }
  return BLANK;
}
