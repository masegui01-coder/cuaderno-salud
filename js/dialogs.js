// Modal dialogs: adding to the notebook, reading one entry, a person, privacy.

import { memberCode, approvalCode } from './backend.js';
import { h, icon, $, hideSnack, field, setInvalid, focusKey, focusByKey, placeSnack, fmtDate, fmtDateTime, todayISO, nowLocalInput, num, fmtBytes } from './dom.js';
import { S, later, laterText, profile, seenBy, accountName, ficha, entry, addendaOf, fichaVersions, labSeries, pniOf, norm, byText } from './store.js';
import { U, actions, assetUrl, busy, drafts } from './core.js';
import { ACCEPT, MAX_FILES, MAX_PAGES, accepted } from './files.js';
import {
  KINDS, DOC_TYPES, INTENSITY, MEASURE_INPUTS, FICHA, FICHA_FIELDS, fieldText, entryTitle, measureText, outOfRange, unread, sinceText,
} from './model.js';
import { withVoice, canVoice, clipsOf, hasClips, saveClips, dropClips, restoreClips, player, hush, storedClips } from './audio.js';
import { whenField, guessWhen, fmtWhen } from './when.js';
import { alertFor, alertForMeasure } from './alerts.js';
import { pniAreas, pniTop, pniCount } from './pni.js';
import { personFields, byNode, limitNote } from './views.js';

let seq = 0;

/**
 * Opens a modal. `build(api)` returns { body, foot }; api.close() closes it at once.
 * Closing by Escape, the X or «Cancelar» first asks when something typed would be lost:
 * any filled control marked data-guard, or whatever `dirty()` reports.
 */
export function openDialog({ title, wide, onBack, build, key, pid = U.pid, dirty, onDiscard, guardText = '¿Descartar lo que has escrito?', keepText = 'Seguir escribiendo', dropText = 'Descartar', saveText, onSave, toTitle }) {
  const id = 'dlg-' + ++seq;
  const opener = toTitle ? null : focusKey(document.activeElement);   // (toTitle: what opened it is gone; its namesake now is another notebook's)
  // A message about something earlier would sit over the new dialog's content.
  hideSnack();
  const dlg = h('dialog', { class: 'dlg' + (wide ? ' wide' : ''), 'aria-labelledby': id + '-t' });
  if (key) dlg.dataset.key = key;
  if (pid) dlg.dataset.pid = pid;   // the notebook it shows: when that is no longer shared, the dialog goes
  const head = h('div', { class: 'dlg-head' });
  const body = h('div', { class: 'dlg-body' });
  const foot = h('div', { class: 'dlg-foot' });
  let back = null;
  const guard = h('div', { class: 'guard', role: 'alert', hidden: true },
    h('strong', null, guardText),
    h('div', { class: 'row' },
      saveText ? h('button', { type: 'button', class: 'btn filled small guard-save', onclick: (e) => onSave(e.currentTarget, guard) }, h('span', { class: 'lbl' }, saveText)) : '',
      h('button', { type: 'button', class: 'btn tonal small', onclick: () => { guard.hidden = true; (back?.isConnected ? back : body.querySelector('textarea, input, select'))?.focus(); } }, keepText),
      h('button', { type: 'button', class: 'btn small', onclick: () => { if (saving()) { guard.hidden = true; requestClose(); return; } onDiscard?.(); dlg.close(); } }, dropText)));

  const isDirty = () => !!dirty?.() || [...dlg.querySelectorAll('[data-guard]')].some((el) => el.value.trim() !== el.dataset.guard);
  // While something of this dialog is being saved it stays open: closing it would not stop the save, only hide how it ends.
  const saving = () => !!dlg.querySelector('[data-label][aria-disabled="true"]');
  const wait = h('p', { class: 'guard-wait', role: 'status', hidden: true }, 'Se está guardando. Espera un momento a que termine.');
  function requestClose() {
    if (saving()) { wait.hidden = false; setTimeout(() => { wait.hidden = true; }, 4000); return; }
    if (!isDirty()) { dlg.close(); return; }
    if (guard.hidden) back = document.activeElement;
    guard.hidden = false;
    guard.querySelector('button').focus();
  }
  const api = { el: dlg, close: () => dlg.close(), requestClose, set: (parts) => fill(parts) };
  dlg.requestClose = requestClose;

  function fill(parts) {
    guard.hidden = true;
    head.replaceChildren(
      parts.onBack ? h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Volver', style: 'margin-left:-12px', onclick: parts.onBack }, icon('arrow_back')) : '',
      h('h2', { id: id + '-t' }, parts.title),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Cerrar', onclick: requestClose }, icon('close')));
    body.replaceChildren(...[parts.body].flat(Infinity).filter(Boolean));
    foot.replaceChildren(...[parts.foot || []].flat(Infinity).filter(Boolean));
    foot.hidden = !foot.childNodes.length;
    body.scrollTop = 0;
  }
  dlg.append(head, body, guard, wait, foot);
  $('dialogs').append(dlg);
  fill({ title, onBack, ...build(api) });
  dlg.addEventListener('cancel', (e) => { if (saving() || isDirty()) { e.preventDefault(); requestClose(); } });
  // Escape is handled here too: the browser lets repeated Escapes close a dialog whatever the page says.
  dlg.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (saving() || isDirty())) { e.preventDefault(); e.stopPropagation(); requestClose(); } });
  dlg.addEventListener('close', () => {
    hush();   // nothing goes on sounding behind a closed dialog
    const snack = dlg.querySelector('#snack');
    if (snack) document.body.append(snack);   // a message shown over this dialog outlives it
    dlg.remove();
    placeSnack();
    // The page may have been redrawn while the dialog was open: focus goes back to whatever opened it.
    setTimeout(() => {
      const a = document.activeElement;
      if (!toTitle && a && a !== document.body && a.isConnected) return;
      const h1 = toTitle && document.querySelector('#contenido h1');
      if (h1) h1.setAttribute('tabindex', '-1');
      (h1 || focusByKey(opener) || $('contenido')).focus({ preventScroll: true });
    }, 0);
  });
  dlg.showModal();
  placeSnack();
  return api;
}

// ---------- One lock for every save ----------
// While something is being saved, what is being saved cannot change: whatever was typed, recorded or attached after
// pressing «Guardar» would not be in what was sent, and would vanish when the form closes. So the form that holds the
// pressed button is locked as a whole (it can be read and scrolled, not changed), it says so, and if the save fails it
// opens again exactly as it was. Every save in the notebook goes through setBusy(), so every one is covered.
const locks = new WeakMap();   // scope → what to undo
const say$ = () => $('saving-say') || document.body.appendChild(h('div', { id: 'saving-say', class: 'sr-only', role: 'status', 'aria-live': 'polite' }));
function lock(btn, label) {
  const scope = btn.closest('dialog, [data-save-scope]');
  if (!scope || locks.has(scope)) return;
  const undo = [];
  // Everything of the form but the pressed button; the ✕ in the head stays, and answers «se está guardando».
  const parts = [];
  const collect = (box) => { for (const el of box.children) { if (el === btn) continue; if (el.contains(btn)) collect(el); else parts.push(el); } };
  if (scope.matches('dialog')) for (const box of scope.querySelectorAll(':scope > .dlg-body, :scope > .dlg-foot')) { if (box.contains(btn)) collect(box); else parts.push(box); }
  else collect(scope);
  const had = scope.contains(document.activeElement) && document.activeElement !== btn;
  for (const el of parts) { if (!el.inert) { el.inert = true; undo.push(() => { el.inert = false; }); } }
  // (belt and braces: a field that cannot be written in even by something that ignores `inert`)
  for (const el of scope.querySelectorAll('textarea, input, select')) {
    if (el.matches('textarea, input:not([type=file]):not([type=radio]):not([type=checkbox]):not([type=range])')) { if (!el.readOnly) { el.readOnly = true; undo.push(() => { el.readOnly = false; }); } }
    else if (!el.disabled) { el.disabled = true; undo.push(() => { el.disabled = false; }); }
  }
  scope.classList.add('is-saving');
  scope.setAttribute('aria-busy', 'true');
  locks.set(scope, undo);
  if (had) btn.focus({ preventScroll: true });
  say$().textContent = `${label || 'Guardando…'} No se puede cambiar nada hasta que termine.`;
}
function unlock(btn) {
  const scope = btn.closest('dialog, [data-save-scope]');
  const undo = scope && locks.get(scope);
  if (!undo) return;
  for (const fn of undo) fn();
  locks.delete(scope);
  scope.classList.remove('is-saving');
  scope.removeAttribute('aria-busy');
  say$().textContent = '';
}

/** Shows progress on a button (without disabling it, so keyboard focus stays where it is) and locks its form meanwhile. */
export function setBusy(btn, on, label) {
  if (!btn) return;
  // (a button written as icon + words gets its words wrapped once, so they can be changed)
  if (!btn.querySelector('.lbl')) { const t = [...btn.childNodes].reverse().find((n) => n.nodeType === 3 && n.textContent.trim()); if (!t) return; const span = h('span', { class: 'lbl' }, t.textContent); t.replaceWith(span); }
  const lbl = btn.querySelector('.lbl');
  if (on) {
    btn.setAttribute('aria-disabled', 'true');
    btn.dataset.label ??= lbl.textContent;
    if (label) lbl.textContent = label;
    lock(btn, label);
  } else {
    btn.removeAttribute('aria-disabled');
    if (btn.dataset.label != null) { lbl.textContent = btn.dataset.label; delete btn.dataset.label; }
    unlock(btn);
  }
}
export const isBusy = (btn) => btn?.getAttribute('aria-disabled') === 'true';

/** What cannot wait: said at once, with the number to call. */
export const alertBox = (a, onClose) => h('div', { class: 'urg u-urgente red-flag', role: 'alert' }, icon(a.icon, 'fill'),
  h('div', null, h('strong', null, a.title), h('span', null, a.text), h('a', { class: 'btn tonal small', href: `tel:${a.tel}` }, icon('call'), `Llamar al ${a.tel}`)),
  onClose ? h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Quitar el aviso', onclick: onClose }, icon('close')) : null);

// Every text box of the notebook is watched while someone writes in it, wherever it is: what sounds like an emergency is
// answered under the box itself. Closing the warning keeps it closed for that box.
const flags = new WeakMap();   // textarea → { slot, shown, closed }
/**
 * A box that holds so many characters and no more: the browser simply stops writing, and cuts what is pasted, without
 * a word. Here it is said, under the box, at the moment it happens: how much did not fit and what to do with it.
 */
export function watchLimits() {
  const notes = new WeakMap();
  const say = (el, text) => {
    let n = notes.get(el);
    if (!text) { n?.remove(); return; }
    if (!n) { n = h('span', { class: 'limit-note', role: 'status' }); notes.set(el, n); }
    n.textContent = text;
    if (!n.isConnected) (el.closest('.with-voice') || el).after(n);
  };
  const max = (el) => ((el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === 'text')) && el.maxLength > 0 ? el.maxLength : 0);
  const where = (el) => (el.closest('#ficha-form') ? 'Lo demás, escríbelo más corto o añádelo como una nota.' : 'Guarda esto y sigue en otra anotación o en una aclaración.');
  document.addEventListener('paste', (e) => {
    const el = e.target, m = max(el);
    if (!m) return;
    const text = (e.clipboardData?.getData('text') || '').replace(/\r\n/g, '\n');
    const room = m - (el.value.length - Math.abs((el.selectionEnd ?? 0) - (el.selectionStart ?? 0)));
    if (text.length > room) setTimeout(() => { el.dataset.cut = '1'; say(el, `Lo que has pegado no cabía entero: se han quedado fuera los últimos ${text.length - room} caracteres (aquí caben ${m}). ${where(el)}`); }, 0);
  }, true);
  document.addEventListener('input', (e) => {
    const el = e.target, m = max(el);
    if (!m) return;
    if (el.value.length >= m) { if (!el.dataset.cut) say(el, `Has llegado al máximo de este cuadro (${m} caracteres): lo que escribas ahora no entra. ${where(el)}`); }
    else if (e.inputType !== 'insertFromPaste') { delete el.dataset.cut; say(el, ''); }
  }, true);
}

export function watchFlags() {
  const look = (e) => {
    const el = e.target;
    if (!(el instanceof HTMLTextAreaElement) || el.readOnly) return;
    const f = flags.get(el) || { slot: h('div', { class: 'flag-slot' }), shown: null, closed: null };
    flags.set(el, f);
    const a = alertFor(el.value, { history: el.dataset.history != null });
    const show = a && a !== f.closed ? a : null;
    if (show === f.shown && (!show || f.slot.isConnected)) return;
    f.shown = show;
    if (!show) { f.slot.replaceChildren(); return; }
    f.slot.replaceChildren(alertBox(show, () => { f.closed = show; f.shown = null; f.slot.replaceChildren(); el.focus(); }));
    const after = el.closest('.field') || el;
    if (el.closest('.composer')) after.before(f.slot); else after.after(f.slot);
    // The warning must not push what is being written off the screen (a phone lying down has little height).
    requestAnimationFrame(() => { if (document.activeElement === el) (el.closest('.composer') || el).scrollIntoView({ block: 'nearest' }); });
  };
  document.addEventListener('input', look);
  document.addEventListener('focusin', look);   // a draft that comes back is looked at too
}
/** The warning now shown under a text box, if any. */
export const flagShown = (el) => (el && flags.get(el)?.shown) || null;


export function errorBox(id) { return h('div', { class: 'notice err', id, role: 'alert', hidden: true }, icon('error'), h('div', null)); }
export function showError(id, text) {
  const box = $(id);
  if (!box) return;
  box.lastChild.textContent = text || '';
  box.hidden = !text;
  if (text) box.scrollIntoView({ block: 'nearest' });
}

function dateField(id, label, hint, value = todayISO()) {
  return field(id, label, h('input', { class: 'input', id, type: 'date', max: todayISO(), value }), { hint });
}
const futureDate = (id) => setInvalid(id, ($(id).value || '') > todayISO() ? 'La fecha no puede ser futura.' : '');

// ---------- Add to the notebook ----------
export function openAdd(pid, startKind) {
  const who = profile(pid)?.name || '';
  const ai = !!S.sample || later();
  let picked = [];
  let upload = {};      // pages already prepared and uploaded, kept between attempts
  let current = '';
  const draft = (id) => drafts.get(pid, id);
  const keep = (e) => { if (e.target.dataset.guard != null) drafts.set(pid, e.target.id, e.target.value); };
  const FORMS = ['sym-', 'file-', 'note-', 'mea-', 'voz-'];

  const api = openDialog({
    title: '', key: 'add', build: () => menu(),
    // Back in the menu, what was left written in a form still counts.
    dirty: () => picked.length > 0 || (current ? hasClips(pid, current) : FORMS.some((f) => drafts.has(pid, f) || hasClips(pid, f))),
    onDiscard: () => { for (const f of current ? [current] : FORMS) { drafts.clear(pid, f); dropClips(pid, f); } },
  });
  api.el.pendingFiles = () => picked;   // chosen and not saved yet: handed back if the notebook stops being shared
  if (startKind) go(startKind); else api.el.querySelector('.option')?.focus();

  function menu() {
    current = '';
    const option = (kind, ico, title, text) => h('button', { type: 'button', class: 'option', 'data-fk': 'opt-' + kind, onclick: () => go(kind) }, icon(ico), h('b', null, title), h('span', null, text));
    const jump = (id, ico, title, text, run) => h('button', { type: 'button', class: 'option', 'data-fk': 'opt-' + id, onclick: () => { api.close(); run(); } }, icon(ico), h('b', null, title), h('span', null, text));
    return {
      title: `Añadir al cuaderno de ${who}`,
      body: h('div', { class: 'options' },
        S.assets ? option('file', 'upload_file', 'Subir documento o foto', ai ? 'Analíticas, informes, radiografías, recetas: PDF o foto. Claude lo lee y lo valora.' : 'Analíticas, informes, radiografías, recetas: PDF o foto.')
          : h('div', { class: 'option off' }, icon('upload_file'), h('b', null, 'Subir documento o foto'), h('span', null, 'Solo quien edita el cuaderno puede subir archivos.')),
        canVoice() ? option('voice', 'mic', 'Contarlo con un audio', 'Graba o sube un audio (los de WhatsApp sirven). Se convierte en texto y se guarda con él.') : null,
        option('symptom', 'sick', 'Síntomas', later() ? 'Cómo te encuentras. Claude lo valorará después.' : ai ? 'Cómo te encuentras. Al guardar se hace una valoración.' : 'Cómo te encuentras y desde cuándo.'),
        jump('chat', 'forum', 'Hablar con el asistente', 'Te pregunta de una en una lo que Claude necesita saber.', () => actions.openAssistant(pid)),
        jump('pni', 'psychology', 'Cuestionario PNI', 'Digestión, sueño, estrés, defensas y hábitos, en conjunto.', () => actions.openPni(pid)),
        option('measure', 'monitor_heart', 'Medición', 'Tensión, pulso, oxígeno, temperatura, peso o glucosa.'),
        option('note', 'notes', 'Algo que pasó', 'Una operación, una visita al médico, una vacuna, un cambio de medicación. Hoy o hace años.')),
    };
  }

  function go(kind) {
    const form = { symptom: symptomForm, file: fileForm, measure: measureForm, note: noteForm, voice: voiceForm }[kind]();
    current = { symptom: 'sym-', file: 'file-', measure: 'mea-', note: 'note-', voice: 'voz-' }[kind];
    api.set({ ...form, onBack: () => { api.set(menu()); api.el.querySelector(`[data-fk="opt-${kind}"]`)?.focus(); } });
    api.el.querySelector('.dlg-body textarea, .dlg-body input:not([type=file]):not([type=radio]), .dlg-body button')?.focus();
    // «Contarlo con un audio» goes straight to the microphone, unless something is already waiting here.
    // (What was recorded before a reload is brought back first: the recorder never opens over an audio that waits.)
    if (kind === 'voice') restoreClips().then(() => { if (current === 'voz-' && api.el.open && !$('voz-text')?.value.trim() && !hasClips(pid, 'voz-') && !document.querySelector('dialog[data-key="voz"]')) $('voz-text-mic')?.click(); });
  }
  // An entry told with the voice may be saved with only its audio: the text can come later.
  function needText(id, text, message) { return setInvalid(id, text || clipsOf(pid, id).length ? '' : message) && $(id); }

  function foot(label, ico, onSave) {
    return [
      h('button', { type: 'button', class: 'btn', onclick: () => api.requestClose() }, 'Cancelar'),
      h('button', { type: 'button', class: 'btn filled', id: 'add-save', onclick: () => { if (!isBusy($('add-save'))) onSave(); } }, icon(ico), h('span', { class: 'lbl' }, label)),
    ];
  }

  async function submit(run, busyLabel) {
    const btn = $('add-save');
    showError('add-error', '');
    setBusy(btn, true, busyLabel);
    try { await run(); } catch (e) { setBusy(btn, false); showError('add-error', e?.copy || 'No se ha podido guardar. Vuelve a intentarlo.'); }
  }

  // While something is written, its moment is read from it.
  function writing(w) { return (e) => { keep(e); if (e.target.matches('textarea')) w.watch(e.target.value, drafts.day(pid, e.target.id)); }; }
  // A draft begun on an earlier day: said above it, because «ayer» and «hace 3 días» are counted from that day.
  function oldDraft(id) { const day = drafts.day(pid, id); return day && day < todayISO() ? h('div', { class: 'notice', id: id + '-old' }, icon('history'), h('div', null, `Esto lo empezaste el ${fmtDate(day)} y no llegó a guardarse. «Ayer» o «hace 3 días» se cuentan desde ese día: revisa la fecha antes de guardar.`)) : null; }
  // Choices that are not text (a date picked by hand, «ya se me pasó», the intensity) are part of the draft too.
  function choices(id) { try { return JSON.parse(draft(id)) || {}; } catch { return {}; } }
  function keepChoices(id, o) { drafts.set(pid, id, Object.values(o).some(Boolean) ? JSON.stringify(o) : ''); }

  function symptomForm() {
    const w = whenField('sym-when', '¿Cuándo empezó?', { birth: ficha(pid)?.data?.birth });
    w.watch(draft('sym-text'), drafts.day(pid, 'sym-text'));
    const was = choices('sym-x');
    w.restore(was.when);
    const picked$ = (name) => api.el.querySelector(`input[name="${name}"]:checked`)?.value || '';
    const remember = () => keepChoices('sym-x', { when: w.state(), ended: picked$('sym-ended'), int: picked$('sym-int') });
    const body = h('div', { class: 'stack', style: 'gap:20px', oninput: (e) => { writing(w)(e); remember(); }, onchange: remember },
      oldDraft('sym-text'),
      field('sym-text', '¿Qué notas?',
        withVoice(h('textarea', { id: 'sym-text', maxlength: '8000', 'aria-required': 'true', 'data-guard': '', value: draft('sym-text'), placeholder: 'Por ejemplo: llevo varios días hinchado y con muchos gases, y me duele la zona de los riñones al apretar.' }), { pid, key: 'sym-text', label: '¿Qué notas?' }),
        { hint: `Dónde, cómo es, desde cuándo, qué lo mejora o empeora, si hay fiebre.${canVoice() ? ' Si prefieres, cuéntalo con un audio.' : ''}` }),
      w.node,
      h('fieldset', { class: 'field plain' },
        h('legend', null, '¿Te sigue pasando?'),
        h('div', { class: 'seg' }, [['', 'Sí'], ['1', 'Ya se me pasó']].map(([v, label]) => h('label', null, h('input', { type: 'radio', name: 'sym-ended', value: v, checked: v === (was.ended === '1' ? '1' : '') }), h('span', null, label))))),
      h('fieldset', { class: 'field plain' },
        h('legend', null, 'Intensidad'),
        h('div', { class: 'seg' },
          h('label', null, h('input', { type: 'radio', name: 'sym-int', value: '', checked: !Object.hasOwn(INTENSITY, was.int || '') }), h('span', null, 'Sin indicar')),
          Object.entries(INTENSITY).map(([v, label]) => h('label', null, h('input', { type: 'radio', name: 'sym-int', value: v, checked: was.int === v }), h('span', null, label))))),
      errorBox('add-error'));
    return {
      title: 'Síntomas',
      body,
      foot: foot(ai && !later() ? 'Guardar y valorar' : 'Guardar', ai && !later() ? 'auto_awesome' : 'check', () => {
        const text = $('sym-text').value.trim();
        const bad = needText('sym-text', text, 'Cuenta qué notas, aunque sea en una frase.') || (text ? w.error() : null);   // only an audio: when it was is not asked yet
        if (bad) { bad.focus(); return; }
        const onset = w.value();
        const ended = api.el.querySelector('input[name="sym-ended"]:checked')?.value === '1';
        submit(async () => {
          const audio = await saveClips(pid, 'sym-text', 'text');
          await actions.saveSymptom(pid, {
            ...(audio.length ? { audio } : {}),
            // Something that is over belongs to when it happened; something still going on, to today, with its beginning.
            text, ended, onset, ...(ended ? { date: onset?.date || '', prec: onset?.prec || 'day' } : { date: todayISO(), prec: 'day' }),
            intensity: api.el.querySelector('input[name="sym-int"]:checked')?.value || '',
          });
          drafts.clear(pid, 'sym-'); dropClips(pid, 'sym-', audio);
          api.close();
        }, 'Guardando…');
      }),
    };
  }

  function fileForm() {
    const list = h('ul', { class: 'picked', id: 'file-list', 'aria-label': 'Archivos elegidos' });
    const input = h('input', { type: 'file', id: 'file-input', accept: ACCEPT, multiple: true, hidden: true, onchange: (e) => { add(e.target.files); e.target.value = ''; } });
    const choose = h('button', { type: 'button', class: 'btn filled', id: 'file-choose', onclick: () => input.click() }, icon('attach_file'), 'Elegir archivos');
    // On a phone the camera is one tap away; elsewhere files can also be dropped here.
    const touch = matchMedia('(pointer: coarse)').matches;
    const shot = h('input', { type: 'file', id: 'file-shot', accept: 'image/*', capture: 'environment', hidden: true, onchange: (e) => { add(e.target.files); e.target.value = ''; } });
    const drop = h('div', { class: 'drop', id: 'file-drop' },
      icon('upload_file'),
      h('span', null, touch ? 'Elige un PDF o fotos, o haz una foto ahora' : 'Arrastra aquí fotos o un PDF'),
      h('div', { class: 'row', style: 'justify-content:center' }, choose,
        touch ? h('button', { type: 'button', class: 'btn tonal', id: 'file-camera', onclick: () => shot.click() }, icon('photo_camera'), 'Hacer una foto') : null, shot),
      h('span', { class: 't-small' }, `JPG, PNG o PDF. Hasta ${MAX_FILES} archivos y ${MAX_PAGES} páginas por entrada.`));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); add(e.dataTransfer?.files || []); });

    function add(files) {
      if (isBusy($('add-save'))) return;   // being saved: what is sent cannot grow now
      const bad = [];
      let full = false;
      for (const f of files) {
        if (!accepted(f)) { bad.push(f.name); continue; }
        if (picked.length >= MAX_FILES) { full = true; break; }
        picked.push(f);
      }
      upload = {};
      showError('add-error', bad.length
        ? `No se puede abrir ${bad.join(', ')}. Usa JPG, PNG o PDF (las fotos HEIC del iPhone hay que convertirlas antes).`
        : full ? `Como mucho ${MAX_FILES} archivos por entrada. El resto, en otra.` : '');
      paint();
    }
    function paint() {
      list.replaceChildren(...picked.map((f, i) => h('li', null,
        icon(f.type === 'application/pdf' ? 'description' : 'image'),
        h('span', { class: 'name' }, f.name),
        h('span', { class: 'size' }, fmtBytes(f.size)),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Quitar ${f.name}`, onclick: () => {
          if (isBusy($('add-save'))) return;
          picked.splice(i, 1); upload = {}; paint();
          (list.querySelectorAll('button')[Math.min(i, picked.length - 1)] || choose).focus();
        } }, icon('close')))));
    }
    paint();

    const body = h('div', { class: 'stack', style: 'gap:20px', oninput: keep },
      drop, input, list,
      h('div', { class: 'grid2' },
        field('file-type', 'Qué es', h('select', { id: 'file-type' }, Object.entries(DOC_TYPES).map(([v, label]) => h('option', { value: v }, label)))),
        dateField('file-date', 'Fecha del documento', ai ? 'Déjala vacía y Claude la tomará del documento.' : 'Si la dejas vacía se usa la de hoy.', '')),
      field('file-note', 'Nota (opcional)',
        withVoice(h('textarea', { id: 'file-note', maxlength: '1500', style: 'min-height:72px', 'data-guard': '', value: draft('file-note'), placeholder: 'Por ejemplo: analítica en ayunas pedida por el médico de familia.' }), { pid, key: 'file-note', label: 'Nota del documento', loose: true, about: 'Nota de un documento' }),
        { hint: 'Para que se lea bien: una página por foto, de cerca, sin sombras ni reflejos.' }),
      errorBox('add-error'));
    return {
      title: 'Subir documento o foto',
      body,
      foot: foot(ai && !later() ? 'Guardar y valorar' : 'Guardar', ai && !later() ? 'auto_awesome' : 'check', () => {
        if (!picked.length) { showError('add-error', 'Elige al menos un archivo.'); choose.focus(); return; }
        if (futureDate('file-date')) { $('file-date').focus(); return; }
        submit(async () => {
          const audio = await saveClips(pid, 'file-note', 'note');
          await actions.saveFile(pid, {
            files: [...picked], docType: $('file-type').value, date: $('file-date').value, note: $('file-note').value.trim(), audio,
          }, (label) => { const l = $('add-save')?.querySelector('.lbl'); if (l) l.textContent = label; }, upload);
          drafts.clear(pid, 'file-'); dropClips(pid, 'file-', audio);
          api.close();
        }, 'Preparando…');
      }),
    };
  }

  function measureForm() {
    // A number that cannot wait is answered here and now, like a text that sounds like an emergency.
    const slot = h('div', { class: 'flag-slot', id: 'mea-flag' });
    let shown = '';
    const read = () => Object.fromEntries(MEASURE_INPUTS.map((m) => [m.id, num($(`mea-${m.id}`)?.value)]).filter(([, v]) => v != null));
    const look = () => {
      const a = alertForMeasure(read(), { birth: ficha(pid)?.data?.birth });
      const key = a ? a.title + a.text : '';
      if (key === shown) return;
      shown = key;
      slot.replaceChildren(a ? alertBox(a) : '');
    };
    const body = h('div', { class: 'stack', style: 'gap:20px', oninput: (e) => { keep(e); look(); } },
      h('p', { class: 'muted t-small' }, 'Rellena solo lo que hayas medido.'),
      h('div', { class: 'grid2 keep2' }, MEASURE_INPUTS.map((m) => field(`mea-${m.id}`, m.label,
        h('div', { class: 'with-unit' },
          h('input', { class: 'input', id: `mea-${m.id}`, type: 'number', inputmode: 'decimal', min: m.min, max: m.max, step: m.step || '1', 'data-guard': '', value: draft(`mea-${m.id}`) }),
          h('span', { class: 'unit' }, m.unit))))),
      slot,
      h('div', { class: 'grid2' },
        field('mea-when', 'Cuándo', h('input', { class: 'input', id: 'mea-when', type: 'datetime-local', value: nowLocalInput(), max: todayISO() + 'T23:59' })),
        field('mea-note', 'Nota (opcional)', h('input', { class: 'input', id: 'mea-note', type: 'text', maxlength: '200', 'data-guard': '', value: draft('mea-note'), placeholder: 'En reposo, tras caminar, en ayunas…' }))),
      errorBox('add-error'));
    setTimeout(look, 0);   // a draft that comes back with such a value says it at once
    return {
      title: 'Medición',
      body,
      foot: foot('Guardar', 'check', () => {
        const metrics = {};
        let first = null;
        const flag = (id, message) => { if (setInvalid(id, message)) first ||= id; };
        for (const m of MEASURE_INPUTS) {
          const el = $(`mea-${m.id}`);
          const v = num(el.value);
          const wrong = el.validity?.badInput ? 'Escribe solo un número.' : v != null && (v < m.min || v > m.max) ? `Tiene que estar entre ${m.min} y ${m.max} ${m.unit}.` : '';
          flag(`mea-${m.id}`, wrong);
          if (!wrong && v != null) metrics[m.id] = v;
        }
        if (!first) {
          if ((metrics.sys == null) !== (metrics.dia == null)) flag(metrics.sys == null ? 'mea-sys' : 'mea-dia', 'La tensión necesita las dos cifras: la alta y la baja.');
          else if (metrics.sys != null && metrics.sys <= metrics.dia) flag('mea-sys', 'La tensión alta tiene que ser mayor que la baja.');
        }
        const when = $('mea-when').value || nowLocalInput();
        flag('mea-when', when > nowLocalInput() ? 'La fecha y la hora no pueden ser futuras.' : '');
        if (first) { showError('add-error', ''); $(first).focus(); return; }
        if (!Object.keys(metrics).length) { showError('add-error', 'Escribe al menos un valor.'); $('mea-sys').focus(); return; }
        submit(async () => {
          await actions.saveSimple(pid, { kind: 'measure', metrics, date: when.slice(0, 10), time: when.slice(11, 16), text: $('mea-note').value.trim() }, 'Medición guardada');
          drafts.clear(pid, 'mea-');
          api.close();
        }, 'Guardando…');
      }),
    };
  }

  function noteForm() {
    const w = whenField('note-when', '¿Cuándo pasó?', { birth: ficha(pid)?.data?.birth });
    w.watch(draft('note-text'), drafts.day(pid, 'note-text'));
    w.restore(choices('note-x').when);
    const remember = () => keepChoices('note-x', { when: w.state() });
    const body = h('div', { class: 'stack', style: 'gap:20px', oninput: (e) => { writing(w)(e); remember(); }, onchange: remember },
      oldDraft('note-text'),
      field('note-text', 'Qué quieres dejar anotado',
        withVoice(h('textarea', { id: 'note-text', maxlength: '8000', 'aria-required': 'true', 'data-guard': '', value: draft('note-text'), placeholder: 'Por ejemplo: en marzo de 2021 me operaron de la vesícula.' }), { pid, key: 'note-text', label: 'Qué quieres dejar anotado' }), { hint: 'Si dices cuándo fue («hace 3 años», «el lunes»), la fecha se pone sola.' }),
      w.node,
      errorBox('add-error'));
    return {
      title: 'Algo que pasó',
      body,
      foot: foot('Guardar', 'check', () => {
        const text = $('note-text').value.trim();
        const bad = needText('note-text', text, 'Cuenta qué pasó.') || (text ? w.error() : null);
        if (bad) { bad.focus(); return; }
        const at = w.value();
        submit(async () => {
          const audio = await saveClips(pid, 'note-text', 'text');
          await actions.saveSimple(pid, { kind: 'note', text, date: at?.date || '', prec: at?.prec || 'day', ...(audio.length ? { audio } : {}) }, 'Nota guardada');
          drafts.clear(pid, 'note-'); dropClips(pid, 'note-', audio);
          api.close();
        }, 'Guardando…');
      }),
    };
  }

  // Told with the voice: the same two kinds of entry, starting from the microphone instead of the keyboard.
  function voiceForm() {
    const w = whenField('voz-when', '¿Cuándo fue, o cuándo empezó?', { birth: ficha(pid)?.data?.birth });
    w.watch(draft('voz-text'), drafts.day(pid, 'voz-text'));
    const was = choices('voz-x');
    w.restore(was.when);
    const kind$ = () => api.el.querySelector('input[name="voz-kind"]:checked')?.value || 'symptom';
    const remember = () => keepChoices('voz-x', { when: w.state(), kind: kind$() === 'note' ? 'note' : '' });
    const body = h('div', { class: 'stack', style: 'gap:20px', oninput: (e) => { writing(w)(e); remember(); }, onchange: remember },
      h('fieldset', { class: 'field plain' },
        h('legend', null, '¿Qué vas a contar?'),
        h('div', { class: 'seg' }, [['symptom', 'Cómo me encuentro'], ['note', 'Algo que pasó']].map(([v, label]) => h('label', null, h('input', { type: 'radio', name: 'voz-kind', value: v, checked: v === (was.kind === 'note' ? 'note' : 'symptom') }), h('span', null, label)))),
        h('span', { class: 'hint' }, 'Síntomas de ahora, o algo de antes: una operación, una enfermedad, lo que hubo en la familia.')),
      field('voz-text', 'Lo que has contado',
        withVoice(h('textarea', { id: 'voz-text', maxlength: '8000', 'data-guard': '', value: draft('voz-text'), placeholder: 'Pulsa el micrófono para grabar o subir un audio. El texto aparecerá aquí y podrás corregirlo.' }), { pid, key: 'voz-text', label: 'Una anotación nueva' }),
        { hint: 'Puedes grabar varios audios seguidos: cada uno añade su texto.' }),
      w.node,
      errorBox('add-error'));
    return {
      title: 'Contarlo con un audio',
      body,
      foot: foot('Guardar', 'check', () => {
        const text = $('voz-text').value.trim();
        const bad = needText('voz-text', text, 'Graba o sube un audio con el botón del micrófono, o escribe lo que quieras contar.') || (text ? w.error() : null);
        if (bad) { bad.focus(); return; }
        const at = w.value(), kind = kind$();
        submit(async () => {
          const audio = await saveClips(pid, 'voz-text', 'text');
          const more = audio.length ? { audio } : {};
          if (kind === 'note') await actions.saveSimple(pid, { kind: 'note', text, date: at?.date || '', prec: at?.prec || 'day', ...more }, 'Nota guardada');
          else await actions.saveSymptom(pid, { text, ended: false, onset: at, date: todayISO(), prec: 'day', intensity: '', ...more });
          drafts.clear(pid, 'voz-'); dropClips(pid, 'voz-', audio);
          api.close();
        }, 'Guardando…');
      }),
    };
  }
}

// ---------- Answers to Claude's questions ----------
export function openAnswers(analysisId) {
  const a = S.analyses.find((x) => x.id === analysisId);
  const questions = a?.result?.preguntas || [];
  if (!questions.length) return;
  const slot = (i) => `ans-${analysisId}-${i}`;
  openDialog({
    title: 'Responde para afinar', key: 'answers', onDiscard: () => { drafts.clear(a.pid, `ans-${analysisId}`); dropClips(a.pid, `ans-${analysisId}-`); },
    dirty: () => hasClips(a.pid, `ans-${analysisId}-`),
    build: (api) => ({
      body: [
        h('p', { class: 'muted' }, 'Contesta las que sepas. Al guardar, Claude repite la valoración con tus respuestas.'),
        questions.map((q, i) => field(`ans-${i}`, q, withVoice(h('textarea', { id: `ans-${i}`, maxlength: '1500', style: 'min-height:72px', 'data-guard': '', value: drafts.get(a.pid, slot(i)), oninput: (e) => drafts.set(a.pid, slot(i), e.target.value) }),
          { pid: a.pid, key: slot(i), label: q, loose: true, about: q }))),
        errorBox('ans-error'),
      ],
      foot: [
        h('button', { type: 'button', class: 'btn', onclick: () => api.requestClose() }, 'Cancelar'),
        h('button', { type: 'button', class: 'btn filled', id: 'ans-save', onclick: async () => {
          const btn = $('ans-save');
          if (isBusy(btn)) return;
          const birth = ficha(a.pid)?.data?.birth;
          const qa = questions.map((q, i) => { const text = $(`ans-${i}`).value.trim(); const g = guessWhen(text, { birth }); return { id: 'r' + i, q, a: text, ...(g ? { date: g.date, prec: g.prec } : {}) }; }).filter((x) => x.a);
          if (!qa.length) { showError('ans-error', 'Responde al menos una pregunta.'); $('ans-0').focus(); return; }
          showError('ans-error', '');
          setBusy(btn, true, 'Guardando…');
          try {
            // The audio of an answer goes with it; one told for a question left empty keeps waiting there.
            const audio = [];
            for (const x of qa) audio.push(...await saveClips(a.pid, slot(Number(x.id.slice(1))), 'qa:' + x.id));
            await actions.saveAnswers(a.pid, analysisId, qa, audio);
            drafts.clear(a.pid, `ans-${analysisId}`); dropClips(a.pid, `ans-${analysisId}-`, audio);
            api.close();
          } catch (e) { setBusy(btn, false); showError('ans-error', e?.copy || 'No se ha podido guardar.'); }
        } }, icon(later() ? 'check' : 'auto_awesome'), h('span', { class: 'lbl' }, later() ? 'Guardar' : 'Guardar y valorar')),
      ],
    }),
  });
  $('ans-0')?.focus();
}

// ---------- One entry ----------
function parseRange(ref, value) {
  const v = num(String(value).replace(/[<>≤≥]/g, '').trim());
  const nums = (String(ref).match(/\d+(?:[.,]\d+)?/g) || []).map((x) => num(x));
  if (v == null || !nums.length) return null;
  let lo, hi;
  if (nums.length >= 2 && nums[0] < nums[1]) [lo, hi] = nums;
  else if (/[<≤]|hasta|menor|inferior/i.test(ref)) { lo = 0; hi = nums[0]; }
  else if (/[>≥]|mayor|superior|desde/i.test(ref)) { lo = nums[0]; hi = nums[0] * 2; }
  else return null;
  const span = hi - lo;
  if (!(span > 0)) return null;
  const from = lo - span * 0.5, to = hi + span * 0.5;
  const pos = Math.min(100, Math.max(0, ((v - from) / (to - from)) * 100));
  return { pos, left: 25, width: 50 };
}

// Roles are spelled out because the narrow layout lays rows out as blocks.
function labTable(values, e) {
  const series = labSeries(e.pid);
  const cell = (cls, ...kids) => h('td', { role: 'cell', class: cls }, kids);
  return h('div', { class: 'lab-wrap' }, h('table', { class: 'lab', role: 'table' },
    h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' },
      ['Parámetro', 'Valor', 'Referencia', 'Estado'].map((t) => h('th', { role: 'columnheader', scope: 'col' }, t)))),
    h('tbody', { role: 'rowgroup' }, values.map((v) => {
      const out = v.estado === 'alto' || v.estado === 'bajo';
      const range = parseRange(v.referencia, v.valor);
      const list = series.get(norm(v.nombre)) || [];
      const at = list.findIndex((x) => x.entryId === e.id);
      const prev = at > 0 ? list[at - 1] : null;
      return h('tr', { role: 'row', class: out ? 'out' : '' },
        cell('n', v.nombre),
        cell('v', out ? '* ' : '', v.valor, v.unidad ? h('small', null, ' ' + v.unidad) : null,
          prev ? h('span', { class: 'prev' }, `antes ${prev.valor} · ${fmtDate(prev.date)}`) : null),
        cell('r', h('span', null, v.referencia || '—'),
          range ? h('div', { class: 'range', 'aria-hidden': 'true' }, h('i', { style: `left:${range.left}%;width:${range.width}%` }), h('b', { style: `left:${range.pos}%` })) : null),
        cell('s', out ? h('span', { class: 'pill err plain' }, v.estado === 'alto' ? 'Alto' : 'Bajo') : v.estado === 'normal' ? h('span', { class: 'pill ok plain' }, 'Normal') : h('span', { class: 'muted' }, '—')));
    }))));
}

const readingNow = (e) => busy() && U.job.entryId === e.id;
const queuedToRead = (e) => U.queue.some((q) => q.entryId === e.id);

function entryBody(e) {
  const k = KINDS[e.kind] || KINDS.note;
  const r = e.reading;
  const parts = [];
  parts.push(h('dl', { class: 'dl' },
    h('dt', null, e.kind === 'file' ? 'Fecha del documento' : e.kind === 'note' || e.ended ? 'Cuándo pasó' : 'Fecha'), h('dd', { class: 'mono' }, fmtWhen(e.date, e.prec) + (e.time ? `, ${e.time}` : '')),
    h('dt', null, 'Registrado'), h('dd', { class: 'mono' }, fmtDateTime(e.createdAt)),
    ...(byText(e) ? [h('dt', null, 'Anotado por'), h('dd', null, byNode(e))] : []),
    h('dt', null, 'Tipo'), h('dd', null, e.kind === 'file' ? (DOC_TYPES[e.docType] || k.one) : k.one)));

  if (e.about) parts.push(h('p', { class: 't-small muted' }, `Contado para: ${e.about}`));
  if (e.kind === 'symptom') {
    if (e.text) parts.push(h('p', { class: 'quote' }, e.text));
    if (sinceText(e) || e.intensity || e.ended) parts.push(h('div', { class: 'row' },
      e.ended ? h('span', { class: 'pill plain' }, 'Ya pasó') : sinceText(e) && h('span', { class: 'pill plain' }, `Empezó: ${sinceText(e)}`),
      e.intensity && h('span', { class: 'pill plain' }, `Intensidad ${INTENSITY[e.intensity]?.toLowerCase() || e.intensity}`)));
  } else if (e.kind === 'answers' || e.kind === 'interview') {
    parts.push(h('div', { class: 'stack' }, (e.qa || []).map((x) => h('div', { class: 'stack tight' }, h('span', { class: 't-small muted' }, x.q), h('span', { class: 'quote' }, x.a), x.date ? h('span', { class: 'pill plain when-pill' }, icon('event'), fmtWhen(x.date, x.prec)) : null))));
  } else if (e.kind === 'pni') {
    parts.push(pniBody(e));
  } else if (e.kind === 'measure') {
    parts.push(h('p', { class: 'mono big' }, measureText(e.metrics || {})));
    if (e.text) parts.push(h('p', { class: 'quote' }, e.text));
  } else if (e.kind === 'note') {
    if (e.text) parts.push(h('p', { class: 'quote' }, e.text));
  } else if (e.kind === 'file') {
    if (e.note) parts.push(h('p', { class: 'quote' }, e.note));
    if (!unread(e)) {
      if (r.legible === false) parts.push(h('div', { class: 'notice warn' }, icon('warning'), h('div', null, 'Claude no ha podido leerlo bien. Sube una foto más nítida o el PDF original en una entrada nueva.')));
      if (r.leidas < r.paginas) parts.push(h('div', { class: 'notice warn' }, icon('warning'), h('div', null, `Claude ha leído ${r.leidas} de las ${r.paginas} páginas del documento original. ${(e.omitted || 0) > 0 ? `Las ${e.omitted} últimas no se guardaron porque caben ${MAX_PAGES} por entrada: si las necesitas, guárdalas como un PDF aparte o hazles foto y súbelas en otra entrada.` : ''}`)));
      if (r.resumen) parts.push(h('div', { class: 'stack tight' }, h('h3', { class: 't-label' }, 'Lo que dice, leído por Claude'), h('p', null, r.resumen)));
      if (r.hallazgos?.length) parts.push(h('ul', { class: 'bullets' }, r.hallazgos.map((t) => h('li', null, icon('chevron_right'), h('span', null, t)))));
      if (r.valores?.length) {
        const n = outOfRange(e).length;
        parts.push(h('div', { class: 'stack' },
          h('div', { class: 'section-head' }, h('h3', { class: 't-label' }, `${r.valores.length} valores`),
            n ? h('span', { class: 'pill err plain' }, `${n} fuera de rango`) : h('span', { class: 'pill ok plain' }, 'Todos en rango')),
          labTable(r.valores, e),
          h('p', { class: 'foot' }, '* Fuera del rango de referencia del laboratorio. Compruébalo con el documento original: la lectura automática puede fallar.')));
      }
    } else {
      const now = readingNow(e), waiting = queuedToRead(e), lost = e.reading?.status === 'missing';
      parts.push(h('div', { class: 'notice' }, icon(lost ? 'error' : 'schedule'), h('div', null,
        h('span', null, lost ? 'Las páginas de este archivo no llegaron a guardarse, así que Claude no puede leerlo. Si lo tienes, súbelo otra vez.'
          : now ? 'Claude lo está leyendo ahora.' : waiting ? 'Está en espera: Claude lo leerá cuando termine lo que tiene entre manos.'
          : later() ? `Este archivo está guardado. Claude lo leerá y lo valorará ${laterText()}.`
          : !S.sample ? 'Este archivo está guardado sin leer: en esta vista Claude no está disponible.'
          : !S.imageLimits && !e.pdfText ? 'Este archivo está guardado sin leer: desde esta vista Claude no puede ver imágenes. Ábrelo donde sí pueda y pulsa «Leer y valorar ahora».'
          : 'Este archivo está guardado, pero Claude aún no lo ha leído.'),
        !lost && !now && !waiting && S.sample && S.canWrite && (S.imageLimits || e.pdfText) ? h('button', { type: 'button', class: 'btn tonal small', id: 'entry-read', onclick: () => actions.readEntry(e.id) }, icon('auto_awesome'), 'Leer y valorar ahora') : null)));
    }
    if (e.files?.length) {
      parts.push(h('div', { class: 'stack' }, h('h3', { class: 't-label' }, e.files.length === 1 ? 'Original' : `${e.files.length} páginas`),
        h('div', { class: 'gallery' }, e.files.map((f, i) => h('button', { type: 'button', 'data-fk': 'pg-' + i, 'aria-label': `Ampliar la página ${i + 1}`, onclick: () => openImage(f.id, f.name || `Página ${i + 1}`) },
          h('img', { src: assetUrl(f.id), 'data-asset': f.id, alt: '', loading: 'lazy' }), icon('zoom_in'))))));
    }
  }

  parts.push(...audioParts(e));

  const notes = addendaOf(e.id);
  if (notes.length) {
    parts.push(h('div', { class: 'stack' }, h('h3', { class: 't-label' }, 'Aclaraciones'),
      notes.map((a) => h('div', { class: 'addendum stack tight' }, h('span', { class: 't-small muted' }, h('span', { class: 'mono' }, fmtDateTime(a.at)), byText(a) ? ' · ' : '', byNode(a)), h('span', { class: 'quote' }, a.text), storedClips(a.audio, { label: 'Audio de la aclaración', host: { coll: 'addenda', doc: a } })))));
  }
  return parts;
}

// The audios of an entry: always there to be heard again. One without text says so and offers to transcribe it.
function audioParts(e) {
  if (!e.audio?.length) return [];
  const pending = new Set(e.voice?.pending || []);
  const out = [];
  if (pending.size) {
    out.push(h('div', { class: 'notice warn', id: 'entry-unheard' }, icon('voice_over_off'), h('div', null,
      h('b', null, pending.size === 1 ? 'Este audio está sin transcribir.' : `${pending.size} audios están sin transcribir.`),
      h('p', null, `Claude no puede tener en cuenta lo que dice hasta que tenga texto.${!S.canWrite ? '' : S.mode === 'owner' ? ' Se transcribe desde la página de la familia; aquí puedes escucharlo y escribir tú lo que dice.' : ' Puedes transcribirlo ahora, desde este o desde cualquier otro dispositivo.'}`))));
  }
  const asked = (c) => (c.slot.startsWith('qa:') ? (e.qa || []).find((x) => x.id === c.slot.slice(3))?.q : '');
  out.push(h('div', { class: 'stack' }, h('h3', { class: 't-label' }, e.audio.length === 1 ? 'Audio original' : `${e.audio.length} audios originales`),
    h('ul', { class: 'clips' }, e.audio.map((c, i) => {
      const name = e.audio.length > 1 ? `Audio ${i + 1}` : 'Audio';
      const late = e.voice?.late.find((t) => t.id === c.late);
      return h('li', { class: 'clip' },
        h('div', { class: 'clip-head' }, icon('graphic_eq'), h('b', null, name),
          pending.has(c.id) ? h('span', { class: 'pill warn' }, 'Sin transcribir') : null,
          pending.has(c.id) && S.canWrite ? h('button', { type: 'button', class: 'btn small filled', 'data-fk': 'tr-' + c.id, id: i ? null : 'entry-transcribe', onclick: () => actions.transcribeEntry(e.id, c.id) }, icon('notes'), S.mode === 'owner' ? 'Escribir lo que dice' : 'Transcribir ahora') : null),
        asked(c) ? h('span', { class: 't-small muted' }, `Respuesta a: ${asked(c)}`) : null,
        player(c, name.toLowerCase()),
        late ? h('span', { class: 't-small muted' }, `Transcrito el ${fmtDateTime(late.at)}`, byText(late) ? ' · ' : '', byNode(late)) : null,
        // What the machine heard is kept next to what the person left written.
        c.auto && !e.text.includes(c.auto) && !(e.qa || []).some((x) => x.a.includes(c.auto)) ? h('details', { class: 'auto-text' }, h('summary', null, 'Ver la transcripción automática, sin corregir'), h('p', { class: 'quote' }, c.auto)) : null);
    }))));
  return out;
}

/** An area with how many of its answers stand out, as text and as dots. */
export const areaRow = (a) => h('li', null, icon(a.icon), h('b', null, a.title),
  h('span', { class: 'dots', 'aria-hidden': 'true' }, Array.from({ length: a.of }, (_, i) => h('i', { class: i < a.out ? 'on' : '' }))),
  h('span', { class: 't-small muted' }, `${a.out} de ${a.of}`));

// Each area with its answers; what stands out is marked, and what changed since the questionnaire before is said.
function pniBody(e) {
  const list = pniOf(e.pid).filter((x) => x.pni.complete && x.id !== e.id && (x.createdAt || '') < (e.createdAt || ''));
  const before = list[0] ? new Map(pniAreas(list[0].pni.answers).flatMap((a) => a.said.map((x) => [x.id, x.a]))) : null;
  const top = pniTop(e.pni.answers);
  return h('div', { class: 'stack', style: 'gap:20px' },
    e.pni.complete ? null : h('div', { class: 'notice' }, icon('history'), h('div', null, `Se guardó a medias, con ${pniCount(e.pni.answers)} respuestas. Al abrir el cuestionario sigues donde estaba.`)),
    top.length ? h('div', { class: 'stack tight' }, h('h3', { class: 't-label' }, 'Lo que más destaca'), h('ul', { class: 'pni-areas' }, top.slice(0, 5).map(areaRow)),
      h('p', { class: 'foot' }, 'Recuento de respuestas, no una puntuación médica.')) : null,
    pniAreas(e.pni.answers).map((a) => h('section', { class: 'stack tight' }, h('h3', { class: 't-label' }, a.title),
      h('dl', { class: 'dl pni-dl' }, a.said.map((x) => { const w = e.pni.whens?.[x.id]; const old = before?.get(x.id); return [h('dt', null, x.q), h('dd', null, h('span', { class: 'quote' + (x.out ? ' stands' : '') }, x.a),
        w ? h('span', { class: 't-small muted' }, ` · ${fmtWhen(w.date, w.prec)}`) : null, old && old !== x.a ? h('span', { class: 't-small muted' }, ` · antes: ${old}`) : null)]; })))));
}

const entrySig = (e) => [JSON.stringify(e), addendaOf(e.id).length, readingNow(e) ? 'r' : queuedToRead(e) ? 'q' : '', !!S.sample, S.canWrite].join('|');

export function openEntry(id) {
  const e = entry(id);
  if (!e) return;
  const api = openDialog({
    title: entryTitle(e), wide: e.kind === 'file', key: 'entry-' + id,
    build: () => ({ body: [h('div', { class: 'stack', style: 'gap:20px', id: 'entry-body' }, entryBody(e)), addendumForm(id)] }),
  });
  api.el.dataset.sig = entrySig(e);
}

function addendumForm(id) {
  const pid = entry(id)?.pid || '';
  if (!S.canWrite) return h('p', { class: 'foot' }, 'Las entradas no se borran ni se cambian: así se conserva el histórico.');
  return h('form', { class: 'stack', novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    const btn = $('addendum-save');
    if (isBusy(btn)) return;
    const box = $('addendum-text');
    const text = box.value.trim();
    if (setInvalid('addendum-text', text ? '' : 'Escribe la aclaración antes de guardarla.')) { box.focus(); return; }
    showError('addendum-error', '');
    setBusy(btn, true, 'Guardando…');
    // Only what was saved is cleared: anything typed meanwhile stays in the box.
    try {
      const audio = await saveClips(pid, 'add-' + id, 'text');
      await actions.addAddendum(id, text, audio);
      dropClips(pid, 'add-' + id, audio);
      if (box.value.trim() === text) { box.value = ''; drafts.clear(pid, 'add-' + id); }
    } catch (e) { showError('addendum-error', e?.copy || 'No se ha podido guardar.'); }
    setBusy(btn, false);
  } },
    field('addendum-text', 'Añadir una aclaración',
      withVoice(h('textarea', { id: 'addendum-text', maxlength: '1500', style: 'min-height:72px', 'data-guard': '', value: drafts.get(pid, 'add-' + id), oninput: (e) => drafts.set(pid, 'add-' + id, e.target.value), placeholder: 'Si algo cambió o te equivocaste al anotarlo, escríbelo aquí.' }),
        { pid, key: 'add-' + id, label: 'Aclaración', loose: true, about: `Aclaración de «${entryTitle(entry(id) || {})}»` }),
      { hint: 'Las entradas no se borran ni se cambian: así se conserva el histórico. La aclaración se añade con su fecha.' }),
    errorBox('addendum-error'),
    h('div', null, h('button', { type: 'submit', class: 'btn tonal small', id: 'addendum-save' }, icon('add_comment'), h('span', { class: 'lbl' }, 'Guardar aclaración'))));
}

/** Keeps an open entry in step with the store without touching the aclaración box. */
export function refreshEntryDialogs() {
  for (const dlg of document.querySelectorAll('dialog.dlg[data-key^="entry-"]')) {
    const id = dlg.dataset.key.slice(6);
    const e = entry(id);
    const body = dlg.querySelector('#entry-body');
    if (!e || !body) continue;
    const sig = entrySig(e);
    if (dlg.dataset.sig === sig) continue;
    const a = document.activeElement;
    const key = body.contains(a) ? focusKey(a) : null;
    body.replaceChildren(...entryBody(e).filter(Boolean));
    const title = dlg.querySelector('.dlg-head h2');
    if (title && title.textContent !== entryTitle(e)) title.textContent = entryTitle(e);
    if (key) (focusByKey(key, body) || dlg.querySelector('.icon-btn'))?.focus({ preventScroll: true });
    dlg.dataset.sig = sig;
  }
}

function openImage(id, title) {
  const view = h('div', { class: 'viewer', tabindex: '0', role: 'group', 'aria-label': 'Imagen; desplázala con las flechas' }, h('img', { src: assetUrl(id), 'data-asset': id, alt: title }));
  const api = openDialog({
    title, wide: true,
    build: () => ({
      body: [],
      foot: [h('button', { type: 'button', class: 'btn', 'aria-pressed': 'false', onclick: (e) => {
        e.currentTarget.setAttribute('aria-pressed', String(view.classList.toggle('zoom')));
      } }, icon('zoom_in'), 'Ampliar')],
    }),
  });
  api.el.querySelector('.dlg-body').replaceWith(view);
}

// ---------- Person ----------
export function openPerson() {
  openDialog({
    title: 'Añadir persona', key: 'person', pid: '',
    build: (api) => ({
      body: [
        h('form', { id: 'person-form', class: 'stack', style: 'gap:20px', novalidate: true, onsubmit: (e) => { e.preventDefault(); actions.submitPerson('person', api); } }, personFields('person')),
        S.people && S.me ? h('p', { class: 'hint', id: 'person-who' }, 'Lo verás solo tú, hasta que lo compartas. Si es de una persona adulta que tendrá su cuenta, es mejor que lo cree ella con la suya; si lo creas tú, luego podrás dárselo.') : null,
        errorBox('person-error'),
      ],
      foot: [
        h('button', { type: 'button', class: 'btn', onclick: () => api.requestClose() }, 'Cancelar'),
        h('button', { type: 'submit', form: 'person-form', class: 'btn filled', id: 'person-save' }, icon('person_add'), 'Crear su cuaderno'),
      ],
    }),
  });
  $('person-name')?.focus();
}

// ---------- Ficha version ----------
export function openVersion(fid) {
  const v = S.fichas.find((f) => f.id === fid);
  if (!v) return;
  const versions = fichaVersions(v.pid);
  const prev = versions[versions.findIndex((x) => x.id === fid) + 1];
  const rows = FICHA.flatMap((s) => s.fields).map((field$) => {
    const now = fieldText(field$, v.data?.[field$.id]);
    const before = prev ? fieldText(field$, prev.data?.[field$.id]) : null;
    if (!now && !before) return null;
    const changed = prev && now !== before;
    return [h('dt', null, field$.label), h('dd', null, h('span', { class: 'quote' }, now || '—'), changed ? h('span', { class: 'pill pri plain', style: 'margin-left:8px' }, before ? (now ? 'Cambiado' : 'Quitado') : 'Nuevo') : null)];
  }).filter(Boolean);
  openDialog({
    title: `Ficha del ${fmtDateTime(v.savedAt)}`, wide: true,
    build: () => ({ body: [rows.length ? h('dl', { class: 'dl' }, rows) : h('p', { class: 'muted' }, 'Esta versión se guardó vacía.'),
      v.audio?.length ? h('div', { class: 'stack' }, h('h3', { class: 't-label' }, 'Contado con un audio en esta versión'),
        storedClips(v.audio, { host: { coll: 'fichas', doc: v }, said: (c) => h('span', { class: 't-small muted' }, FICHA_FIELDS.find((f) => 'f:' + f.id === c.slot)?.label || '') })) : null] }),
  });
}

// ---------- Privacy ----------
export function openPrivacy() {
  openDialog({
    title: 'Privado y sin borrar', pid: '',
    build: (api) => ({
      body: h('div', { class: 'stack', style: 'gap:16px' },
        h('ul', { class: 'bullets' },
          h('li', null, icon('lock'), h('span', null, h('strong', null, 'Cada cuaderno lo ve solo quien su dueño elige. '), 'Lo compartes y lo dejas de compartir cuando quieras, desde el Resumen. Quien se registra no ve nada hasta que se aprueba su cuenta, y entonces solo ve lo suyo y lo que compartan con esa persona. Los datos están en una base de datos propia de la familia (Supabase), no en ninguna cuenta de Claude.')),
          h('li', null, icon('history'), h('span', null, h('strong', null, 'Nada se borra. '), 'Cada entrada guarda cuándo pasó (aunque sea aproximado) y cuándo se anotó. Las correcciones se añaden como aclaraciones, la ficha conserva todas sus versiones y una prueba descartada se puede recuperar.')),
          h('li', null, icon('auto_awesome'), h('span', null, h('strong', null, 'Claude solo interviene cuando toca. '), 'Lee la ficha y el historial de una persona cuando se pide una valoración, se anotan síntomas, se sube un documento, se contesta al asistente o se completa el cuestionario PNI. Lo hace desde el cuaderno de Claude de quien lo gestiona, con su cuenta.')),
          h('li', null, icon('stethoscope'), h('span', null, h('strong', null, 'Orienta, no diagnostica. '), 'Las valoraciones son hipótesis para hablar con tu médico. Ante un dolor fuerte, dificultad para respirar o cualquier señal de alarma, llama al 112.'))),
        h('p', { class: 'foot' }, 'Las valoraciones se hacen desde la cuenta de quien gestiona el cuaderno. Su página no le enseña los cuadernos que no se comparten con esa persona, pero la base de datos es suya y, con conocimientos técnicos, podría llegar a ellos.')),
      foot: [h('button', { type: 'button', class: 'btn filled', onclick: () => api.close() }, 'Entendido')],
    }),
  });
}

// ---------- Report fallback ----------
export function openReport(text) {
  openDialog({
    title: 'Informe para el médico', wide: true,
    build: (api) => ({
      body: [
        h('p', { class: 'muted' }, 'No se ha podido copiar automáticamente. Selecciona el texto y cópialo.'),
        field('report-text', 'Informe', h('textarea', { id: 'report-text', readonly: true, class: 'report', value: text })),
      ],
      foot: [h('button', { type: 'button', class: 'btn filled', onclick: () => api.close() }, 'Cerrar')],
    }),
  });
  $('report-text')?.select();
}

// ---------- Family members (Claude notebook only) ----------
const MEMBER_STATE = { pendiente: ['Pendiente', 'warn'], aprobado: ['Aprobada', 'ok'], rechazado: ['Sin acceso', 'err'] };
export function openFamily() {
  let list = actions.members?.() || [];
  let busyId = '';
  let errText = '';
  let confirming = '';    // the account whose approval is being confirmed
  let focusNext = null;   // where focus goes after the list is painted again
  const box = h('div', { class: 'stack', style: 'gap:16px', id: 'family-body' });
  const paint = () => {
    const a = document.activeElement;
    const key = focusNext || (box.contains(a) ? focusKey(a) : null);
    focusNext = null;
    // Whoever has waited longest comes first.
    const waiting = list.filter((m) => m.status === 'pendiente').sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    const rest = list.filter((m) => m.status !== 'pendiente');
    const row = (m) => {
      const [label, pill] = MEMBER_STATE[m.status] || MEMBER_STATE.pendiente;
      const who = m.name || m.email;
      const code = m.status === 'pendiente' ? approvalCode(m) : memberCode(m.user_id);
      const again = m.status === 'pendiente' && m.relinked;   // Google came to an account that already existed
      const decide = async (status) => {
        if (busyId) return;
        busyId = m.user_id; errText = ''; confirming = ''; paint();
        try {
          await actions.decide(m.user_id, status);
          list = actions.members();
          // Focus stays with this person (now in its new place), never on the next person's buttons.
          focusNext = { fk: `who-${m.user_id}` };
          announce(`${who}: ${status === 'aprobado' ? 'aprobada' : 'sin acceso'}.`);
        } catch { errText = 'No se ha podido guardar. Vuelve a intentarlo.'; focusNext = { fk: `m-${m.user_id}-${status}` }; }
        busyId = ''; paint();
      };
      const act = (status, text, cls, ico, run) => h('button', {
        type: 'button', class: 'btn small ' + cls, 'data-fk': `m-${m.user_id}-${status}`, 'aria-label': `${text}: ${who}`,
        'aria-disabled': busyId ? 'true' : null,
        onclick: run || (() => decide(status)),
      }, ico ? icon(ico) : null, text);
      const asking = confirming === m.user_id;
      const revoking = confirming === 'revoke:' + m.user_id;
      return h('li', { class: 'member' + (asking || revoking ? ' asking' : '') },
        h('div', { class: 'member-who', tabindex: '-1', 'data-fk': `who-${m.user_id}` },
          h('b', null, (m.name || 'Sin nombre') + (m.user_id === S.me ? ' (tú)' : '')),
          h('span', { class: 't-small muted' }, `${m.email} · desde el ${fmtDate(m.created_at)}`),
          h('span', { class: 't-small' }, 'Código: ', h(m.status === 'pendiente' ? 'strong' : 'span', { class: 'member-code' }, code))),
        h('span', { class: `pill ${pill} plain` }, label),
        again && !asking ? h('p', { class: 't-small relinked' }, `Esta cuenta ya existía${m.old_name && m.old_name !== m.name ? ` (a nombre de ${m.old_name})` : ''} y ahora ha entrado con Google. Si la apruebas, verá los cuadernos que ya veía. Pídele el código que ve ahora mismo: el que te diera antes no vale.`) : null,
        confirming === 'notme:' + m.user_id
          ? h('div', { class: 'member-confirm', role: 'group', 'aria-label': 'Confirmar: no es mi cuenta' },
            h('p', { class: 't-small', tabindex: '-1', 'data-fk': `nconf-${m.user_id}` }, 'Volverás a elegir cuál es tu cuenta, y aquí verás los cuadernos de la que elijas.'),
            h('div', { class: 'row member-act' },
              act('change', 'Elegir otra', 'filled', 'account_circle', choose),
              act('cancel', 'Cancelar', '', null, () => { confirming = ''; focusNext = { fk: `m-${m.user_id}-notme` }; paint(); })))
          : revoking
          ? h('div', { class: 'member-confirm', role: 'group', 'aria-label': `Confirmar: quitar el acceso a ${who}` },
            h('p', { class: 't-small', tabindex: '-1', 'data-fk': `rconf-${m.user_id}` }, `¿Quitar el acceso a ${who}? Dejará de ver todos los cuadernos, en un minuto como mucho. Lo que anotó se queda y podrás devolverle el acceso cuando quieras.${owns(m.user_id)}`),
            h('div', { class: 'row member-act' },
              act('rechazado', 'Sí, quitar el acceso', 'filled', 'block'),
              act('cancel', 'Cancelar', '', null, () => { confirming = ''; focusNext = { fk: `m-${m.user_id}-revoke` }; paint(); })))
          : asking
          ? h('div', { class: 'member-confirm', role: 'group', 'aria-label': `Confirmar la aprobación de ${who}` },
            h('p', { class: 't-small', id: `conf-${m.user_id}`, tabindex: '-1', 'data-fk': `conf-${m.user_id}` }, again ? `Pregunta a ${m.old_name || who} qué código ve ahora mismo en su pantalla: tiene que ser ` : `Antes de aprobar, pregunta a ${who} su código: tiene que ser `, h('strong', { class: 'member-code' }, code),
              '. Si no coincide, alguien está usando su nombre o su correo.'),
            h('div', { class: 'row member-act' },
              act('aprobado', 'Sí, coincide: aprobar', 'filled', 'check'),
              act('cancel', 'Cancelar', '', null, () => { confirming = ''; focusNext = { fk: `m-${m.user_id}-ask` }; paint(); })))
          : h('div', { class: 'row member-act' },
            m.status !== 'aprobado' ? act('ask', 'Aprobar', 'filled', 'check', () => { if (busyId) return; confirming = m.user_id; focusNext = { fk: `conf-${m.user_id}` }; paint(); }) : null,
            m.status === 'pendiente' ? act('rechazado', 'Rechazar', '', null) : null,
            m.user_id === S.me && S.source?.setManager ? act('notme', 'No es mi cuenta', '', null, () => { if (busyId) return; confirming = 'notme:' + m.user_id; focusNext = { fk: `nconf-${m.user_id}` }; paint(); }) : null,
            m.status === 'aprobado' && m.user_id !== S.me ? act('revoke', 'Quitar acceso', '', null, () => { if (busyId) return; confirming = 'revoke:' + m.user_id; focusNext = { fk: `rconf-${m.user_id}` }; paint(); }) : null));
    };
    box.replaceChildren(...[
      h('p', { class: 'muted' }, 'Comparte el enlace de la web del cuaderno con la familia. Cada persona crea su cuenta y ve en pantalla un código: compruébalo con ella antes de aprobarla. Una cuenta aprobada solo ve los cuadernos que crea y los que se comparten con ella. Quitar el acceso no borra nada de lo que anotó.'),
      !S.me && S.source?.setManager && list.some((m) => m.status === 'aprobado') ? h('div', { class: 'notice', id: 'family-who' }, icon('account_circle'), h('div', { class: 'stack tight' },
        h('p', null, 'Falta decir cuál es tu cuenta. Hasta entonces aquí solo ves los cuadernos creados desde esta página que no son de nadie.'),
        h('div', null, h('button', { type: 'button', class: 'btn small tonal', id: 'family-choose', onclick: choose }, 'Elegir mi cuenta')))) : null,
      S.me ? h('p', { class: 'muted', id: 'family-hidden' }, 'Los cuadernos que no se comparten contigo no salen aquí, ni se dice de quién son. Claude los valora igual, y el resultado solo lo ve quien tiene acceso.') : null,
      h('div', { class: 'notice err', id: 'family-error', role: 'alert', hidden: !errText }, icon('error'), h('span', null, errText)),
      h('p', { class: 'sr-only', id: 'family-live', role: 'status' }),
      h('section', { class: 'stack tight' }, h('h3', { class: 't-title' }, waiting.length ? `Esperan aprobación (${waiting.length})` : 'Nadie espera aprobación'),
        waiting.length ? h('ul', { class: 'members' }, waiting.map(row)) : null),
      ...(rest.length ? [h('section', { class: 'stack tight' }, h('h3', { class: 't-title', tabindex: '-1', 'data-fk': 'accounts-title' }, 'Cuentas'), h('ul', { class: 'members' }, rest.map(row)))] : []),
      ...((o) => (o.length ? [h('section', { class: 'stack tight' }, h('h3', { class: 't-title' }, 'Cuadernos que nadie gestiona ahora'), h('ul', { class: 'members' }, o))] : []))(orphans())].filter(Boolean));
    if (key) (focusByKey(key, box) || box.querySelector('button'))?.focus({ preventScroll: false });
    if (pendingAnnounce) { const live = $('family-live'); if (live) setTimeout(() => { live.textContent = pendingAnnounce; pendingAnnounce = ''; }, 50); }
  };
  // Only what can be known here is told about an account's notebooks: those that are shared with whoever runs this one.
  // Of the rest nothing is said, not even whether there are any: just how it works, always the same.
  const REST = ' Si tiene cuadernos que no ves, siguen guardados: los ven las mismas personas que hasta ahora y volverán a ser suyos al devolverle el acceso.';
  function owns(id) {
    const names = S.profiles.filter((p) => S.owners.get(p.id)?.id === id).map((p) => p.name);
    return (names.length ? ` ${names.length === 1 ? 'El cuaderno' : 'Los cuadernos'} de ${names.join(', ')} ${names.length === 1 ? 'es suyo: quien ya lo ve lo seguirá viendo' : 'son suyos: quien ya los ve los seguirá viendo'}, y desde aquí podrás ponerlo a cargo de una de esas personas mientras tanto.` : '') + REST;
  }
  /** Notebooks whose owner has no access, each with who may take charge of it meanwhile: only someone who already sees it. */
  function orphans() {
    if (!S.me) return [];
    return [...S.owners].filter(([, o]) => !o.active).map(([pid, o]) => ({ pid, to: (S.people?.get(pid) || []).filter((x) => x.id !== o.id) })).filter((x) => x.to.length).map(({ pid, to }) => {
      const seen = S.profiles.some((p) => p.id === pid);
      const what = seen ? `El cuaderno de ${profile(pid).name}` : 'Un cuaderno que no ves';
      const key = 'give:' + pid;
      const asked = confirming.startsWith(key + ':') && to.find((x) => confirming === `${key}:${x.id}`);
      const name = (x) => accountName(x.id, x.name);
      return h('li', { class: 'member orphan' },
        h('p', { class: 't-small', tabindex: '-1', 'data-fk': key }, asked
          ? `${asked.id === S.me ? '¿Quedarte tú a cargo' : `¿Poner a ${name(asked)} a cargo`} de ${seen ? `este cuaderno (${profile(pid).name})` : 'este cuaderno'}? ${asked.id === S.me ? 'Decidirás' : 'Decidirá'} quién lo ve hasta que quien lo creó recupere el acceso; entonces volverá a ser suyo.`
          : `${what}: quien lo creó no tiene acceso ahora. Alguien que ya lo ve puede quedarse a cargo:`),
        h('div', { class: 'row member-act' }, asked ? [
          h('button', { type: 'button', class: 'btn small filled', id: 'orphan-yes', 'aria-disabled': busyId ? 'true' : null, onclick: async () => {
            if (busyId) return;
            busyId = pid; errText = ''; paint();
            try { await actions.share(pid, asked.id, 'dueno'); announce(asked.id === S.me ? 'Hecho: ahora está a tu cargo.' : `Hecho: ahora está a cargo de ${name(asked)}.`); } catch (e) { if (e?.code !== 'stale') errText = 'No se ha podido guardar. Vuelve a intentarlo.'; }
            busyId = ''; confirming = ''; focusNext = { fk: 'accounts-title' }; paint();
          } }, icon('check'), 'Sí'),
          h('button', { type: 'button', class: 'btn small', onclick: () => { confirming = ''; focusNext = { fk: key }; paint(); } }, 'Cancelar'),
        ] : to.map((x) => h('button', { type: 'button', class: 'btn small tonal', 'aria-disabled': busyId ? 'true' : null, onclick: () => { if (busyId) return; confirming = `${key}:${x.id}`; focusNext = { fk: key }; paint(); } }, x.id === S.me ? 'Quedármelo' : name(x)))));
    });
  }
  const choose = async () => { try { errText = ''; await actions.changeAccount(); } catch { confirming = ''; errText = 'No se ha podido abrir la lista de cuentas. Comprueba la conexión y vuelve a intentarlo.'; paint(); } };
  let pendingAnnounce = '';
  const announce = (text) => { pendingAnnounce = text; };
  paint();
  actions.membersChanged = (next) => { list = next; if (box.isConnected) paint(); };
  actions.refreshMembers?.().catch(() => {});
  openDialog({
    title: 'Familia', key: 'family', pid: '',
    build: (api) => ({ body: box, foot: [h('button', { type: 'button', class: 'btn filled', onclick: () => api.close() }, 'Hecho')] }),
  });
}

// ---------- Who sees a notebook ----------
export function openShare(pid) {
  const p = profile(pid);
  if (!p || !seenBy(pid)) return;
  const nombre = p.name;
  let asking = null;      // { id, role }: the change being confirmed
  let busyNow = false, errText = '', focusNext = null, shown = '';
  let dialog = null;
  const box = h('div', { class: 'stack', style: 'gap:16px', id: 'share-body' });
  const said = h('p', { class: 'share-said', id: 'share-said', role: 'status' });   // one and the same all along, so it is read out
  const tell = (t) => { said.replaceChildren(...(t ? [icon('check_circle'), h('span', null, t)] : [])); };
  const ASK = {
    comparte: (n) => [`¿Compartir el cuaderno de ${nombre} con ${n}? Verá todo lo anotado, también lo de antes, y podrá añadir cosas.`, 'Sí, compartir', 'group'],
    fuera: (n) => [`¿Dejar de compartirlo con ${n}? Ya no lo verá. Lo que anotó se queda en el cuaderno.`, 'Sí, dejar de compartir', 'block'],
    dueno: (n) => [`¿Dar este cuaderno a ${n}? Será quien decida quién lo ve. Tú seguirás viéndolo, si no te lo quita.`, 'Sí, dárselo', 'check'],
    dejar: () => [`¿Dejar de ver el cuaderno de ${nombre}? Para volver a verlo tendrán que compartirlo contigo otra vez.`, 'Sí, dejar de verlo', 'logout'],
  };
  const run = async (id, role, text) => {
    if (busyNow) return;
    busyNow = true; errText = ''; paint();
    try {
      let late; await Promise.race([actions.share(pid, id, role === 'dejar' ? 'fuera' : role), new Promise((_, no) => { late = setTimeout(() => no({ code: 'unavailable' }), 30000); })]).finally(() => clearTimeout(late));
      if (!seenBy(pid)?.list.some((x) => x.id === S.me)) { dialog?.close(); return; }   // (said by the page, which also hands back what was half written)
      asking = null; focusNext = { fk: 'share-title' };
      busyNow = false; paint(); tell(text);
      if (!box.isConnected && text) actions.say(text);   // closed meanwhile: the page says it
      return;
    } catch (e) {
      if (e?.code === 'no_account') { asking = null; focusNext = { fk: 'share-title' }; errText = 'Esa persona ya no tiene acceso a la web, así que no se puede compartir con ella.'; actions.refreshNames?.().then(() => { if (box.isConnected && !busyNow) paint(); }, () => {}); }
      else if (e?.code === 'stale') { asking = null; focusNext = { fk: 'share-title' }; errText = `${text || 'Hecho.'} Está guardado, pero ahora no se puede leer la lista: se pondrá al día en cuanto haya conexión.`; }
      else errText = e?.code === 'unavailable' ? 'No se ha podido confirmar si se ha guardado. Comprueba la conexión y vuelve a pulsarlo: repetirlo no cambia nada si ya estaba hecho.' : 'No se ha podido cambiar: puede que su dueño lo haya cambiado mientras tanto. Cierra y vuelve a abrirlo.';
    }
    busyNow = false; paint();
    if (!box.isConnected) actions.say(errText);
  };
  const paint = () => {
    const a = document.activeElement;
    const key = focusNext || (box.contains(a) ? focusKey(a) : null);
    focusNext = null;
    const s = seenBy(pid);
    if (!s) return;
    shown = JSON.stringify([s, [...S.names]]);
    if (asking && asking.role !== 'comparte' && asking.role !== 'dejar' && ![...s.list, ...s.away].some((x) => x.id === asking.id)) asking = null;   // they have left in the meantime
    const ask = (id, role) => () => { if (busyNow) return; asking = { id, role }; tell(''); errText = ''; focusNext = { fk: 'share-ask' }; paint(); };
    const btn = (id, role, text, who, cls = '') => h('button', { type: 'button', class: 'btn small ' + cls, 'data-fk': `s-${role}-${id}`, 'aria-label': `${text}: ${who}`, 'aria-disabled': busyNow ? 'true' : null, onclick: ask(id, role) }, text);
    const confirm = (id, n) => {
      const [text, yes, ico] = ASK[asking.role](n);
      const done = { comparte: `Compartido con ${n}.`, fuera: `${n} ya no lo ve.`, dueno: `Ahora el cuaderno es de ${n}.`, dejar: '' }[asking.role];
      return h('div', { class: 'member-confirm', role: 'group', 'aria-label': 'Confirmar' },
        h('p', { class: 't-small', tabindex: '-1', 'data-fk': 'share-ask' }, text),
        h('div', { class: 'row member-act' },
          h('button', { type: 'button', class: 'btn small filled', id: 'share-yes', 'data-label': busyNow ? yes : null, 'aria-disabled': busyNow ? 'true' : null, onclick: () => run(id, asking.role, done) }, icon(ico), busyNow ? 'Guardando…' : yes),
          h('button', { type: 'button', class: 'btn small', 'aria-disabled': busyNow ? 'true' : null, onclick: () => { if (busyNow) return; focusNext = { fk: `s-${asking.role}-${id}` }; asking = null; paint(); } }, 'Cancelar')));
    };
    const row = (id, n, state, acts) => h('li', { class: 'member' + (asking?.id === id ? ' asking' : !state && acts?.filter(Boolean).length === 1 ? ' one' : '') },
      h('div', { class: 'member-who' }, h('b', null, h('bdi', null, n))),
      state ? h('span', { class: 'pill plain' + (state === 'Lo gestiona' || state === 'Es tuyo' ? ' ok' : '') }, state) : null,
      asking?.id === id ? confirm(id, n) : acts?.some(Boolean) ? h('div', { class: 'row member-act' }, acts) : null);
    const orphan = !s.owner && S.mode === 'owner';   // (only whoever runs the notebook may, and only to someone who already sees it)
    const inside = new Set([...s.list, ...s.away].map((x) => x.id));
    const outside = [...S.names].filter(([id]) => !inside.has(id) && id !== S.me).map(([id, n]) => ({ id, name: accountName(id, n) })).sort((x, y) => x.name.localeCompare(y.name, 'es'));
    box.replaceChildren(...[
      h('p', { class: 'muted', tabindex: '-1', 'data-fk': 'share-title' }, s.mine ? `El cuaderno de ${nombre} es tuyo: tú decides quién lo ve. Quien lo ve también puede añadir cosas.`  : s.owner ? `Este cuaderno es de ${s.owner.name}, que decide quién lo ve.` : orphan ? 'Quien lo creó no tiene acceso ahora. Una de las personas que lo ven puede quedarse a cargo mientras tanto.' : 'Quien lo creó no tiene acceso ahora. Quien gestiona la web puede ponerlo a cargo de una de las personas que lo ven.'),
      h('div', { class: 'notice err', id: 'share-error', role: 'alert', hidden: !errText }, icon('error'), h('span', null, errText)),
      said,
      h('section', { class: 'stack tight' }, h('h3', { class: 't-title' }, 'Lo ven'),
        h('ul', { class: 'members' }, s.list.map((x) => {
          const n = x.id === S.me ? 'Tú' : x.name;
          const own = x.role === 'dueno';
          return row(x.id, n, own ? (x.id === S.me ? 'Es tuyo' : 'Lo gestiona') : '', [
            s.mine && !own ? btn(x.id, 'fuera', 'Dejar de compartir', n) : null,
            (s.mine || orphan) && !own ? btn(x.id, 'dueno', x.id === S.me ? 'Quedármelo' : 'Darle el cuaderno', n) : null,
            !own && x.id === S.me ? btn(x.id, 'dejar', 'Dejar de verlo', nombre) : null,
          ]);
        }), s.away.map((x) => row(x.id, x.name, 'Sin acceso ahora', [s.mine && !x.was ? btn(x.id, 'fuera', 'Dejar de compartir', x.name) : null]))),
        s.away.length ? h('p', { class: 't-small muted', id: 'share-away' }, s.away.some((x) => x.was) ? 'Quien está sin acceso no lo ve ahora. Este cuaderno lo creó una de esas personas: si recupera el acceso, volverá a ser suyo.' : 'Quien está sin acceso no lo ve ahora. Si le devuelven el acceso, volverá a verlo.') : null),
      s.mine ? h('section', { class: 'stack tight' }, h('h3', { class: 't-title' }, 'Compartir con'),
        outside.length ? h('ul', { class: 'members' }, outside.map((x) => row(x.id, x.name, '', [btn(x.id, 'comparte', 'Compartir', x.name, 'tonal')])))
          : h('p', { class: 'muted', id: 'share-nobody' }, S.names.size > 1 ? 'Ya lo compartes con todas las cuentas aprobadas.' : 'Todavía no hay más cuentas aprobadas. Pasa el enlace del cuaderno a quien quieras: cuando cree su cuenta y se apruebe, aparecerá aquí.')) : null,
      limitNote()].filter(Boolean));
    if (key) (focusByKey(key, box) || box.querySelector('[data-fk="share-title"]'))?.focus({ preventScroll: false });
  };
  paint();
  openDialog({
    title: `Quién ve el cuaderno de ${nombre}`, key: 'share', pid,
    build: (api) => { dialog = api; return { body: box, foot: [h('button', { type: 'button', class: 'btn filled', onclick: () => api.requestClose() }, 'Hecho')] }; },
  });
  box.refresh = () => { const now = JSON.stringify([seenBy(pid), [...S.names]]); if (now !== shown && !busyNow) paint(); };   // somebody else changed it meanwhile
  actions.refreshNames?.().then(() => { if (box.isConnected && !busyNow) paint(); }, () => {});
}

/** An open «Quién ve…» follows what others change. */
export const refreshShare = () => document.querySelector('dialog[open] #share-body')?.refresh?.();

/**
 * A notebook stopped being shared while something was half done in it: the text and the audios go back to whoever
 * made them. They stay on the device until this is closed, and closing it without having taken them is asked first.
 */
export function openLostText({ said, text, clips = [], files = [], forget }) {
  const taken = new Set();
  const all = () => (text ? taken.has('text') : true) && clips.every((c) => taken.has(c.id)) && files.every((f) => taken.has(f));
  const urls = [];
  const api = openDialog({
    title: 'Ya no puedes escribir aquí', key: 'lost', pid: '',
    dirty: () => !all(), guardText: 'Si lo cierras, se borra de este dispositivo. ¿Cerrarlo sin guardarlo aparte?', keepText: 'Volver', dropText: 'Cerrar y borrar', toTitle: true,
    build: (dlg) => {
      const done = h('p', { class: 'share-said', role: 'status' });
      const link = (blob, name, key, what) => { const url = URL.createObjectURL(blob); urls.push(url); return h('a', { class: 'btn small tonal', href: url, download: name, 'aria-label': `Descargar ${what}`, onclick: () => { taken.add(key); } }, icon('download'), 'Descargar'); };
      const ext = (m) => (/mp4|m4a|aac/.test(m) ? 'm4a' : /ogg/.test(m) ? 'ogg' : /mpeg|mp3/.test(m) ? 'mp3' : /wav/.test(m) ? 'wav' : 'webm');
      const what = [text ? 'el texto' : '', clips.length ? (clips.length === 1 ? 'el audio' : 'los audios') : '', files.length ? (files.length === 1 ? 'el archivo' : 'los archivos') : ''].filter(Boolean);
      const list = what.length > 1 ? `${what.slice(0, -1).join(', ')} y ${what.at(-1)}` : what[0] || '';
      return { body: h('div', { class: 'stack' }, h('p', null, `${said} Lo que tenías a medias no se ha guardado en él. Si quieres conservar ${list}, ${text && what.length > 1 ? 'cópialo y descárgalo' : text ? 'cópialo' : 'descárgalo'} ahora.`),
        text ? field('lost-text', 'Tu texto', h('textarea', { id: 'lost-text', readonly: true, class: 'report', value: text })) : null,
        clips.length ? h('ul', { class: 'stack tight', id: 'lost-clips' }, clips.map((c, i) => h('li', { class: 'row' }, player(c, `Audio ${i + 1}`), link(c.blob, `audio-${i + 1}.${ext(c.mime)}`, c.id, `el audio ${i + 1}`)))) : null,
        files.length ? h('ul', { class: 'stack tight', id: 'lost-files' }, files.map((f) => h('li', { class: 'row lost-file' }, h('span', null, f.name), link(f, f.name || 'foto.jpg', f, f.name || 'la foto')))) : null, done),
      foot: [h('button', { type: 'button', class: 'btn', onclick: () => dlg.requestClose() }, 'Cerrar'),
        text ? h('button', { type: 'button', class: 'btn filled', id: 'lost-copy', onclick: async () => { taken.add('text'); try { await navigator.clipboard.writeText(text); done.textContent = 'Copiado.'; } catch { $('lost-text').select(); done.textContent = 'Selecciónalo y cópialo a mano.'; } } }, icon('content_copy'), 'Copiar') : null] };
    },
  });
  api.el.addEventListener('close', () => { for (const u of urls) URL.revokeObjectURL(u); forget?.(); });
}

/** «Salir» with something unsaved on this device: what it is, and that leaving wipes it. Nothing goes without a yes. */
export function openLeaving(lines, leave) {
  openDialog({
    title: 'Tienes cosas sin guardar', key: 'leaving', pid: '',
    build: (api) => ({
      body: h('div', { class: 'stack' },
        h('p', null, 'En este dispositivo hay cosas que aún no has guardado en el cuaderno:'),
        h('ul', { class: 'plain-list', id: 'leaving-list' }, lines.map((t) => h('li', null, t))),
        h('div', { class: 'notice warn', role: 'alert' }, icon('warning'), h('div', null, 'Si sales, se borran de este dispositivo y no se pueden recuperar. Lo que ya está guardado en el cuaderno no se toca.'))),
      foot: [
        h('button', { type: 'button', class: 'btn tonal', id: 'leaving-stay', onclick: () => api.close() }, 'Volver y guardarlo'),
        h('button', { type: 'button', class: 'btn', id: 'leaving-go', onclick: () => leave() }, icon('logout'), 'Salir y borrarlo'),
      ],
    }),
  });
  setTimeout(() => $('leaving-stay')?.focus(), 30);
}

// ---------- Account (family page only) ----------
export function openAccount() {
  const me = U.me || {};
  openDialog({
    title: 'Tu cuenta', key: 'account', pid: '',
    build: (api) => ({
      body: h('div', { class: 'stack' },
        h('p', null, h('b', null, me.name || 'Sin nombre'), h('br'), h('span', { class: 'muted' }, me.email || '')),
        me.id ? h('p', { class: 't-small' }, 'Tu código: ', h('span', { class: 'member-code' }, memberCode(me.id)), '. Sirve para distinguirte de otra persona con tu mismo nombre.') : null,
        h('p', { class: 'muted t-small' }, 'Si cambias de móvil u ordenador, entra de la misma forma que en este. Si olvidas la contraseña, pide a quien gestiona el cuaderno que te la cambie.')),
      foot: [
        h('button', { type: 'button', class: 'btn', onclick: () => api.close() }, 'Cerrar'),
        h('button', { type: 'button', class: 'btn tonal', id: 'account-out', onclick: () => actions.signOut() }, icon('logout'), 'Salir'),
      ],
    }),
  });
}
