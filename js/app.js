// Boot, routing, rendering and the actions behind every control.

import { h, icon, $, snackbar, installRipple, copyText, todayISO, keepFocus, setInvalid, num } from './dom.js';
import {
  S, initStore, reconnect, profile, profilesSorted, ficha, entriesOf, entry, addendaOf, analysesOf, testsOf,
  addProfile, saveFicha, freshen, fichaVersions, fichaWhole, fichaOwed, unheardClips, addEntry, updateEntry, addAnalysis, addTests, addAddendum, setTestStatus, writeErrorCopy, norm,
  later, laterText, addRequest, openRequests, requestsOf, pendingFor, loadNames, byText, newDocId, addTranscript, unheard, seenIds, loadPeople, hidden, share, seenBy, unseen
} from './store.js';
import { U, VIEWS, actions, busy, working, sess, drafts, keepWriting, forgetWriting, rememberAsset, setAssetLoader } from './core.js';
import { connectOwner, connectWeb, signOut, checkAccess, chooseAccount, approveMine } from './connect.js';
import { renderPeople, renderJob, viewWelcome, viewResumen, viewHistorial, viewValoraciones, viewFicha, readFichaForm, fichaConflict } from './views.js';
import { setBusy, watchFlags, watchLimits, openAdd, openAnswers, openEntry, openPerson, openPrivacy, openReport, openVersion, openFamily, openShare, openLostText, openAccount, refreshEntryDialogs, refreshShare, showError, openLeaving } from './dialogs.js';
import { prepareFiles, storedBlobs, MAX_PAGES } from './files.js';
import { analyze, readDocument, aiErrorCopy, QUESTIONS_MAX } from './ai.js';
import { FICHA_FIELDS, fieldText, entryTitle, URGENCY } from './model.js';
import { answerText, questionText } from './pni.js';
import { openAssistant } from './asistente.js';
import { openPni } from './cuestionario.js';
import { guessWhen } from './when.js';
import { openVoice, saveClips, dropClips, clipsOf, waitingClips, clipsMark, onClipsChange, recountClips } from './audio.js';
import { buildReport } from './informe.js';
import { merge3, changedFields, strays, foldStrays, joinTexts , unfold } from './ficha.js';
import { alertFor, alertForMeasure } from './alerts.js';

const main = $('contenido');
const store = {
  get(k) { try { return localStorage.getItem('csf.' + k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('csf.' + k, v); } catch { /* private mode */ } },
};
const APP = 'Cuaderno de salud familiar';
const VIEW_NAMES = { resumen: 'Resumen', historial: 'Historial', valoraciones: 'Valoraciones', ficha: 'Ficha' };

// ---------- Rendering ----------
// A part of the page is rebuilt only when something it shows has changed: the store hands back
// the same object for a document that has not changed, so comparing references is enough.
let last = { view: null, pid: null, deps: null, people: null, job: '' };
let deferred = false;
let queued = false;
let pressing = false;

const sameList = (a, b) => a === b || (a.length === b.length && a.every((x, i) => x === b[i]));
const sameDeps = (a, b) => !!a && !!b && a.length === b.length
  && a.every((x, i) => (Array.isArray(x) && Array.isArray(b[i]) ? sameList(x, b[i]) : x === b[i]));

function schedule() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; render(); processPending(); });
}

// A control that is being pressed is never replaced before its click lands.
function flush() { if (deferred && !pressing && !typingInMain()) render(); }
addEventListener('pointerdown', () => { pressing = true; }, true);
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { pressing = false; setTimeout(flush, 60); }, true);

const typingInMain = () => {
  const a = document.activeElement;
  return a && main.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
};

function mainDeps(p) {
  const pid = p?.id || '';
  const mine = (list) => list.filter((d) => d.pid === pid);
  return [
    S.status, S.dead, S.slow, S.canWrite, !!S.sample, !!S.assets, S.capsReady,
    U.view, pid, U.filter, U.limit, todayISO(), p, S.profiles.length, S.people,
    mine(S.fichas), mine(S.entries), mine(S.analyses), mine(S.tests), mine(S.addenda), !!U.fichaDrafts[pid],
    // what is unsaved on this device shows on the Resumen: it changes with every audio that waits and every draft
    clipsMark(), U.view === 'resumen' ? Object.keys(U.drafts).filter((k) => U.drafts[k]).join() + Object.keys(U.fichaDrafts).join() : '',
  ];
}

function showBoot(slow) {
  if (!!$('boot-retry') === !!slow && $('boot')) return;
  main.replaceChildren(h('div', { class: 'boot', id: 'boot', role: 'status' },
    h('div', { class: 'boot-line' }),
    h('p', null, slow ? 'El cuaderno tarda más de lo normal en abrirse. Puede ser la conexión.' : 'Abriendo el cuaderno…'),
    slow ? h('div', null, h('button', { type: 'button', class: 'btn tonal', id: 'boot-retry', onclick: () => { reconnect(); showBoot(false); } }, icon('refresh'), 'Volver a intentarlo')) : null));
}

function peopleEdges() {
  const row = $('people');
  const max = row.scrollWidth - row.clientWidth;
  row.classList.toggle('more-start', max > 2 && row.scrollLeft > 2);
  row.classList.toggle('more-end', max > 2 && row.scrollLeft < max - 2);
}

const PROBLEMS = {
  nomcp: ['Conecta Supabase', 'Este cuaderno lee la base de datos de la familia con el conector de Supabase. En claude.ai, abre Ajustes → Conectores, añade Supabase e inicia sesión con la cuenta donde está el proyecto. Después vuelve a abrir el cuaderno.'],
  noschema: ['Falta preparar la base de datos', 'El proyecto de Supabase responde, pero aún no tiene las tablas del cuaderno. Ejecuta el archivo supabase/schema.sql en su editor SQL y vuelve a abrir el cuaderno.'],
  noconfig: ['Falta configurar el cuaderno', 'Todavía no se ha indicado qué proyecto de Supabase usa este cuaderno (js/config.js).'],
  unreachable: ['No se puede llegar a la base de datos', 'Comprueba la conexión a internet y vuelve a intentarlo. Si tienes conexión, puede que el proyecto de Supabase esté en pausa por no usarse en una semana: reactívalo desde su panel (Restore project). Lo guardado sigue a salvo.'],
  noaccess: ['Supabase no deja entrar al cuaderno', 'El conector de Supabase responde, pero no tiene permiso sobre este proyecto. En claude.ai, abre Ajustes → Conectores → Supabase y vuelve a conectarlo con la cuenta donde está el proyecto (y comprueba que js/config.js apunta a ese proyecto).'],
  badreply: ['Respuesta del conector sin entender', 'El conector de Supabase ha contestado algo que el cuaderno no sabe leer, así que no se ha usado. Vuelve a intentarlo; si se repite, desconecta y vuelve a conectar Supabase en Ajustes → Conectores.'],
  oldrules: ['El cuaderno se está actualizando', 'Falta un paso para que cada cuaderno lo vea solo quien su dueño elige, y hasta entonces no se abre. Vuelve a intentarlo más tarde o avisa a quien lo gestiona. Lo guardado sigue a salvo.'],
  nodb: ['No hay conexión con el cuaderno', 'Comprueba la conexión a internet y vuelve a abrir la página. Lo guardado sigue a salvo.'],
};
function problemView(code, detail) {
  const [title, text] = PROBLEMS[code] || PROBLEMS.nodb;
  return h('section', { class: 'view welcome anim' },
    h('h1', { class: 't-display' }, title),
    h('p', { class: 'prose muted' }, text),
    detail ? h('p', { class: 't-small muted' }, 'Detalle: ' + String(detail).slice(0, 200)) : null,
    h('div', null, h('button', { type: 'button', class: 'btn tonal', id: 'problem-retry', onclick: () => location.reload() }, icon('refresh'), 'Volver a intentarlo')));
}

/** The family's page, just opened: it is not known yet which notebooks are one's own. It is not waited for long. */
const whoseSoon = () => S.mode === 'web' && !!S.source?.people && !S.people && !S.noPeople && !U.whoseLate && ['loading', 'ready'].includes(S.status);

function render(force) {
  if (S.status === 'auth') return;   // a sign-in, waiting or choosing screen owns the page
  // Somebody else's notebook has just arrived while the first form is being filled in: the form stays until it is left.
  if (!force && $('first-form') && S.profiles.length && typingInMain()) { deferred = true; return; }
  // Person and theme.
  // (whose each notebook is comes first: the page opens on one's own, never on somebody else's)
  const soon = whoseSoon();
  const people = soon ? [] : profilesSorted();
  if (!soon && !people.some((p) => p.id === U.pid)) U.pid = people[0]?.id || null;
  const p = soon ? null : profile(U.pid);
  document.documentElement.style.setProperty('--hue', String(p?.hue ?? 250));
  document.body.dataset.view = p ? U.view : 'inicio';
  const title = p ? `${VIEW_NAMES[U.view]} · ${p.name} — ${APP}` : APP;
  if (document.title !== title) document.title = title;

  const peopleDeps = [S.profiles, people.map((x) => x.id).join(), U.pid, S.canWrite, S.analyses];
  if (!sameDeps(peopleDeps, last.people)) {
    keepFocus($('people'), () => $('people').replaceChildren(...renderPeople().filter(Boolean)), main);
    last.people = peopleDeps;
    // The chosen person is always in view in the row, even on a narrow screen.
    requestAnimationFrame(() => { $('people').querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' }); peopleEdges(); });
  }
  $('people').hidden = !people.length;
  renderJobBar();

  for (const link of document.querySelectorAll('.nav-item')) {
    if (link.dataset.view === U.view) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
  $('nav').hidden = !p;
  document.querySelector('.shell').classList.toggle('no-nav', !p && S.status !== 'loading' && !soon);   // while it opens, the room for the rail is kept
  $('fab').hidden = !p || !S.canWrite;

  refreshEntryDialogs();
  refreshShare();

  if (S.status === 'loading' || soon) { showBoot(S.slow); return; }
  const deps = mainDeps(p);
  if (!force && sameDeps(deps, last.deps)) return;
  // A field the person is typing in is never rebuilt under them.
  if (!force && (pressing || typingInMain()) && last.view === U.view && last.pid === U.pid) { deferred = true; if (U.view === 'ficha' && p) fichaLive(p.id); return; }
  deferred = false;

  const anim = last.view !== U.view || last.pid !== U.pid;
  let view;
  if (S.status === 'nodb') {
    view = problemView(S.problem, U.problemDetail);
  } else if (S.status === 'failed') {
    view = h('section', { class: 'view welcome anim' },
      h('h1', { class: 't-display', tabindex: '-1' }, 'No se ha podido leer el cuaderno'),
      h('p', { class: 'prose muted' }, S.mode === 'owner'
        ? 'La base de datos no ha contestado bien. Si el proyecto de Supabase está en pausa, reactívalo desde su panel. Lo guardado sigue a salvo.'
        : 'El cuaderno no ha contestado. Comprueba internet; si sigue igual, puede que la base de datos esté en pausa: avisa a quien gestiona el cuaderno. Lo guardado sigue a salvo.'),
      h('div', null, h('button', { type: 'button', class: 'btn filled', id: 'load-retry', onclick: () => { U.focusTitle = true; reconnect(); showBoot(false); } }, icon('refresh'), 'Volver a intentarlo')));
  } else if (!p) {
    view = viewWelcome();
  } else {
    try {
      view = { resumen: viewResumen, historial: viewHistorial, valoraciones: viewValoraciones, ficha: viewFicha }[U.view](U.pid, anim);
    } catch (err) {
      // A document in an unexpected shape must not freeze the whole notebook.
      console.warn('No se ha podido mostrar la sección', err);
      view = h('section', { class: 'view' },
        h('h1', { class: 't-display' }, VIEW_NAMES[U.view]),
        h('div', { class: 'notice err', role: 'alert' }, icon('error'), h('div', null,
          'Esta sección no se ha podido mostrar porque algún dato guardado tiene un formato inesperado. Lo guardado sigue intacto; las demás secciones funcionan.')));
    }
  }
  keepFocus(main, () => main.replaceChildren(view));
  last.view = U.view; last.pid = U.pid; last.deps = deps;
  // After «Volver a intentarlo» the page is new: focus starts at its title, not nowhere.
  if (U.focusTitle && S.status === 'ready') {
    U.focusTitle = false;
    const h1 = main.querySelector('h1');
    if (h1 && (!document.activeElement || document.activeElement === document.body)) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
  }
}

function renderJobBar() {
  const bar = $('jobbar');
  const job = U.job;
  const mark = job ? [job.hush, job.title, job.at, job.error || '', job.note || '', U.queue.length, U.queue.filter((q) => !hidden(q.pid)).length, U.failed.length, profile(job.pid)?.name || ''].join('|') : '';
  if (mark !== last.job) {
    last.job = mark;
    const content = renderJob();
    bar.hidden = !content;
    bar.classList.toggle('err', !!job?.error);
    if (content) keepFocus(bar, () => bar.replaceChildren(...content.filter(Boolean)), main);
    else { if (bar.contains(document.activeElement)) main.focus({ preventScroll: true }); bar.replaceChildren(); }
  }
  // Buttons that start a job stay in place and only change state, so focus is never lost.
  const locked = working();
  for (const b of document.querySelectorAll('[data-lock]')) {
    if (locked) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
  }
}

// Leaving a field: the page catches up if nothing is being used; in the ficha, the field just left catches up at least.
main.addEventListener('focusout', () => setTimeout(() => { flush(); if (deferred && U.view === 'ficha' && U.pid && $('ficha-form')) fichaLive(U.pid); }, 0));

// ---------- Routing ----------
function readHash() {
  const name = location.hash.replace(/^#/, '');
  if (VIEWS.includes(name)) return name;
  return null;
}

function onHash() {
  const view = readHash();
  if (!view || view === U.view) return;
  U.view = view;
  store.set('view', view);
  render();
  window.scrollTo({ top: 0 });
  main.focus({ preventScroll: true });
}

actions.navigate = (view) => {
  if (U.view === view) { render(); return; }
  if (readHash() === view) { U.view = view; render(); } else location.hash = view;
};

// ---------- People ----------
actions.selectPerson = (pid) => {
  if (pid === U.pid) return;
  U.pid = pid;
  U.filter = 'all';
  U.limit = 150;
  store.set('pid', pid);
  render();
};

actions.openPerson = () => openPerson();

actions.submitPerson = async (prefix, dialog) => {
  const btn = $(prefix + '-save');
  if (btn.getAttribute('aria-disabled') === 'true') return;
  const input = $(prefix + '-name');
  const name = input.value.trim().replace(/\s+/g, ' ');
  // (somebody else's notebook with the same name is told apart by its owner's)
  // Names are compared without accents or case; a name with no letters (only emoji, say) is compared as written.
  const key = norm(name);
  const taken = !!name && S.profiles.some((p) => (seenBy(p.id)?.mine ?? true) && (key ? norm(p.name) === key : p.name.trim() === name));
  if (setInvalid(prefix + '-name', !name ? 'Escribe un nombre.' : taken ? 'Ya hay un cuaderno con ese nombre. Añade un apellido o un apodo para distinguirlos.' : '')) { input.focus(); return; }
  const hue = Number(document.querySelector(`input[name="${prefix}-hue"]:checked`)?.value || 250);
  btn.setAttribute('aria-disabled', 'true');
  try {
    const id = await addProfile(name, hue);
    U.pid = id;
    U.filter = 'all';
    store.set('pid', id);
    dialog?.close();
    actions.navigate('ficha');
    await loadPeople().catch(() => {});   // whose it is
    snackbar(`Cuaderno de ${name} creado. ${S.people ? 'Solo lo ves tú.' : 'Empieza por sus antecedentes.'}`, S.people && S.me ? { label: 'Compartir', run: () => actions.openShare(id) } : null);
  } catch (e) {
    btn.removeAttribute('aria-disabled');
    if (dialog) showError('person-error', writeErrorCopy(e)); else snackbar(writeErrorCopy(e));
  }
};

// ---------- Small actions ----------
actions.setFilter = (key) => { U.filter = key; U.limit = 150; render(); };
actions.showMore = () => { U.limit += 150; render(); };
actions.openAdd = (kind) => { if (U.pid) openAdd(U.pid, kind); };
actions.openAssistant = (pid) => openAssistant(pid || U.pid);
actions.changeAccount = async () => {
  const accounts = (await S.source.members()).filter((m) => m.status === 'aprobado');   // (without a connection it says so where it was asked)
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  if (await chooseAccount(S.source, showScreen, accounts, S.me ? [] : await S.source.noOwner().catch(() => []))) sess.del('noaccount'); else sess.set('noaccount', 1);
  U.leaving = true; location.reload();
};
actions.say = (text) => snackbar(text);
actions.refreshNames = () => Promise.all([loadNames(), loadPeople().catch(() => {})]);
actions.openShare = (pid) => openShare(pid || U.pid);
/** Changes who sees a notebook; the answer from the database is on the page when it resolves. */
actions.share = async (pid, userId, role) => { await share(pid, userId, role); render(); };
actions.openPni = (pid) => openPni(pid || U.pid);
actions.openEntry = (id) => openEntry(id);
actions.openAnswers = (id) => { if (!working()) openAnswers(id); };
actions.openVersion = (id) => openVersion(id);
actions.reconnect = () => { reconnect(); snackbar('Conectando otra vez con el cuaderno…'); };

actions.addAddendum = async (id, text, audio = []) => {
  const e = entry(id);
  try { await addAddendum(id, e?.pid || U.pid, text, audio); snackbar('Aclaración guardada con la fecha de hoy.' + unheardNote(muteIn(audio)) + careful(text)); } catch (err) { throw { copy: writeErrorCopy(err) }; }
};

const TEST_DONE = { hecha: 'Prueba marcada como hecha', descartada: 'Prueba descartada', pendiente: 'Prueba devuelta a pendientes' };
actions.markTest = async (id, status) => {
  const before = S.tests.find((t) => t.id === id)?.status || 'pendiente';
  try {
    await setTestStatus(id, status);
    snackbar(TEST_DONE[status], status === 'pendiente' ? null : {
      label: 'Deshacer', focus: `[data-fk="t-${id}-${before === 'pendiente' ? 'ok' : 'back'}"]`, run: () => setTestStatus(id, before).catch((e) => snackbar(writeErrorCopy(e))),
    });
  } catch (e) { snackbar(writeErrorCopy(e)); }
};

// ---------- Ficha ----------
// The form is one of several copies of the ficha that may be open at once (other relatives, the Claude notebook).
// What it keeps as a draft is { base, data }: what it showed before the person touched it, and what it holds now.
// Only the difference between the two is the person's, and only that is put onto the latest version when saving.
const flat = (o) => JSON.stringify(Object.keys(o || {}).sort().map((k) => [k, o[k]]));
const isDraft = (d) => !!d && typeof d === 'object' && !!d.base && !!d.data && typeof d.base === 'object' && typeof d.data === 'object';

/**
 * Brings this person's form up to date with the latest saved version: fields the person has not touched take the
 * newer value, the ones they changed stay, and a field both changed is a conflict to be decided by them.
 * `hold` is the field the cursor is in. Returns { data, conflicts, dirty }.
 */
function fichaSync(pid, hold = '') {
  const cur = ficha(pid)?.data || {};
  let d = U.fichaDrafts[pid] || { base: U.fichaBase[pid] || cur, data: U.fichaBase[pid] || cur };
  const open$ = new Set(strays(fichaVersions(pid)).map((x) => x.version.id));
  const gone = (d.folded || []).filter((id) => !open$.has(id));
  if (gone.length) d = unfold(d, gone, fichaVersions(pid), cur);   // someone else settled it meanwhile
  const m = merge3(d.base, d.data, cur, hold);
  U.fichaBase[pid] = m.base;
  // Versions folded into this form and not yet named by a saved one: saving is what records that they are settled,
  // so the form counts as changed until then, even when the person chose the text that was already there.
  const folded = (d.folded || []).filter((id) => open$.has(id));
  const from = Object.fromEntries(Object.entries(d.from || {}).filter(([, id]) => folded.includes(id)));
  const dirty = changedFields(m.base, m.data).length > 0 || folded.length > 0;
  const was = flat(U.fichaDrafts[pid]);
  if (dirty) U.fichaDrafts[pid] = { base: m.base, data: m.data, ...(folded.length ? { folded, from } : {}) }; else delete U.fichaDrafts[pid];
  if (flat(U.fichaDrafts[pid]) !== was) keepWriting();
  return { data: m.data, conflicts: m.conflicts, dirty };
}
actions.fichaSync = fichaSync;

/** While someone is typing in the form, the other fields still show what arrives; the one under the cursor never moves. */
function fichaLive(pid) {
  const form = $('ficha-form');
  if (!form) return;
  const at = document.activeElement;
  const hold = at && form.contains(at) ? at.name || '' : '';
  const st = fichaSync(pid, hold);
  for (const f of FICHA_FIELDS) {
    const el = form.elements[f.id];
    if (!el || el === at) continue;
    const v = st.data[f.id] == null ? '' : String(st.data[f.id]);
    if (String(el.value).trim() !== v) el.value = v;
  }
  // A field both have changed says so at once, under the field, without rebuilding anything the person is using.
  const cur = ficha(pid);
  for (const f of FICHA_FIELDS) {
    const c = st.conflicts.find((x) => x.field === f.id), box = $(`ficha-${f.id}-conflict`);
    if (box && (!c || box.firstElementChild?.nextElementSibling?.dataset.theirs !== c.theirs) && !box.contains(at)) box.remove();
    if (c && !$(`ficha-${f.id}-conflict`)) $('ficha-' + f.id)?.closest('.field')?.append(fichaConflict(f, c, pid, cur));
  }
  paintFichaState(pid, st.dirty);
}

function paintFichaState(pid, dirty) {
  dirty ||= FICHA_FIELDS.some((f) => f.type === 'text' && clipsOf(pid, 'ficha-' + f.id).length);
  const btn = $('ficha-save');
  if (btn) { if (dirty) btn.removeAttribute('aria-disabled'); else btn.setAttribute('aria-disabled', 'true'); }
  btn?.closest('.savebar')?.classList.toggle('dirty', dirty);
  const state = $('ficha-state');
  const f = ficha(pid);
  if (state) state.textContent = dirty ? 'Hay cambios sin guardar.' : f ? 'Sin cambios desde la última versión.' : 'Aún no se ha guardado.';
}

actions.fichaChanged = (pid, form) => {
  const data = readFichaForm(form);
  const base = U.fichaDrafts[pid]?.base || U.fichaBase[pid] || ficha(pid)?.data || {};
  const was = U.fichaDrafts[pid];
  const dirty = changedFields(base, data).length > 0 || !!was?.folded?.length;
  if (dirty) U.fichaDrafts[pid] = { base, data, ...(was?.folded?.length ? { folded: was.folded, from: was.from || {} } : {}) }; else delete U.fichaDrafts[pid];
  keepWriting();
  paintFichaState(pid, dirty);
};

/** One field that two people changed: the person says which text stays ('mine' is the one in the form). */
actions.settleFicha = (pid, field, choice) => {
  const form = $('ficha-form');
  if (form) actions.fichaChanged(pid, form);
  const d = U.fichaDrafts[pid];
  const theirs = ficha(pid)?.data || {};
  if (!d) return;
  const set = (o, v) => { if (v == null || String(v).trim() === '') delete o[field]; else o[field] = v; };
  if (choice === 'theirs') set(d.data, theirs[field]);
  if (choice === 'both') set(d.data, joinTexts(theirs[field], d.data[field]));
  set(d.base, theirs[field]);   // decided against this text: it is not asked about again
  if (choice !== 'mine' && d.from) delete d.from[field];   // the form no longer shows the other version's text as it was
  keepWriting();
  render(true);
  const label = FICHA_FIELDS.find((f) => f.id === field)?.label || '';
  snackbar((choice === 'theirs' ? `«${label}»: se queda el otro texto.` : choice === 'both' ? `«${label}»: se han juntado los dos textos. Revísalo.` : `«${label}»: se queda el texto de arriba.`) + ' Pulsa «Guardar ficha» para que quede así.');
  $('ficha-' + field)?.focus();
};

/** Versions saved at the same moment as the current one, whose changes are not in it, are folded into the form. */
function foldFicha(pid) {
  const list = strays(fichaVersions(pid));
  if (!list.length) return [];
  const cur = ficha(pid)?.data || {};
  // (a page with nothing of its own in the form starts from the latest version, whatever it showed before)
  const d = U.fichaDrafts[pid] || { base: cur, data: cur };
  const next = foldStrays(d, list);
  U.fichaDrafts[pid] = next; U.fichaBase[pid] = next.base;
  keepWriting();
  return next.folded.filter((id) => list.some((x) => x.version.id === id));
}
actions.foldFicha = foldFicha;

/**
 * After a version has been saved: if another one was saved at the same moment from the same older copy, neither
 * may lose what it changed. What does not collide is joined in a new version by itself; what does is asked.
 * Resolves 'joined', 'ask' or ''.
 */
async function healFicha(pid) {
  for (let round = 0; round < 3; round++) {
    await freshen();
    const folded = foldFicha(pid);
    if (!folded.length) return round ? 'joined' : '';
    const st = fichaSync(pid);
    if (st.conflicts.length) return 'ask';
    if (!st.dirty) return 'joined';
    await saveFicha(pid, st.data, [], [ficha(pid).id, ...folded], true);
    delete U.fichaDrafts[pid];
    keepWriting();
  }
  return 'joined';
}
const HEAL_COPY = {
  joined: ' Otra persona la guardó a la vez: se han unido los dos cambios.',
  ask: ' Otra persona la guardó a la vez y cambió lo mismo que tú: elige qué texto se queda en lo marcado y guarda otra vez.',
};

function checkFicha(form) {
  let firstBad = null;
  for (const field of FICHA_FIELDS) {
    const id = 'ficha-' + field.id;
    const el = form.elements[field.id];
    const raw = String(el?.value ?? '').trim();
    let message = '';
    if (field.type === 'number') {
      const n = num(raw);
      if (el?.validity?.badInput || (raw && n == null)) message = 'Escribe solo un número.';
      else if (n != null && (n < field.min || n > field.max)) message = `Tiene que estar entre ${field.min} y ${field.max} ${field.unit}.`;
    } else if (field.type === 'date' && raw) {
      if (raw > todayISO()) message = 'La fecha de nacimiento no puede ser futura.';
      else if (raw < '1900-01-01') message = 'Revisa el año de nacimiento.';
    }
    if (setInvalid(id, message)) firstBad ||= el;
  }
  return firstBad;
}

actions.saveFicha = async (pid, form) => {
  const btn = $('ficha-save');
  if (btn.dataset.saving) return;
  const bad = checkFicha(form);
  if (bad) { bad.focus(); return; }
  btn.dataset.saving = '1';
  const free = () => { delete btn.dataset.saving; setBusy(btn, false); };
  setBusy(btn, true, 'Guardando…');   // the form cannot change while it is being saved; a failure gives it back as it was
  try {
    actions.fichaChanged(pid, form);
    const typed = readFichaForm(form);
    // The latest version is read now, not taken from whatever this page last saw.
    await freshen();
    const folded = foldFicha(pid);
    const st = fichaSync(pid);
    if (st.conflicts.length) {
      free();
      render(true);
      snackbar(st.conflicts.length === 1 ? 'Otra persona ha cambiado el mismo apartado que tú. Elige qué texto se queda y guarda otra vez.' : `Otra persona ha cambiado ${st.conflicts.length} apartados que tú también has cambiado. Elige qué texto se queda en cada uno y guarda otra vez.`);
      document.querySelector('.ficha-conflict button')?.focus();
      return;
    }
    const waitingAudio = FICHA_FIELDS.some((f) => f.type === 'text' && clipsOf(pid, 'ficha-' + f.id).length);
    if (!st.dirty && !waitingAudio) {
      free();
      render(true);
      snackbar('No hay cambios que guardar.');
      return;
    }
    const data = st.data;
    // What was told with the voice for a field is kept with this version, which dates it.
    const audio = [];
    for (const f of FICHA_FIELDS) if (f.type === 'text') audio.push(...await saveClips(pid, 'ficha-' + f.id, 'f:' + f.id));
    const top = ficha(pid);
    await saveFicha(pid, data, audio, [...(top ? [top.id] : []), ...folded]);
    dropClips(pid, 'ficha-', audio);   // only the audios this version keeps stop waiting
    // Anything typed while it was saving stays as a draft of the next version.
    const live = $('ficha-form');
    const now = live ? readFichaForm(live) : typed;
    const meanwhile = changedFields(typed, now);
    U.fichaBase[pid] = data;
    if (meanwhile.length) U.fichaDrafts[pid] = { base: data, data: { ...data, ...Object.fromEntries(meanwhile.map((k) => [k, now[k] ?? ''])) } }; else delete U.fichaDrafts[pid];
    keepWriting();
    // Saved. Now: did anyone else save in the same instant, from the same older copy?
    let healed = '';
    try { healed = await healFicha(pid); } catch { /* it will be looked at again the next time the ficha is opened */ }
    try { await settleOwed(pid); } catch { /* idem: what an audio said and is not in its field yet is added on the next visit */ }
    free();
    const mute = audio.filter((c) => !c.auto && !c.typed).length;
    snackbar('Ficha guardada como versión nueva.' + (HEAL_COPY[healed] || '') + unheardNote(mute));
    render(true);
    if (healed === 'ask') document.querySelector('.ficha-conflict button')?.focus();
  } catch (e) {
    free();
    snackbar(e?.copy || writeErrorCopy(e));
  }
};
/** Said after saving something that keeps audios nobody has put into words. */
/** How many of these saved audios nobody has put into words. */
const muteIn = (audio) => (audio || []).filter((c) => !c.auto && !c.typed).length;
const unheardNote = (n) => (!n ? '' : n === 1 ? ' Queda 1 audio sin transcribir: está en el Resumen, con su botón.' : ` Quedan ${n} audios sin transcribir: están en el Resumen, cada uno con su botón.`);

// ---------- Saving entries ----------
const wrap = async (run) => { try { return await run(); } catch (e) { throw { copy: writeErrorCopy(e) }; } };

actions.saveSimple = async (pid, data, message) => {
  await wrap(() => addEntry({ pid, ...data }));
  // A measurement that cannot wait says so when it is saved too: nobody may read it for days.
  const m = data.kind === 'measure' ? alertForMeasure(data.metrics, { birth: ficha(pid)?.data?.birth }) : null;
  snackbar(data.kind === 'note' && !data.text ? UNHEARD_SAVED : message + (muteIn(data.audio) ? '.' + unheardNote(muteIn(data.audio)) : '') + (m ? (m.now ? '. Ese valor puede ser una urgencia: si la medida es correcta, llama al 112.' : '. Ese valor no es normal: repite la medida y, si sale parecido o te encuentras mal, llama al 112.') : '') + careful(data.text));
};

// ---------- Audio ----------
const UNHEARD_SAVED = 'Audio guardado sin transcribir. Ábrelo en el historial cuando quieras pasarlo a texto: hasta entonces Claude no puede tenerlo en cuenta.';
/** An audio told for a box that cannot keep it without text (a field of the ficha, an answer): it goes to the history. */
actions.saveVoiceNote = async (pid, audio, about, id) => {
  await wrap(() => addEntry({ pid, kind: 'note', text: '', date: todayISO(), prec: 'day', audio, about: String(about || '').slice(0, 120) }, id));
  snackbar(UNHEARD_SAVED);
};
/** Opens the audio screen on an audio that was saved without its text. The text is saved as a dated document of its own. */
/** The local day of a stored instant. */
const localDay = (at) => { const d = new Date(at); return Number.isNaN(+d) ? todayISO() : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
actions.transcribeEntry = (entryId, clipId) => {
  const e = entry(entryId);
  const clip = e?.audio.find((c) => c.id === clipId);
  if (!clip) return;
  const id = newDocId();   // one id for this try: saving it twice cannot make two
  openVoice({ pid: e.pid, key: 'late-' + clipId, label: entryTitle(e), clip, late: { save: async ({ text, auto }) => {
    // Its moment is read from what it says, when the entry did not have one.
    // («ayer» means the day before the audio was recorded, not the day before it was put into words)
    const g = e.date ? null : guessWhen(text, { birth: ficha(e.pid)?.data?.birth, ...(/^\d{4}-\d\d-\d\d/.test(clip.at || '') ? { today: localDay(clip.at) } : {}) });
    await wrap(() => addTranscript(entryId, e.pid, clipId, { text, auto, date: g?.date, prec: g?.prec }, id));
    // An answer to one of the ficha's questions: what it says belongs in that field of the ficha too.
    const field = clip.slot.startsWith('qa:ficha-') ? FICHA_FIELDS.find((f) => f.type === 'text' && f.id === clip.slot.slice(9)) : null;
    // (the answer itself is saved by now; the ficha is a second write, and if it fails it is said, and it is done
    // again by itself the next time the ficha is opened or saved)
    let ficha$ = '';
    if (field) { try { const left = await settleOwed(e.pid); ficha$ = left.length ? ` No cabía en «${field.label}» de la ficha: está guardado con la respuesta, y Claude lo lee igual.` : ` También se ha añadido a «${field.label}», en la ficha.`; } catch { ficha$ = ` No se ha podido añadir a «${field.label}» de la ficha ahora: se añadirá sola al abrir la ficha.`; } }
    if (e.kind === 'symptom') afterSave(e.pid, { trigger: 'symptom', entryId, said: text }, 'Texto guardado');
    else snackbar('Texto guardado junto al audio.' + ficha$ + careful(text));
  } } });
};

/**
 * The same for an audio kept anywhere else: with a version of the ficha, inside an aclaración, with a question.
 * Its text is a dated document of its own too, and goes where the audio was told: into that field of the ficha (as a
 * new version, over the latest), as one more aclaración of the entry, or after the question.
 */
/** Adds a text to one field of the LATEST ficha, as a new version. Nothing that is there is replaced. */
/**
 * Writes into the LATEST ficha what its audios said and is not there yet (see fichaOwed), as a new version that names
 * each transcript it takes in. It can be run any number of times: what is in is never added again. A text that does
 * not fit in its field is never cut: it stays owed (Claude and the report still read it whole) and is returned.
 */
async function settleOwed(pid) {
  await freshen();
  const owed = fichaOwed(pid);
  if (!owed.length) return [];
  const top = ficha(pid), data = { ...(top?.data || {}) };
  const took = [], left = [];
  for (const t of owed) {
    const joined = joinTexts(data[t.field], t.text);
    if (joined.length > FICHA_TEXT_MAX) { left.push(t); continue; }
    data[t.field] = joined; took.push(t.id);
  }
  if (took.length) await saveFicha(pid, data, [], [...(top ? [top.id] : []), ...took]);
  await healFicha(pid).catch(() => {});   // (someone saving at the same instant is looked at again whenever the ficha opens)
  return left;
}
actions.settleOwed = (pid) => settleOwed(pid);
// On opening the ficha, what an earlier try left half done is finished quietly (at most one try every half minute).
const owedAt = new Map();
actions.owedSoon = (pid) => {
  if (!fichaOwed(pid).length || Date.now() - (owedAt.get(pid) || 0) < 30000) return;
  owedAt.set(pid, Date.now());
  settleOwed(pid).then((left) => { if (!left.length) snackbar('Se ha añadido a la ficha lo que decía un audio transcrito antes.'); render(); }, () => {});
};
const FICHA_TEXT_MAX = 3000;
/** How much more text fits in a field of the latest ficha (a new line is counted when there is text already). */
const fichaRoom = (pid, fieldId) => { const now = String(fichaWhole(pid)?.data?.[fieldId] || '').trim(); return FICHA_TEXT_MAX - now.length - (now ? 1 : 0); };
/**
 * A question told with an audio and put into words afterwards. While nobody has answered it, Claude will read it with
 * the question. If a valoración already answered without having heard it, the text becomes a new question of its own,
 * so it is answered (and it is never asked twice for the same audio).
 */
async function askAgain(doc, coll, clipId, text, rid) {
  const stillOpen = coll === 'requests' && openRequests(doc.pid).some((r) => r.id === doc.id);
  if (stillOpen) { snackbar('Texto guardado. Claude lo leerá con tu pregunta.' + careful(text)); if (!later()) processPending(); return; }
  const again = S.requests.some((r) => r.pid === doc.pid && r.fromClip === clipId);
  if (!again) {
    try { await addRequest(doc.pid, text, [], rid, { fromClip: clipId }); } catch (e) { throw { copy: `El texto del audio ya está guardado, pero no se ha podido dejar la pregunta para Claude (${String(writeErrorCopy(e)).replace(/\.$/, '')}). Pulsa otra vez: solo se repite lo que falta.` }; }
  }
  snackbar(`Texto guardado. Claude ya había contestado sin oírlo: queda pedida una valoración nueva con esta pregunta${later() ? `, que hará ${laterText()}` : ''}.` + careful(text));
  render(true);
  if (!later()) processPending();
}
actions.transcribeClip = (coll, docId, clipId) => {
  if (coll === 'entries') { actions.transcribeEntry(docId, clipId); return; }
  const doc = (S[coll] || []).find((d) => d.id === docId);
  const clip = doc?.audio?.find((c) => c.id === clipId);
  if (!clip) return;
  const id = newDocId(), rid = newDocId();   // one id for this try: saving it twice cannot make two
  let kept = null;
  const field = coll === 'fichas' ? FICHA_FIELDS.find((f) => 'f:' + f.id === clip.slot) : null;
  const label = field ? `Ficha: ${field.label}` : coll === 'addenda' ? 'Aclaración' : 'Pregunta para la valoración';
  openVoice({ pid: doc.pid, key: 'late-' + clipId, label, clip, late: { ...(field ? { room: () => fichaRoom(doc.pid, field.id) } : {}), save: async ({ text, auto }) => {
    // Once the words are saved they are what stays (nothing is ever rewritten); a second press only finishes the rest.
    const changed = kept && kept.text !== text ? ' Se ha quedado el texto del primer intento: si quieres cambiar algo, añádelo como aclaración.' : '';
    if (kept) ({ text, auto } = kept);
    await wrap(() => addTranscript(coll === 'addenda' ? doc.entryId : docId, doc.pid, clipId, { text, auto, ...(coll === 'addenda' ? { host: docId } : {}) }, id));
    kept = { text, auto };
    if (field) {
      // Two writes. If the second one fails, the dialog stays and says so; pressing again repeats only what is missing.
      let left = [];
      try { left = await settleOwed(doc.pid); } catch (e) { throw { copy: `El texto del audio ya está guardado, pero no se ha podido añadir a «${field.label}» de la ficha (${String(e?.copy || writeErrorCopy(e)).replace(/\.$/, '')}). Pulsa otra vez: solo se repite lo que falta.` }; }
      snackbar((left.length ? `Texto guardado junto al audio. No cabía en «${field.label}» de la ficha: Claude y el informe lo leen igual.` : `Texto guardado y añadido a «${field.label}», en la ficha.`) + changed + careful(text));
    } else if (coll === 'requests' || coll === 'analyses') { await askAgain(doc, coll, clipId, text, rid); }
    else snackbar(coll === 'addenda' ? 'Texto guardado como una aclaración más.' : 'Texto guardado junto al audio.');
  } } });
};

actions.saveSymptom = async (pid, data) => {
  const id = await wrap(() => addEntry({ pid, kind: 'symptom', ...data }));
  // Only an audio, without its text: there is nothing for Claude to value yet.
  if (!data.text) { snackbar(UNHEARD_SAVED); return; }
  afterSave(pid, { trigger: 'symptom', entryId: id, said: data.text }, 'Síntomas guardados', unheardNote(muteIn(data.audio)));
};

actions.saveAnswers = async (pid, analysisId, qa, audio = []) => {
  const id = await wrap(() => addEntry({ pid, kind: 'answers', analysisId, qa, date: todayISO(), ...(audio.length ? { audio } : {}) }));
  afterSave(pid, { trigger: 'answers', entryId: id, said: qa.map((x) => x.a).join('. ') }, 'Respuestas guardadas', unheardNote(muteIn(audio)));
};

actions.savePni = async (pid, pni) => {
  const id = await wrap(() => addEntry({ pid, kind: 'pni', pni, date: todayISO() }));
  if (pni.complete && later()) return;   // the questionnaire's own last screen says it
  if (pni.complete) afterSave(pid, { trigger: 'pni', entryId: id }, 'Cuestionario PNI guardado');
  else snackbar('Guardado a medias. Cuando lo abras, sigues donde estabas.');
};

// What was told to the assistant is one entry; answers that fill an empty field of the ficha also make a new version of it.
actions.saveInterview = async (pid, qa, fill, audio = [], fields = {}) => {
  const id = await wrap(() => addEntry({ pid, kind: 'interview', qa, date: todayISO(), ...(audio.length ? { audio } : {}) }));
  let note = '';
  if (Object.values(fill).some(Boolean)) {
    try {
      // The ficha as it is now in the notebook, not as this page last saw it: someone may have filled it meanwhile.
      await freshen();
      const top = ficha(pid);
      const now = top?.data || {};
      const add = Object.fromEntries(Object.entries(fill).filter(([k, v]) => v && !String(now[k] ?? '').trim()));
      if (Object.keys(add).length) {
        // An answer told with the voice that fills a field of the ficha takes its audio there too.
        const told = audio.flatMap((c) => { const f = fields[c.slot.slice(3)]; return f && add[f] && (c.auto || c.typed) ? [{ ...c, slot: 'f:' + f }] : []; });   // one without words stays with the conversation only: it is one audio, not two
        await saveFicha(pid, { ...now, ...add }, told, top ? [top.id] : []);
        await healFicha(pid).catch(() => {});
        note = ' y la ficha completada';
      }
    } catch { note = ' (la ficha no se ha podido completar: tus respuestas sí están guardadas)'; }
  }
  const mute = audio.filter((c) => !c.auto && !c.typed).length;
  afterSave(pid, { trigger: 'interview', entryId: id, said: qa.filter((x) => !x.id?.startsWith('ficha-')).map((x) => x.a).join('. ') }, `Conversación guardada${note}`, unheardNote(mute));
};

/** Added to «guardado» when what was saved sounds like an emergency: nobody may read it for days. */
function careful(text) {
  const a = alertFor(text);
  return a ? ` Si está pasando ahora, no esperes: llama al ${a.tel}.` : '';
}

function afterSave(pid, opts, message, tail = '') {
  if (later()) { snackbar(`${message}. Claude lo valorará ${laterText()}.${tail}${careful(opts.said)}`); return; }
  if (!S.sample) { snackbar(`${message}. Claude no está disponible en esta vista, así que no hay valoración.${tail}`); return; }
  if (tail) snackbar(`${message}.${tail}`);
  request({ type: 'analysis', pid, opts, auto: true });
}

function uploadCopy(e) {
  if (e?.code === 'unsupported_type') return 'Ese tipo de archivo no se puede guardar aquí. Usa JPG, PNG o PDF.';
  if (e?.code === 'too_large') return 'El archivo pesa demasiado. Súbelo en partes o con menos resolución.';
  if (e?.code === 'quota_or_state') return 'El cuaderno no admite más archivos ahora mismo: se ha llenado su espacio.';
  if (e?.code === 'rate_limited') return 'Demasiadas subidas seguidas. Espera un momento y vuelve a intentarlo.';
  return 'No se ha podido subir el archivo. Comprueba tu conexión y vuelve a intentarlo: lo ya subido no se repite.';
}

// `state` belongs to the dialog: a second attempt reuses the pages already prepared and uploaded.
actions.saveFile = async (pid, { files, docType, date, note, audio = [] }, progress, state) => {
  if (!S.assets) throw { copy: 'Solo quien edita el cuaderno puede subir archivos.' };
  if (!state.prepared) {
    try { state.prepared = await prepareFiles(files, progress); } catch (e) {
      throw { copy: e?.code === 'pdf' ? `No se ha podido abrir el PDF «${e.name}». Si tiene contraseña, quítasela o sube fotos de sus páginas.` : `No se ha podido abrir «${e?.name || 'el archivo'}». Prueba con JPG, PNG o PDF.` };
    }
    state.refs = [];
  }
  const { prepared, refs } = state;
  for (let i = refs.length; i < prepared.pages.length; i++) {
    const page = prepared.pages[i];
    progress(`Subiendo ${i + 1} de ${prepared.pages.length}…`);
    try {
      const up = await S.assets.upload(page.blob, { type: 'image/jpeg' });
      rememberAsset(up.id, up.url);
      refs.push({ id: up.id, w: page.w, h: page.h, name: page.name });
    } catch (e) { throw { copy: uploadCopy(e) }; }
  }
  progress('Guardando…');
  const id = await wrap(() => addEntry({
    pid, kind: 'file', docType, note, date: date || todayISO(), dateSource: date ? 'persona' : 'subida',
    files: refs, pdfText: prepared.text, omitted: prepared.skippedPages || 0, reading: { status: 'pending' }, ...(audio.length ? { audio } : {}),
  }));
  const left = prepared.skippedPages ? ` Caben ${MAX_PAGES} páginas por entrada: las ${prepared.skippedPages} últimas no se han guardado. Si las necesitas, guárdalas como un PDF aparte o hazles foto y súbelas en otra entrada.` : '';
  if (later()) { snackbar(`Archivo guardado. Claude lo leerá y lo valorará ${laterText()}.${left}`); return; }
  if (!S.sample) { snackbar(`Archivo guardado. Claude no está disponible en esta vista: podrás pedir que lo lea más adelante.${left}`); return; }
  if (left) snackbar(`Archivo guardado.${left}`);
  request({ type: 'reading', pid, entryId: id, pages: prepared.pages, pdfText: prepared.text, auto: true }, !!left);
};

actions.readEntry = (id) => {
  const e = entry(id);
  if (!e || !S.sample) return;
  // The entry stays open (it shows «Claude lo está leyendo ahora»), so nothing typed in it is lost.
  request({ type: 'reading', pid: e.pid, entryId: id, pages: null, pdfText: e.pdfText || '', auto: true, stay: true });
};

// ---------- Jobs: anything that waits on Claude, one at a time ----------
// What is saved while Claude is busy is never dropped: it waits its turn.
function request(task, quiet) {
  if (busy()) {
    if (!task.auto && !U.job.hush) return;   // a second press on «Pedir valoración» while one is under way
    if (U.queue.some((q) => q.type === 'reading' && q.entryId && q.entryId === task.entryId) || (U.job.entryId && U.job.entryId === task.entryId && task.type === 'reading')) return;
    // One valoración per person covers everything saved before it runs.
    if (task.type === 'analysis') {
      for (const q of U.queue) if (q.type === 'analysis' && q.pid === task.pid && !q.opts?.question) owe(q.pid, q.opts);
      U.queue = U.queue.filter((q) => !(q.type === 'analysis' && q.pid === task.pid && !q.opts?.question));
    }
    U.queue.push(task);
    if (!quiet) snackbar('Guardado. Claude lo valorará en cuanto termine lo que tiene entre manos.');
    renderJobBar();
    return;
  }
  U.job = null;
  if (task.auto && !task.stay && (U.view !== 'resumen' || U.pid !== task.pid)) { actions.selectPerson(task.pid); actions.navigate('resumen'); }
  run(task);
}

function run(task) {
  if (task.type === 'reading') runReading(task); else if (task.type === 'tests') runTests(task); else runAnalysis(task);
}

async function runTests(task) {
  const job = startJob({ pid: task.pid, task, title: task.analysis ? 'Guardando la valoración' : 'Guardando las pruebas sugeridas', aiStep: -1, steps: [task.analysis ? 'Guardando la valoración y sus pruebas' : 'Guardando las pruebas sugeridas'] });
  try {
    if (task.analysis) { await addAnalysis(task.analysis, task.aid); task.analysis = null; }
    await addTests(task.pid, task.aid, task.pruebas);
    if (!job.hush) snackbar('Valoración guardada');
    endJob(job);
  } catch (e) { endJob(job, { copy: writeErrorCopy(e) }); }
}

// A valoración that gave way to a later task of the same person is owed until one is saved.
function owe(pid, opts) {
  const list = (U.owed[pid] ||= []);
  const item = { trigger: opts?.trigger || 'manual', entryId: opts?.entryId || null };
  if (!list.some((x) => x.trigger === item.trigger && x.entryId === item.entryId)) list.push(item);
}
// Takes what is owed for this person into the valoración about to run.
function settle(pid, opts) {
  const owed = (U.owed[pid] || []).filter((x) => !(x.trigger === opts.trigger && x.entryId === (opts.entryId || null)));
  delete U.owed[pid];
  return owed.length ? { ...opts, also: [...(opts.also || []), ...owed] } : opts;
}
// If nothing of theirs is left to bring it (it failed or was stopped), the owed valoración is queued by itself.
function flushOwed() {
  for (const [pid, list] of Object.entries(U.owed)) {
    if (!list.length || U.queue.some((q) => q.pid === pid)) continue;
    const [first] = list;
    U.queue.push({ type: 'analysis', pid, opts: { trigger: first.trigger, entryId: first.entryId }, auto: true });
  }
}

function next() {
  flushOwed();
  const task = U.queue.shift();
  if (task) { run(task); return; }
  // Errors met while other things were waiting are shown, one by one, once nothing is left to do.
  U.job = U.failed.shift() || null;
  render();
  summarizeBatch();
}

// After a run of several automatic valoraciones, one notice says them all, the most urgent first.
const URGENT_ORDER = ['urgente', 'pronto', 'rutina', 'ninguna'];
function summarizeBatch() {
  const done = U.batch;
  U.batch = [];
  if (done.length < 2) return;
  done.sort((a, b) => URGENT_ORDER.indexOf(a.urgencia) - URGENT_ORDER.indexOf(b.urgencia));
  // A long list does not fit a passing notice: it stays at the top of the Resumen until it is closed.
  U.batchNotice = { count: done.length, items: done.map((d) => ({ pid: d.pid, urgencia: d.urgencia })) };
  snackbar(`Claude ha hecho ${done.length} valoraciones: las tienes arriba del Resumen.`);
  render(true);
}

function startJob(job) {
  U.job = { at: 0, error: null, note: '', ctl: new AbortController(), hush: hidden(job.pid), ...job };
  render();
  return U.job;
}

function endJob(job, e) {
  if (U.job !== job) return;
  if (e && (job.ctl.signal.aborted || e.code === 'cancelled')) {
    snackbar(job.entryId && entry(job.entryId)?.reading?.status !== 'done'
      ? 'Parado. El archivo queda guardado sin leer: puedes pedir que lo lea desde el historial.'
      : 'Parado. Lo anotado sigue guardado; pide la valoración cuando quieras.');
    e = null;
  }
  if (!e) { U.job = null; next(); return; }
  job.error = e.copy || aiErrorCopy(e);
  if (e.code === 'no_reader') job.task = null;   // trying again here cannot help
  // The rest of the queue does not wait for this error to be acknowledged.
  flushOwed();
  if (U.queue.length) { U.failed.push(job); U.job = null; next(); return; }
  render();
}

const step = (job, i, note = '') => { job.at = i; job.note = note; renderJobBar(); };

// ---------- Turns: the notebook may be open on two devices; each piece of automatic work is done once ----------
// A turn is held by one job (not by the whole tab), lasts 3 minutes and is renewed every minute while the job runs:
// a notebook closed half way frees its work within 3 minutes, and the other one then takes it up.
const TAB = Math.random().toString(36).slice(2) + Date.now().toString(36);
let turnNo = 0;
const held = new Map();   // key → { holder, timer }
async function takeTurn(key) {
  if (S.mode !== 'owner' || !S.source?.claim) return true;
  const holder = `${TAB}:${++turnNo}`;
  let ok;
  try { ok = await S.source.claim(key, holder); } catch { return true; }   // without the claims table, work as before
  if (!ok) { otherNotebook(key); return false; }
  const timer = setInterval(() => { S.source.claim(key, holder).catch(() => {}); }, 60000);
  held.set(key, { holder, timer });
  return true;
}
function dropTurn(key) {
  const h = held.get(key);
  if (!h) return;
  held.delete(key);
  clearInterval(h.timer);
  S.source?.release?.(key, h.holder).catch(() => {});
}
const fresher = () => S.db?.refresh?.().catch(() => {});

// Another open notebook is doing this. If it finishes, there is nothing left to do here; if it was closed half way,
// its turn lapses and this notebook takes the work up by itself.
let toldOther = false;
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.mode === 'owner') schedule(); });
function otherNotebook(key) {
  for (const k of [...handled]) if (k === key || k.startsWith(key + ':')) handled.delete(k);
  // Looked at again every half minute (and on coming back to the page) until it is done there or taken up here.
  setTimeout(schedule, 30000);
  if (!toldOther) { toldOther = true; snackbar('Tu cuaderno está abierto en otro sitio y allí se está haciendo parte del trabajo. Si se cierra, este lo retomará solo.'); }
}

async function runReading(task) {
  // The job is taken at once, before any wait: nothing else starts meanwhile (a valoración never runs before the reading).
  const job = startJob({
    pid: task.pid, entryId: task.entryId, task, title: 'Leyendo el archivo', aiStep: 0,
    steps: ['Claude lee el documento', 'Guardando lo leído', 'Claude valora', 'Guardando la valoración'],
  });
  // Another open notebook may already be reading it: then this one leaves it.
  if (task.auto && S.mode === 'owner') {
    const key = 'r:' + task.entryId;
    if (!(await takeTurn(key))) { readingElsewhere.add(task.entryId); endJob(job); return; }
    readingElsewhere.delete(task.entryId);
    await fresher();
    if (entry(task.entryId)?.reading?.status !== 'pending') { dropTurn(key); endJob(job); return; }
    task.turn = key;
  }
  try { await readingJob(task, job); } finally { if (task.turn) dropTurn(task.turn); }
}

async function readingJob(task, job) {
  const { pid, entryId } = task;
  try {
    const e = entry(entryId);
    const ready = task.pages || await storedBlobs(e?.files || [], (id) => S.assets.get(id)).catch(async (err) => {
      if (err?.code === 'not_found' || err?.code === 'not_image') {
        // Its pages are not in the database: it is marked, so it is not tried again on every opening.
        await updateEntry(entryId, { reading: { status: 'missing' } }).catch(() => {});
        job.task = null;
        throw { copy: 'Las páginas de este archivo no están guardadas, así que no se puede leer. Si lo tienes, súbelo otra vez.' };
      }
      throw { copy: 'No se han podido recuperar las páginas guardadas. Vuelve a intentarlo.' };
    });
    const reading = await readDocument({ docType: e?.docType, note: e?.note, pages: ready, pdfText: task.pdfText, omitted: e?.omitted || 0 }, job.ctl.signal,
      (i, n) => { if (n > 1) step(job, 0, `Parte ${i} de ${n}`); });
    step(job, 1);
    const patch = { reading };
    if (reading.fecha && entry(entryId)?.dateSource === 'subida') { patch.date = reading.fecha; patch.dateSource = 'documento'; }
    await updateEntry(entryId, patch).catch((err) => { throw { copy: writeErrorCopy(err) }; });
    // If more of this person's things are waiting, the last of them brings the valoración for all.
    if (U.queue.some((q) => q.pid === pid)) { owe(pid, { trigger: 'file', entryId }); endJob(job); return; }
    step(job, 2);
    job.aiStep = 2;
    job.title = 'Preparando la valoración';
    const opts = settle(pid, { trigger: 'file', entryId });
    job.task = { type: 'analysis', pid, opts, auto: true };
    await assess(job, pid, opts, 3);
    endJob(job);
  } catch (e) { endJob(job, e); }
}
// Files another open notebook is reading right now.
const readingElsewhere = new Set();
// A valoración waits while a file of the person is about to be read, here or in another open notebook: the reading
// brings the valoración, with what was read in it. A file nobody is reading (it failed, or cannot be read here) holds nothing back.
const waitsForReading = (pid, self) => U.queue.some((q) => q.type === 'reading' && q.pid === pid)
  || (busy() && U.job !== self && U.job.pid === pid && !!U.job.entryId)   // a reading job, which values when it has read
  || pendingFor(pid).unread.some((e) => readingElsewhere.has(e.id));

async function runAnalysis(task) {
  const { pid } = task;
  // One valoración per person: an automatic one gives way to anything of theirs still waiting, which brings it
  // (or, if that fails or is stopped, the owed valoración is queued again by itself).
  if (task.auto && !task.opts?.question && U.queue.some((q) => q.pid === pid)) { owe(pid, task.opts); next(); return; }
  const opts = settle(pid, task.opts || { trigger: 'manual' });
  task.opts = opts;
  const job = startJob({
    pid, task, title: 'Preparando la valoración', aiStep: 0,
    steps: ['Claude lee la ficha y el historial', 'Guardando la valoración'],
  });
  try { await assess(job, pid, opts, 1); endJob(job); } catch (e) { endJob(job, e); }
}

async function assess(job, pid, opts, saveStep) {
  const auto = !!job.task?.auto && S.mode === 'owner';
  const turn = 'a:' + pid;
  if (auto) {
    // Only one open notebook values a person at a time; the other finds it done and leaves it.
    if (!(await takeTurn(turn))) return false;
    await fresher();
    const { fresh, requests: open } = pendingFor(pid);
    if ((!fresh.length && !open.length && !opts.question) || waitsForReading(pid, job)) { dropTurn(turn); return false; }
  }
  try { return await assessNow(job, pid, opts, saveStep); } finally { if (auto) dropTurn(turn); }
}

// Why a save failed, without repeating «no se ha podido guardar» inside a sentence that already says so.
// The sentence around it already says to try again, so the reason does not say it a second time.
const reasonOf = (e) => writeErrorCopy(e).replace(/^No se ha podido (?:guardar|confirmar que se haya guardado)\.\s*/, '').replace(/: no se guardará dos veces\./, '.').replace(/No se ha guardado nada\.?/, '')
  .replace(/ y vuelve a intentarlo\./gi, '.').replace(/Vuelve a intentarlo[;.]\s*(.)/gi, (_, c) => c.toUpperCase())
  .trim().replace(/^./, (c) => c.toUpperCase());

async function assessNow(job, pid, opts, saveStep) {
  // Requests from the family's page are answered by the next valoración of that person, with their questions in it.
  // Each question is kept to a sensible length, so no request can make the valoración too big to save.
  // No question is ever cut or dropped: the oldest go first, each one whole and numbered; those that do not fit in
  // this valoración stay open and are answered by the next one.
  const waiting = openRequests(pid).slice().reverse();
  const requests = [];
  let room = QUESTIONS_MAX - (opts.question || '').trim().length;
  for (const r of waiting) { const n = (r.question || '').trim().length; if (requests.length && n > room) break; requests.push(r); room -= n; }
  const asked = [...new Set([opts.question, ...requests.map((r) => r.question)].map((q) => (q || '').trim()).filter(Boolean))];
  const question = asked.length > 1 ? asked.map((q, i) => `${i + 1}. ${q}`).join('\n') : asked[0] || '';
  // What this valoración has seen: every entry of the person in the prompt. Anything not in it (saved meanwhile by
  // someone else) is still new afterwards, whatever the clocks say.
  const entryIds = entriesOf(pid).filter((e) => !unheard(e)).flatMap(seenIds);
  // Who asked, so the valoración can say «Pregunta de Marta».
  const askedBy = [...new Set(requests.filter((r) => r.question).map((r) => byText(r)).filter(Boolean))].join(', ');
  // The audios of the questions it answers, to hear them next to the answer (each stays with its own question too).
  const audio = [...(opts.audio || []), ...requests.flatMap((r) => r.audio || [])].slice(0, 120);
  const result = await analyze(pid, { ...opts, question, audio }, job.ctl.signal);
  step(job, saveStep);
  const aid = newDocId();
  const analysis = { pid, trigger: opts.trigger, entryId: opts.entryId || null, question, askedBy, requestIds: requests.map((r) => r.id), entryIds, result, ...(audio.length ? { audio } : {}) };
  try {
    await addAnalysis(analysis, aid);
  } catch (e) {
    // Claude's answer is kept: trying again only saves it (with the same id, so never twice), without asking again.
    job.task = { type: 'tests', pid, aid, analysis, pruebas: result.pruebas, auto: job.task?.auto };
    job.title = 'Guardando la valoración';
    throw { copy: `Claude ya ha respondido, pero no se ha podido guardar. ${reasonOf(e)} Vuelve a intentarlo: no hará falta preguntarle otra vez.` };
  }
  try {
    await addTests(pid, aid, result.pruebas);
  } catch (e) {
    // The valoración is saved; trying again only saves its tests (Claude is not asked twice).
    job.task = { type: 'tests', pid, aid, pruebas: result.pruebas, auto: job.task?.auto };
    job.title = 'Guardando las pruebas sugeridas';
    throw { copy: `La valoración está guardada, pero no sus pruebas sugeridas. ${reasonOf(e)} Vuelve a intentarlo para guardarlas.` };
  }
  // Only the question that was answered is cleared; one typed meanwhile stays.
  if (opts.question && drafts.get(pid, 'ask-q').trim() === opts.question) {
    drafts.set(pid, 'ask-q', '');
    dropClips(pid, 'ask-q', opts.audio || []);
    const box = $('ask-q');
    if (box && box.value.trim() === opts.question) box.value = '';
  }
  const u = URGENCY[result.urgencia];
  // A notebook that is not shared with whoever runs this one: it is valued, and nothing of the result is told here.
  if (hidden(pid)) return;
  if (job.task?.auto) U.batch.push({ pid, urgencia: result.urgencia });
  const here = U.view === 'resumen' && U.pid === pid;
  const who = profilesSorted().length > 1 ? ` de ${profile(pid)?.name || ''}` : '';
  snackbar(`Valoración${who} lista: ${u.short.toLowerCase()}`, here ? null : { label: 'Ver', run: () => {
    // A dialog with something typed asks first; then «Ver» does nothing until it is closed.
    for (const d of [...document.querySelectorAll('dialog.dlg[open]')].reverse()) { d.requestClose?.(); if (d.open) return; }
    actions.selectPerson(pid); actions.navigate('resumen');
  } });
}

let startedAt = 0;
let asking = false;
actions.requestAnalysis = async (pid, question) => {
  if (later()) {
    // On the family's page a valoración is asked for; the Claude notebook writes it when it is next opened.
    if (asking) return;
    asking = true;
    const send = $('ask-send');
    setBusy(send, true, 'Enviando…');   // the question cannot change while it is on its way
    try {
      const audio = question ? await saveClips(pid, 'ask-q', 'q') : [];
      await addRequest(pid, question || '', audio);
      dropClips(pid, 'ask-q', audio);
      if (question && drafts.get(pid, 'ask-q').trim() === question) { drafts.set(pid, 'ask-q', ''); const box = $('ask-q'); if (box && box.value.trim() === question) box.value = ''; }
      snackbar(`Valoración pedida. Claude la hará ${laterText()}.${unheardNote(muteIn(audio))}${careful(question)}`);
      render(true);
    } catch (e) { snackbar(e?.copy || writeErrorCopy(e)); } finally { asking = false; setBusy(send, false); }
    return;
  }
  if (!S.sample) return;
  if (working()) {
    // A double click is ignored; a later press is answered.
    if (Date.now() - startedAt > 800) snackbar('Claude ya está trabajando. Cuando termine podrás pedir otra valoración.');
    return;
  }
  startedAt = Date.now();
  // A question asked with the voice keeps its audio with the valoración that answers it.
  let audio = [];
  try { if (question) audio = await saveClips(pid, 'ask-q', 'q'); } catch (e) { snackbar(e?.copy || writeErrorCopy(e)); return; }
  request({ type: 'analysis', pid, opts: { trigger: 'manual', question, audio }, auto: false });
};
actions.cancelJob = () => { U.job?.ctl.abort(); };
actions.dismissJob = () => { U.job = null; next(); };
actions.retryJob = () => { const task = U.job?.task; U.job = null; if (task) run(task); else next(); };

// ---------- What is still unsaved on this device ----------
const FORMS = [
  ['sym-', 'Unos síntomas', () => actions.openAdd('symptom')],
  ['note-', 'Una nota', () => actions.openAdd('note')],
  ['voz-', 'Algo contado con un audio', () => actions.openAdd('voice')],
  ['mea-', 'Una medición', () => actions.openAdd('measure')],
  ['file-', 'La nota de un documento', () => actions.openAdd('file')],
  ['ask-q', 'Una pregunta para la valoración', () => actions.navigate('valoraciones')],
  ['rev-late-', 'El texto de un audio ya guardado, sin terminar de guardar', () => actions.navigate('resumen')],
  ['ans-', 'Respuestas a las preguntas de Claude', (rest) => actions.openAnswers(rest.split('-')[0])],
  ['add-', 'Una aclaración', (rest) => actions.openEntry(rest)],
  ['chat', 'Una conversación con el asistente', (rest, pid) => actions.openAssistant(pid)],
  ['ficha', 'Cambios en la ficha', () => actions.navigate('ficha')],
  ['pni', 'El cuestionario PNI', (rest, pid) => actions.openPni(pid)],
];
/**
 * Everything written or recorded on this device that has not been saved: [{ pid, label, detail, open }].
 * The Resumen shows it (a reload or a closed form must not hide it), and «Salir» asks before wiping it.
 */
function unsaved() {
  const found = new Map();   // «pid|form» → { pid, form, rest, texts, audios }
  const add = (pid, key, what, n = 1) => {
    const f = FORMS.find(([prefix]) => key.startsWith(prefix));
    if (!f || !profile(pid)) return;
    const k = pid + '|' + f[0] + (f[0] === 'ans-' || f[0] === 'add-' ? key.slice(4).split('-')[0] : '');
    const item = found.get(k) || { pid, form: f, rest: key.slice(f[0].length), texts: 0, audios: 0 };
    item[what] += n;
    found.set(k, item);
  };
  for (const [k, v] of Object.entries(U.drafts)) if (String(v || '').trim()) add(k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1), 'texts');
  for (const pid of Object.keys(U.fichaDrafts)) add(pid, 'ficha', 'texts');
  for (const w of waitingClips()) if (!w.key.startsWith('late-')) add(w.pid, w.key, 'audios', w.clips.length);
  for (const p of S.profiles) {
    if (sess.get('chat.' + p.id)?.qa?.length) add(p.id, 'chat', 'texts');
    if (Object.keys(sess.get('pni.' + p.id)?.answers || {}).length) add(p.id, 'pni', 'texts');
  }
  // (what was begun in a notebook this account no longer sees cannot be saved there: it can be copied from here)
  const away = new Set([...Object.keys(U.drafts).map((k) => k.slice(0, k.indexOf('|'))), ...Object.keys(U.fichaDrafts), ...waitingClips().map((w) => w.pid), ...sess.keys('chat.'), ...sess.keys('pni.')].filter((id) => id && unseen(id)));
  const left = leftIn(away);
  const gone = left.text || left.clips.length ? [{
    pid: '', label: 'Algo de un cuaderno que ya no ves', detail: [left.clips.length ? (left.clips.length === 1 ? '1 audio' : `${left.clips.length} audios`) : '', left.text ? 'texto escrito' : ''].filter(Boolean).join(' y '),
    open: () => openLostText({ said: 'Es de un cuaderno que ya no se comparte contigo.', ...left, forget: () => forgetIn(away) }),
  }] : [];
  return [...[...found.values()].filter((x) => S.status !== 'ready' || S.profiles.some((p) => p.id === x.pid)).map((x) => ({
    pid: x.pid, label: x.form[1],
    detail: [x.audios ? (x.audios === 1 ? '1 audio' : `${x.audios} audios`) : '', x.texts ? 'texto escrito' : ''].filter(Boolean).join(' y '),
    open: () => { if (U.pid !== x.pid) actions.selectPerson(x.pid); x.form[2](x.rest, x.pid); },
  })), ...gone];
}
actions.unsaved = unsaved;

// ---------- Report for the doctor ----------
// Built in informe.js from everything the person has; here it is only gathered.
/** Every question this person's family has put to Claude, newest first, with what an audio of it said. */
function askedOf(pid) {
  const open = new Set(openRequests(pid).map((r) => r.id));
  const inRequests = new Set(requestsOf(pid).map((r) => r.question.trim()).filter(Boolean));
  const fromOwner = analysesOf(pid).filter((a) => a.trigger === 'manual' && (a.question || '').trim() && !a.requestIds?.length && !inRequests.has(a.question.trim())).map((a) => ({ id: a.id, at: a.createdAt, text: a.question, open: false }));
  return [...requestsOf(pid).map((r) => ({ id: r.id, at: r.createdAt, text: r.question, open: open.has(r.id) })), ...fromOwner].sort((x, y) => (y.at || '').localeCompare(x.at || ''));
}
const reportOf = (pid) => buildReport({
  name: profile(pid).name, today: todayISO(), ficha: fichaWhole(pid), entries: entriesOf(pid), addendaOf, unheard: unheardClips(pid), asked: askedOf(pid),
  tests: testsOf(pid), analysis: analysesOf(pid)[0] || null,
}).text;

actions.copyReport = async (pid) => {
  let text;
  try { text = reportOf(pid); } catch (err) {
    console.warn('Informe', err);
    snackbar('No se ha podido preparar el informe: algún dato guardado tiene un formato inesperado.');
    return;
  }
  if (await copyText(text)) snackbar('Informe copiado. Pégalo en un correo o en tus notas.');
  else openReport(text);
};

// ---------- Boot ----------
function hotState() {
  return {
    pid: U.pid, view: U.view, filter: U.filter, limit: U.limit,
    fichaDrafts: U.fichaDrafts, drafts: U.drafts, draftAt: U.draftAt, open: [...U.open],
  };
}

// Web fonts are added from here, so a slow or blocked font host never holds back the first paint.
const FONTS = [
  'https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible+Next:wght@400;500;700&family=Atkinson+Hyperlegible+Mono:wght@400;600&family=Bricolage+Grotesque:opsz,wght@12..96,400..800&display=swap',
  'https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@24,400,0..1,0&icon_names=accessibility_new,account_circle,add,add_comment,air,arrow_back,arrow_forward,assignment_ind,attach_file,auto_awesome,bedtime,block,bolt,call,cardiology,check,check_circle,chevron_right,close,cloud_off,content_copy,delete,description,directions_walk,diversity_1,download,edit_note,emergency,error,event,expand_more,face,favorite,forum,gastroenterology,graphic_eq,group,help,history,home,hourglass_top,image,info,link,lock,login,logout,mic,monitor_heart,notes,pause,person_add,photo_camera,play_arrow,psychology,quiz,refresh,restaurant,scale,schedule,science,send,shield,sick,stethoscope,stop,stop_circle,thermostat,timeline,upload_file,verified,voice_over_off,warning,water_drop,zoom_in&display=block',
];
// Resolves when the icon style sheet has arrived (or failed), so the icon check below starts after it.
function loadFonts() {
  return Promise.all(FONTS.map((href) => new Promise((done) => {
    document.head.append(h('link', { rel: 'stylesheet', href, onload: done, onerror: done }));
  })));
}

// The icons are a web font: if it fails or is very slow, glyphs stand in so no ligature name shows.
function watchIconFont(sheets) {
  const root = document.documentElement;
  const off = () => { root.classList.add('no-icons'); root.classList.remove('icons-pending'); };
  const slow = setTimeout(off, 3000);
  if (!document.fonts?.load) { clearTimeout(slow); root.classList.remove('icons-pending'); return; }
  sheets.then(() => document.fonts.load('24px "Material Symbols Rounded"', 'home')).then((faces) => {
    clearTimeout(slow);
    if (faces.length) root.classList.remove('no-icons', 'icons-pending'); else off();
  }, () => { clearTimeout(slow); off(); });
}

/** Marks the page when its text is much larger than usual, however that was set: bars and buttons then drop their long labels. */
function watchTextSize() {
  const probe = h('span', { class: 'rem-probe', 'aria-hidden': 'true' });
  document.body.append(probe);
  new ResizeObserver(() => document.documentElement.classList.toggle('big-text', probe.offsetWidth > 22)).observe(probe);
}

let started = false;
// A field that takes the focus while part of it lies under the ficha's save bar is moved clear of it. (The browser
// only does that by itself when the field was out of the screen altogether.)
function clearOfBar(e) {
  const bar = document.querySelector('.savebar');
  // (never for the bar's own button, nor for a choice under a field: scrolling under a finger loses the tap)
  if (!bar || !e.target.closest?.('#ficha-form') || bar.contains(e.target) || !e.target.matches?.('input, textarea, select')) return;
  const hidden = e.target.getBoundingClientRect().bottom - bar.getBoundingClientRect().top;
  if (hidden > 0) window.scrollBy({ top: hidden + 16, behavior: 'instant' });
}

// Another tab of this browser signed out, or someone else signed in there: this one must not go on showing the
// notebook of whoever was here. (What was half written in this tab stays in it, for its own account only.)
addEventListener('storage', (e) => {
  if (S.mode !== 'web' || !U.me?.id) return;
  if (e.key === 'csf.out' || (e.key === 'csf.who' && e.newValue && e.newValue !== U.me.id)) { U.leaving = true; location.reload(); }
});

// Coming back to the page somewhere other than the Resumen: what was left unsaved is said once, with the way to it.
function remindUnsaved() {
  let tries = 0;
  const t = setInterval(async () => {
    if (++tries > 40) { clearInterval(t); return; }
    if (S.status !== 'ready') return;
    clearInterval(t);
    await recountClips().catch(() => {});
    const n = unsaved().length;
    if (!n || U.view === 'resumen' || document.querySelector('dialog[open]')) return;
    snackbar(n === 1 ? 'Tienes algo sin guardar en este dispositivo.' : `Tienes ${n} cosas sin guardar en este dispositivo.`, { label: 'Verlo', focus: '#unsaved button', run: () => actions.navigate('resumen') });
  }, 500);
}

function start(saved) {
  document.addEventListener('focusin', clearOfBar);
  onClipsChange(schedule);
  document.addEventListener('close', schedule, true);   // a form closed: what it left unsaved shows on the Resumen
  if (started) return;
  started = true;
  remindUnsaved();
  const d = saved && typeof saved === 'object' ? saved : {};
  U.pid = d.pid || store.get('pid') || null;
  U.view = readHash() || (VIEWS.includes(d.view) ? d.view : null) || (VIEWS.includes(store.get('view')) ? store.get('view') : 'resumen');
  if (d.filter) U.filter = d.filter;
  if (Number(d.limit) > 0) U.limit = Number(d.limit);
  const w = sess.get('writing') || {};
  for (const from of [w, d]) for (const k of ['drafts', 'fichaDrafts', 'draftAt']) if (from[k] && typeof from[k] === 'object') U[k] = { ...U[k], ...from[k] };
  // A draft kept by an older page was the whole form, without what it started from: everything in it counts as
  // changed, so anything saved meanwhile is shown next to it and asked about, never overwritten.
  for (const [pid, v] of Object.entries(U.fichaDrafts)) if (!isDraft(v)) { if (v && typeof v === 'object') U.fichaDrafts[pid] = { base: {}, data: v }; else delete U.fichaDrafts[pid]; }
  if (Array.isArray(d.open)) U.open = new Set(d.open);

  installRipple();
  watchFlags();
  watchLimits();
  // Closing the tab (not reloading it) forgets what is written and not saved, and may cut a save that is on its way:
  // the browser asks first. Audios are kept either way.
  window.addEventListener('beforeunload', (e) => {
    if (U.leaving) return;   // signing out was asked about already, in the app's own words
    let risk = !!document.querySelector('.is-saving');
    try { risk ||= unsaved().some((x) => /texto/.test(x.detail)); } catch { /* nothing to protect */ }
    if (risk) { e.preventDefault(); e.returnValue = ''; }
  });
  watchTextSize();
  const sheets = loadFonts();
  $('people').addEventListener('scroll', peopleEdges, { passive: true });
  addEventListener('resize', peopleEdges, { passive: true });
  watchIconFont(sheets);
  $('fab').addEventListener('click', () => actions.openAdd());
  $('btn-privacy').addEventListener('click', () => openPrivacy());
  window.addEventListener('hashchange', onHash);
  window.claude?.hot?.snapshot?.(hotState);
  connect();
}

// ---------- Connection ----------
function showScreen(node) {
  S.status = 'auth';
  $('nav').hidden = true; $('fab').hidden = true; $('people').hidden = true;
  document.querySelector('.shell').classList.add('no-nav');
  main.replaceChildren(node);
  // The email field on the sign-in screen; the title on the others (so a stray Enter presses nothing).
  const h1 = node.querySelector('h1');
  if (h1 && !h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1');
  (node.querySelector('[data-autofocus]') || h1 || main).focus({ preventScroll: true });
}

async function connect() {
  const c = S.mode === 'owner' ? await connectOwner() : await connectWeb(showScreen);
  const fromAuth = S.status === 'auth';
  if (fromAuth) { S.status = 'loading'; main.replaceChildren(); showBoot(false); }
  U.me = c.me || null;
  U.problemDetail = c.detail || '';
  // Drafts left in this tab by another account are not this person's to see.
  if (S.mode === 'web' && U.me?.id) {
    const who = sess.get('who');
    if (who && who !== U.me.id) forgetWriting('other');
    sess.set('who', U.me.id);
    try { localStorage.setItem('csf.who', U.me.id); } catch { /* private mode */ }
  }
  if (S.mode === 'web') S.me = U.me?.id || '';
  else if (c.source?.people) {
    // Which notebooks are shown is known before any of them is read.
    S.source = c.source;
    try {
      await loadPeople();
      if (c.source.manager && !S.me && !sess.get('noaccount')) {
        const all = await c.source.members(), accounts = all.filter((m) => m.status === 'aprobado'), mine = all.find((m) => m.manager && m.status === 'pendiente');
        if (mine) {   // one's own account came through Google: it is approved here, no other is chosen
          const me = await approveMine(c.source, showScreen, mine);
          if (me) { S.me = me; await loadPeople(); } else sess.set('noaccount', 1);
          S.status = 'loading'; main.replaceChildren(); showBoot(false);
        } else if (accounts.length) {
          const me = await chooseAccount(c.source, showScreen, accounts, await c.source.noOwner());
          if (me) { S.me = me; await loadPeople(); } else sess.set('noaccount', 1);
          S.status = 'loading'; main.replaceChildren(); showBoot(false);
        }
      }
    } catch (e) { c.source = null; c.problem = 'unreachable'; U.problemDetail = String(e?.message || ''); }
  }
  initStore(schedule, c.source, c.problem);
  // After signing in, focus starts at the page's title rather than nowhere.
  if (fromAuth) settleFocus();
  if (S.mode === 'web' && c.source) { loadPeople().catch(() => {}); setTimeout(() => { if (!S.people) { U.whoseLate = true; schedule(); } }, 8000); watchAccess(); }
  loadNames();
  setAssetLoader((id) => (S.assets ? S.assets.get(id) : Promise.reject(new Error('no assets'))));
  accountChip();
  if (S.mode === 'owner' && S.source?.members) { watchMembers(); }
}

// The family's page says who is signed in; the Claude notebook shows who is waiting for approval.
function accountChip() {
  const bar = document.querySelector('.topbar');
  if (S.mode === 'web' && U.me) {
    bar.append(h('button', { type: 'button', class: 'chip-btn', id: 'btn-account', 'aria-label': `Tu cuenta: ${U.me.name || U.me.email || ''}`, onclick: () => actions.openAccount() },
      icon('account_circle'), h('span', { class: 'acc-name' }, U.me.name || U.me.email || 'Mi cuenta')));
  }
  if (S.mode === 'owner' && S.source?.members) {
    bar.append(h('button', { type: 'button', class: 'chip-btn', id: 'btn-family', 'aria-haspopup': 'dialog', onclick: () => openFamily() },
      icon('group'), h('span', null, 'Familia'), h('span', { class: 'badge', id: 'family-badge', hidden: true })));
  }
}
let members = [];
async function watchMembers() {
  const tick = async () => {
    try { members = await S.source.members(); } catch { /* the badge stays as it was */ }
    loadPeople().catch(() => {});
    const n = members.filter((m) => m.status === 'pendiente').length;
    const b = $('family-badge');
    if (b) { b.hidden = !n; b.textContent = String(n); $('btn-family').setAttribute('aria-label', n ? `Familia: ${n} ${n === 1 ? 'persona espera' : 'personas esperan'} aprobación` : 'Familia'); }
    actions.membersChanged?.(members);
  };
  await tick();
  setInterval(() => { if (!document.hidden) tick(); }, 60000);
}
actions.members = () => members;
actions.refreshMembers = async () => { members = await S.source.members(); actions.membersChanged?.(members); loadNames(); await loadPeople().catch(() => {}); actions.membersChanged?.(members); return members; };
actions.decide = async (userId, status) => {
  await S.source.decide(userId, status);
  if (status === 'aprobado') sess.del('noaccount');   // it may be the owner's own
  await actions.refreshMembers();
  const n = members.filter((m) => m.status === 'pendiente').length;
  const b = $('family-badge'); if (b) { b.hidden = !n; b.textContent = String(n); }
};
// Leaving wipes what is unsaved from this device (connect.js): when there is something, it is said and asked first.
actions.signOut = async () => {
  await recountClips().catch(() => {});   // also what another tab of this browser has recorded
  const list = unsaved();
  if (!list.length) { U.leaving = true; signOut(); return; }
  openLeaving(list.map((x) => `${x.label}${S.profiles.length > 1 && x.pid ? ` (${profile(x.pid)?.name})` : ''}: ${x.detail}`), () => { U.leaving = true; signOut(); });
};
actions.closeBatch = () => { U.batchNotice = null; render(true); $('contenido')?.focus({ preventScroll: true }); };

function settleFocus(tries = 0) {
  const h1 = main.querySelector('h1');
  if (S.status !== 'ready' || !h1) { if (tries < 40) setTimeout(() => settleFocus(tries + 1), 100); return; }
  if (document.activeElement && document.activeElement !== document.body) return;
  h1.setAttribute('tabindex', '-1');
  h1.focus({ preventScroll: true });
}

// On the family's page: an account whose access is withdrawn stops seeing the notebook, even with the page open.
/**
 * What has changed in who sees what, in both pages: what is no longer shared leaves the screen at once (its dialogs and
 * notices too), and what arrives is said.
 */
S.onPeople = (out) => {
  if (out.lost.length) { if (out.first) whenRead(() => leftBehind(out.lost)); else leftBehind(out.lost); }
  if (out.gained.length || out.given.length) setTimeout(() => arrived(out), out.lost.length ? 5000 : 0);
};
/** What was found out on opening is said once the page is there. */
async function whenRead(fn) { for (let i = 0; i < 240 && S.status !== 'ready'; i++) await new Promise((r) => setTimeout(r, 250)); if (S.status === 'ready') { await recountClips().catch(() => {}); fn(); } }
async function arrived({ gained, given, ready }) {
  const id = given[0] || gained[0].pid, n = given.length + gained.length;
  await ready;
  for (let i = 0; i < 120 && !profile(id); i++) await new Promise((r) => setTimeout(r, 250));
  const name = !unseen(id) && profile(id)?.name;
  if (!name) return;
  const see = { label: 'Verlo', run: () => { actions.selectPerson(id); actions.navigate('resumen'); } };
  snackbar(n > 1 ? `Hay ${n} cuadernos nuevos compartidos contigo.` : given.length ? `El cuaderno de ${name} ahora es tuyo: tú decides quién lo ve.` : `${gained[0].by || 'Alguien'} ha compartido contigo el cuaderno de ${name}.`, n > 1 ? null : see);
}
async function leftBehind(lost) {
  const ids = new Set(lost.map((x) => x.pid));
  U.batch = U.batch.filter((d) => !ids.has(d.pid));
  if (U.batchNotice) { U.batchNotice.items = U.batchNotice.items.filter((d) => !ids.has(d.pid)); if (U.batchNotice.items.length < 2) U.batchNotice = null; }
  // What Claude is doing with them goes on, but is no longer told here.
  for (const j of [U.job, ...U.failed]) if (j && ids.has(j.pid)) j.hush = true;
  const open = [...document.querySelectorAll('dialog[open]')].filter((d) => ids.has(d.dataset.pid));
  // What was being written there can no longer be saved there: it is the writer's own, so it is handed back.
  const boxes = [...open.flatMap((d) => [...d.querySelectorAll('textarea:not([readonly])')]), ...(ids.has(U.pid) ? main.querySelectorAll('textarea') : [])]
    .filter((el) => el.value.trim() && el.value !== el.defaultValue).map((el) => el.value.trim());
  const files = open.flatMap((d) => d.pendingFiles?.() || []);
  // A recording under way is ended first, so that what has been said is kept; everything else goes at once.
  const live = open.filter((d) => d.handOver);
  for (const d of open) if (!live.includes(d)) d.close();
  render(true);
  for (const d of live) { await d.handOver().catch(() => {}); d.close(); }
  const left = { ...leftIn(ids, boxes, lost.length > 1 ? new Map(lost.map((x) => [x.pid, x.name])) : null), files };
  const one = lost.length === 1 && lost[0].name ? lost[0].name : '';
  const said = lost.every((x) => x.own) ? `Ya no ves el cuaderno${one ? ` de ${one}` : ''}.` : one ? `El cuaderno de ${one} ya no se comparte contigo.` : lost.length === 1 ? 'Un cuaderno que veías ya no se comparte contigo.' : 'Hay cuadernos que ya no se comparten contigo.';
  if (left.text || left.clips.length || files.length) openLostText({ said, ...left, forget: () => forgetIn(ids) });
  else { forgetIn(ids); snackbar(said); }
}
/** Everything written or recorded on this device for those notebooks and never saved: { text, clips }. */
function leftIn(ids, extra = [], names = null) {
  const parts = [];
  for (const id of ids) {
    const out = [], nums = [];
    for (const [k, v] of Object.entries(U.drafts)) {
      const t = String(v || '').trim();
      if (!t || !k.startsWith(id + '|') || t.startsWith('{')) continue;   // (the choices of a form are not text)
      if (/^[\d.,]+$/.test(t)) nums.push(t); else out.push(t);
    }
    if (nums.length) out.push(`Medición: ${nums.join(' / ')}`);
    const f = U.fichaDrafts[id];
    if (f?.data) for (const c of changedFields(f.base || {}, f.data)) { const field = FICHA_FIELDS.find((x) => x.id === c); out.push(`${field.label}: ${fieldText(field, f.data[c]) || '(en blanco)'}`); }
    const chat = sess.get('chat.' + id);
    for (const x of Array.isArray(chat?.qa) ? chat.qa : []) out.push(`${x.q}\n${x.a}`);
    if (String(chat?.typed || '').trim()) out.push(String(chat.typed).trim());
    for (const [q, v] of Object.entries(sess.get('pni.' + id)?.answers || {})) if (answerText(q, v)) out.push(`${questionText(q)}${/\?$/.test(questionText(q)) ? '\n' : ': '}${answerText(q, v)}`);
    if (out.length) parts.push((names?.get(id) ? `${names.get(id)}\n` : '') + out.join('\n\n'));
  }
  for (const t of extra) if (!parts.some((x) => x.includes(t))) parts.push(t);
  return { text: parts.join('\n\n'), clips: waitingClips().filter((w) => ids.has(w.pid) && !w.key.startsWith('late-')).flatMap((w) => w.clips) };
}
function forgetIn(ids) {
  for (const id of ids) { drafts.clear(id, ''); delete U.fichaDrafts[id]; delete U.fichaBase[id]; for (const k of ['chat.', 'pni.']) sess.del(k + id); dropClips(id, ''); }
  keepWriting(); schedule();
}
function watchAccess() {
  const check = async () => {
    const st = await checkAccess().catch(() => 'error');
    if (st === 'pendiente' || st === 'rechazado' || st === 'out') { U.leaving = true; if (st === 'out') sess.set('ended', 1); location.reload(); }
    else if (st === 'aprobado') { loadNames(); loadPeople().catch(() => {}); }
  };
  actions.checkAccess = check;
  S.onDenied = () => check();
  setInterval(() => { if (!document.hidden) check(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
}
actions.openAccount = () => openAccount();

// ---------- Owner: what the family saved is read and valued on opening ----------
const handled = new Set();
function processPending() {
  if (S.mode !== 'owner' || !S.sample || !S.canWrite || S.status !== 'ready' || !S.confirmed || window.__NO_AUTO) return;
  for (const p of [...profilesSorted(), ...S.others]) {
    const { unread, fresh, requests } = pendingFor(p.id);
    for (const e of unread) {
      if (handled.has('r:' + e.id)) continue;
      handled.add('r:' + e.id);
      request({ type: 'reading', pid: p.id, entryId: e.id, pages: null, pdfText: e.pdfText || '', auto: true, stay: true }, true);
    }
    if (!fresh.length && !requests.length) continue;
    if (waitsForReading(p.id)) continue;   // the reading values everything when it is done
    const key = 'a:' + p.id + ':' + [...fresh.flatMap(seenIds), ...requests.map((x) => x.id)].sort().join(',');
    if (handled.has(key)) continue;
    handled.add(key);
    // The PNI questionnaire brings its own part of the valoración, so it leads when there is one.
    const newest = fresh.find((e) => e.kind === 'pni') || fresh[0];
    const opts = requests.length || !newest
      ? { trigger: 'manual' }
      : { trigger: newest.kind, entryId: newest.id };
    request({ type: 'analysis', pid: p.id, opts, auto: true, stay: true }, true);
  }
}

const hot = window.claude?.hot;
if (hot?.ready) {
  hot.ready(start);
  setTimeout(() => start(hot.data ?? {}), 1500);
} else {
  start(hot?.data ?? {});
}
