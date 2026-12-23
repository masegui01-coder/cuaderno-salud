// The assistant: a conversation, one question at a time, that ends as one dated entry Claude reads later.
// On the family's page the questions come from guion.js; in the Claude notebook Claude asks them live, and the
// script steps in if it cannot. Nothing is saved until «Terminar», but a draft survives a reload.

import { h, icon, $, todayISO, isDay, fmtDate } from './dom.js';
import { S, later, profile, ficha } from './store.js';
import { actions, busy, sess } from './core.js';
import { openDialog, errorBox, showError, setBusy, isBusy, alertBox, flagShown } from './dialogs.js';
import { FICHA_FIELDS } from './model.js';
import { plan, next, LAST, MAX_QA } from './guion.js';
import { guessWhen, fmtWhen, whenField, moment } from './when.js';
import { askQuestions } from './ai.js';
import { withVoice, clipsOf, hasClips, saveClips, dropClips, moveClips } from './audio.js';

// «No», «nada», «no, eso es todo, gracias»: nothing more to tell.
const NOTHING = /^\s*(?:no|nada|ningun[oa]?|nunca)\b(?:[\s,.;!]*(?:nada|m[aá]s|eso es todo|es todo|con eso|ya est[aá]|muchas|gracias|todo bien|por ahora|de momento|que yo sepa|que recuerde|creo que no|ningun[oa]?|no))*[\s.!]*$/i;

const ROUNDS = 3;   // how many times Claude is asked for more questions in one conversation

export function openAssistant(pid) {
  const name = profile(pid)?.name || '';
  const saved = sess.get('chat.' + pid);
  const ok = saved && Array.isArray(saved.qa) && Array.isArray(saved.queue) && saved.queue.every((q) => q?.id && q?.q);
  // qa: { id, q, a, date?, prec?, quote?, ficha?, value? }
  const st = ok ? saved : { qa: [], queue: [], used: [], skipped: [], typed: '', live: !!S.sample && !later(), round: 0, done: false };
  st.skipped ||= [];
  const ctl = new AbortController();
  // The birth date may be told in this very conversation: «a los 12 años» can then be placed.
  const birthOf = () => ficha(pid)?.data?.birth || st.qa.find((x) => x.ficha === 'birth')?.value || '';
  let current = null, closed = false, asking = false;

  const log = h('div', { class: 'chat-log', id: 'chat-log', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversación' });
  const composer = h('div', { class: 'composer', id: 'composer' });
  const count = h('span', { class: 't-small muted', id: 'chat-count' });
  const skip = h('button', { type: 'button', class: 'btn small', id: 'chat-skip', onclick: () => { if (current && !asking) skipIt(); } }, 'Saltar');
  const end = h('button', { type: 'button', class: 'btn tonal small', id: 'chat-save', onclick: () => { if (!isBusy(end)) finish(); } }, icon('check'), h('span', { class: 'lbl' }, 'Terminar'));

  const api = openDialog({
    title: 'Asistente', key: 'chat', wide: true,
    dirty: () => !closed && (st.qa.length > 0 || !!st.typed?.trim() || hasClips(pid, 'chat-')),
    guardText: 'Aún no has guardado esta conversación',
    onDiscard: () => { closed = true; sess.del('chat.' + pid); dropClips(pid, 'chat-'); },
    build: () => ({
      body: [log, errorBox('chat-error')],
      foot: [composer, h('div', { class: 'chat-foot' }, skip, count, end)],
    }),
  });
  api.el.classList.add('chat');
  api.el.addEventListener('close', () => ctl.abort());

  // ---------- Bubbles ----------
  // On a short screen the whole dialog scrolls instead of the conversation alone.
  const scroll = () => { for (const b of [api.el.querySelector('.dlg-body'), api.el]) b.scrollTo({ top: b.scrollHeight }); };
  const say = (text, cls = '') => { const el = h('div', { class: 'msg bot ' + cls }, icon('forum'), h('p', null, h('span', { class: 'sr' }, 'Asistente: '), text)); log.append(el); scroll(); return el; };
  function mine(item) {
    const note = h('div', { class: 'msg-when' });
    const paint = () => note.replaceChildren(...(item.date
      ? [icon('event'), h('span', null, fmtWhen(item.date, item.prec)), h('button', { type: 'button', class: 'btn small', 'aria-label': `Cambiar la fecha: ${fmtWhen(item.date, item.prec)}`, onclick: change }, 'Cambiar')] : []));
    function change() {
      const w = whenField(`w-${st.qa.indexOf(item)}`, '¿Cuándo fue?', { birth: birthOf() });
      w.set(item);
      note.replaceChildren(w.node, h('button', { type: 'button', class: 'btn tonal small', onclick: () => {
        const bad = w.error();
        if (bad) { bad.focus(); return; }
        const v = w.value();
        item.date = v?.date || ''; item.prec = v?.prec || ''; keep(); paint(); (note.querySelector('button') || composer.querySelector('textarea, button'))?.focus();
      } }, icon('check'), 'Usar esta fecha'));
      note.querySelector('select').focus();
    }
    item.paint = paint;
    paint();
    log.append(h('div', { class: 'msg me' }, h('p', { class: 'quote' }, h('span', { class: 'sr' }, 'Tú: '), item.a), item.voice ? h('span', { class: 'pill plain voice-pill' }, icon('graphic_eq'), 'Con audio') : null, note));
    scroll();
  }
  const keep = () => {
    sess.set('chat.' + pid, { ...st, queue: current ? [current, ...st.queue] : st.queue, qa: st.qa.map(({ paint, ...x }) => x) });
    count.textContent = st.qa.length ? (st.qa.length === 1 ? '1 respuesta' : `${st.qa.length} respuestas`) : '';
    end.hidden = !st.qa.length;
  };

  // ---------- Flow ----------
  async function advance() {
    if (closed) return;
    current = null;
    if (st.qa.length >= MAX_QA) { wrapUp('Hemos llegado al máximo de una conversación.'); return; }
    if (!st.queue.length && st.live) await more();
    if (closed) return;
    current = st.queue.shift() || null;
    if (!current) { wrapUp(); return; }
    if (!st.used.includes(current.id)) st.used.push(current.id);
    say(current.q);
    keep();
    compose(current);
  }
  async function more() {
    if (st.round >= ROUNDS) return;
    st.round++;
    asking = true;
    composer.replaceChildren(h('p', { class: 't-small muted', role: 'status' }, 'Claude está pensando qué preguntar…'));
    const wait = say('…', 'typing');
    try {
      const qs = await askQuestions(pid, st.qa, ctl.signal, st.skipped);
      st.queue.push(...qs.map((q, i) => ({ ...q, id: `vivo-${st.round}-${i}` })));
      if (!qs.length && st.round < ROUNDS) st.round = ROUNDS;   // Claude has what it needs
      if (!qs.length && !st.used.includes(LAST.id)) st.queue.push(LAST);
    } catch (e) {
      if (closed || ctl.signal.aborted) return;
      st.live = false;
      const known = new Set(st.qa.map((x) => x.id));
      st.queue.push(...plan(pid).filter((q) => !known.has(q.id)));
      say('No he podido hablar con Claude, así que te pregunto yo. Lo leerá después.');
    } finally { wait.remove(); asking = false; }
  }
  function wrapUp(why = '') {
    st.done = true;
    current = null;
    keep();
    skip.hidden = true;
    say(st.qa.length ? `${why ? why + ' ' : ''}Gracias. Repasa lo que has contado y guárdalo: Claude lo leerá con el resto del cuaderno.` : 'No has contestado nada, así que no hay nada que guardar. Vuelve cuando quieras.');
    composer.replaceChildren(st.qa.length ? h('p', { class: 't-small muted' }, 'Puedes corregir las fechas en cada respuesta.') : h('button', { type: 'button', class: 'btn tonal', onclick: () => api.close() }, 'Cerrar'));
    (st.qa.length ? end : composer.querySelector('button')).focus();
  }
  // What is skipped is remembered, so Claude does not ask it again in other words.
  function skipIt() { if (current && !st.skipped.includes(current.q)) st.skipped.push(current.q); st.typed = ''; showError('chat-error', ''); advance(); }

  // An answer told with the voice: its audios stop waiting at the text box and wait with that answer.
  function heard(item) { if (clipsOf(pid, 'chat-text').length) { item.voice = true; moveClips(pid, 'chat-text', 'chat-qa:' + item.id); } }
  // Every audio of the conversation, stored, each saying which answer it told.
  async function sounds(qa) {
    const out = [];
    for (const x of qa) if (x.voice) out.push(...await saveClips(pid, 'chat-qa:' + x.id, 'qa:' + x.id));
    return out;
  }

  /** Saves an answer in the conversation and decides what comes next. */
  function take(text, extra = {}) {
    showError('chat-error', '');
    const q = current;
    if (!q) return;   // nothing is being asked (the conversation is closing): there is no question to attach this to
    const flag = flagShown($('chat-text'));
    st.typed = '';
    const g = extra.date !== undefined || q.type !== 'text' ? null : guessWhen(text, { birth: birthOf() });
    const item = { id: q.id, q: q.q, a: text, ...(g ? { date: g.date, prec: g.prec } : {}), ...(q.ficha ? { ficha: q.ficha } : {}), ...extra };
    heard(item);
    st.qa.push(item);
    mine(item);
    // The warning raised while writing stays in the conversation, next to what was said.
    if (flag) { const box = alertBox(flag, () => { box.remove(); composer.querySelector('textarea, select, input, button')?.focus(); }); log.append(box); }
    const follow = next(q, text, new Set(st.used));
    const none = NOTHING.test(text);
    // Something that happened without saying when: its moment is asked right after.
    if (q.dated && !item.date && !none) follow.unshift({ id: 'cuando-' + st.qa.length, q: q.id === LAST.id ? '¿Cuándo fue, o cuándo empezó?' : q.symptom ? '¿Cuándo empezó, más o menos?' : '¿Cuándo fue, más o menos?', type: 'when', sets: st.qa.length - 1 });
    if (!(q.id === LAST.id && none)) st.queue.unshift(...follow);
    advance();
  }

  // ---------- Composer ----------
  function compose(q) {
    skip.hidden = false;
    if (q.type === 'choice') {
      composer.replaceChildren(h('div', { class: 'chat-chips', role: 'group', 'aria-label': q.q }, q.options.map((t) => h('button', { type: 'button', class: 'btn tonal', onclick: () => take(t) }, t))));
    } else if (q.type === 'when') {
      const w = whenField('chat-when', q.q, { birth: birthOf(), never: q.never });
      composer.replaceChildren(h('div', { class: 'chat-when' }, w.node, h('button', { type: 'button', class: 'btn filled', id: 'chat-send', onclick: () => {
        const bad = w.error();
        if (bad) { bad.focus(); return; }
        const v = w.value();
        if (q.sets != null) {
          const it = st.qa[q.sets];
          if (it && v) { it.date = v.date; it.prec = v.prec; it.paint?.(); }
          if (v) say(`Anotado: ${fmtWhen(v.date, v.prec)}.`, 'small');
          advance();
          return;
        }
        take(v ? fmtWhen(v.date, v.prec) : w.mode === 'never' ? 'Nunca' : 'No lo recuerdo', v ? { date: v.date, prec: v.prec } : { date: '' });
      } }, icon('check'), 'Anotar')));
    } else if (q.type === 'date') {
      const input = h('input', { class: 'input', type: 'date', id: 'chat-date', min: '1900-01-01', max: todayISO(), 'aria-label': q.q });
      composer.replaceChildren(h('div', { class: 'chat-line' }, input, h('button', { type: 'button', class: 'btn filled', id: 'chat-send', onclick: () => {
        if (!isDay(input.value) || input.value > todayISO() || input.value < '1900-01-01') { showError('chat-error', 'Elige una fecha que no sea futura, o salta la pregunta.'); input.focus(); return; }
        take(fmtDate(input.value), { date: '', value: input.value });
      } }, icon('check'), 'Anotar')));
    } else {
      const box = h('textarea', { id: 'chat-text', rows: '2', maxlength: '1500', 'aria-label': q.q, placeholder: q.hint || 'Escribe tu respuesta', value: st.typed || '', 'data-history': q.ficha ? '' : null,
        oninput: (e) => { st.typed = e.target.value; keep(); },
        onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); send(); } } });
      const send = () => { const t = box.value.trim(); if (!t) { showError('chat-error', 'Escribe algo o pulsa «Saltar».'); box.focus(); return; } take(t); };
      composer.replaceChildren(h('div', { class: 'field chat-line' }, withVoice(box, { pid, key: 'chat-text', label: q.q, loose: true, about: q.q }), h('button', { type: 'button', class: 'icon-btn send', id: 'chat-send', 'aria-label': 'Enviar respuesta', onclick: send }, icon('send'))));
    }
    composer.querySelector('textarea, select, input, button')?.focus({ preventScroll: true });
    scroll();
  }

  async function finish() {
    if (busy() && st.live) { showError('chat-error', 'Claude está terminando otra cosa. Espera un momento.'); return; }
    // An answer written but not sent is part of the conversation.
    const box = $('chat-text');
    let took = false;
    if (box?.value.trim() && current) { took = true; const t = box.value.trim(); const g = guessWhen(t, { birth: birthOf() }); const it = { id: current.id, q: current.q, a: t, ...(g ? { date: g.date, prec: g.prec } : {}), ...(current.ficha ? { ficha: current.ficha } : {}) }; heard(it); st.qa.push(it); mine(it); current = null; box.value = ''; st.typed = ''; keep(); }
    setBusy(end, true, 'Guardando…');
    showError('chat-error', '');
    const fill = {};
    for (const x of st.qa) {
      if (!x.ficha) continue;
      const f = FICHA_FIELDS.find((y) => y.id === x.ficha);
      fill[x.ficha] = f.type === 'select' ? f.options.find(([, t]) => t === x.a)?.[0] : x.value || x.a;
    }
    try {
      const qa = st.qa;   // every answer given: none is left out for being one too many
      const audio = await sounds(qa);
      await actions.saveInterview(pid, qa.map((x) => ({ id: x.id, q: x.q, a: x.a, ...(moment(x) || {}) })), fill, audio, Object.fromEntries(qa.filter((x) => x.ficha).map((x) => [x.id, x.ficha])));
      closed = true;
      sess.del('chat.' + pid); dropClips(pid, 'chat-', audio);
      api.close();
    } catch (e) {
      setBusy(end, false);
      showError('chat-error', e?.copy || 'No se ha podido guardar.');
      // The answer that was waiting in the box is now part of the conversation: the next question takes its place,
      // so whatever is typed after a failed save has somewhere to go.
      if (took && !st.done) advance();
    }
  }

  // ---------- Start ----------
  say(`Hola. Te haré unas preguntas, de una en una, para completar el cuaderno de ${name}. Contesta lo que quieras y salta lo demás.${later() ? ' Claude leerá las respuestas después: si algo es urgente, no esperes y llama al 112.' : ''}`);
  if (ok && st.qa.length) {
    for (const x of st.qa) { say(x.q); mine(x); }
    if (st.done) { wrapUp(); return; }
    say('Seguimos donde lo dejaste.');
  } else if (!st.live && !st.queue.length) st.queue = plan(pid);
  keep();
  advance();
}
