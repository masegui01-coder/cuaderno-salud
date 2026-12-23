// The PNI questionnaire: one question per screen, a screen of its own to say that a new section begins, and at the end
// what is left unanswered, so nothing stays blank without noticing. It can be left half way and finished another day.
// Each time it is saved it is a new dated entry; the ones before it stay.

import { h, icon, fmtDate, ageFrom, snackbar } from './dom.js';
import { later, laterText, ficha, pniOf } from './store.js';
import { actions, sess } from './core.js';
import { openDialog, errorBox, showError, setBusy, isBusy, areaRow } from './dialogs.js';
import { PNI, PNI_NOTE, PNI_ADULT, itemsFor, pniTotal, pniCount, pniAnswers, pniTop } from './pni.js';
import { whenField, moment } from './when.js';

const RECENT = 31 * 864e5;   // answers this old at most fill in what the last time was left blank
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function openPni(pid) {
  const data = ficha(pid)?.data || {};
  const age = ageFrom(data.birth);
  const total = pniTotal(data.sex, age);
  // Every question that applies to this person, in order, with the section it belongs to.
  const all = PNI.flatMap((area, a) => itemsFor(area, data.sex, age).map((q, k, list) => ({ q, area, a, k, of: list.length })));
  const past = pniOf(pid), last = past[0];
  const gaps = (x) => all.filter(({ q }) => !Object.hasOwn(x, q.id)).length;
  const kept = sess.get('pni.' + pid);
  // The last one was left half way, or finished with blanks: it goes on from there. Blanks answered another recent time are not asked again.
  const open = !!last && (!last.pni.complete || (gaps(last.pni.answers) > 0 && Date.now() - Date.parse(last.createdAt || '') < RECENT));
  const from = { answers: {}, whens: {} };
  if (open) for (const e of past) {
    if (e !== last && !(Date.parse(last.createdAt || '') - Date.parse(e.createdAt || '') < RECENT)) break;
    for (const [k, v] of Object.entries(e.pni.answers)) if (!Object.hasOwn(from.answers, k)) { from.answers[k] = v; if (e.pni.whens?.[k]) from.whens[k] = e.pni.whens[k]; }
    if (e.pni.anew) break;   // that time it was begun from nothing on purpose
  }
  const answers = {}, whens = {};
  const load = (x) => {
    for (const o of [answers, whens]) for (const k of Object.keys(o)) delete o[k];
    Object.assign(answers, pniAnswers(x.answers));
    for (const [k, v] of Object.entries(x.whens || {})) { const m = moment(v); if (m && answers[k]) whens[k] = m; }
    return JSON.stringify([answers, whens]);
  };
  let began = load(from), again = open;   // again: goes on from what was already saved
  if (kept) load(kept);
  let trail = [], here = null, saved = false, quiet = 0;
  const missing = () => all.map((x, i) => i).filter((i) => !Object.hasOwn(answers, all[i].q.id));
  let onlyMissing = false;

  const api = openDialog({
    title: 'Cuestionario PNI', key: 'pni', wide: true, build: intro,
    dirty: () => !saved && JSON.stringify([answers, whens]) !== began,
    guardText: 'Si sales así, se pierde lo que has contestado hoy. Para guardarlo, pulsa «Guardar y seguir otro día».',
    keepText: 'Volver al cuestionario', dropText: 'Salir sin guardar',
    onDiscard: () => { saved = true; sess.del('pni.' + pid); },
  });
  api.el.classList.add('pni');
  const keep = () => sess.set('pni.' + pid, { answers, whens });

  function intro() {
    const n = pniCount(answers), left = missing().length;
    return {
      title: 'Cuestionario PNI',
      body: h('div', { class: 'stack', style: 'gap:20px' },
        n ? h('div', { class: 'notice', id: 'pni-left' }, icon('history'), h('div', null,
          left ? `Tienes ${plural(n, 'respuesta', 'respuestas')} de otra vez y ${left === 1 ? 'falta 1 pregunta' : `faltan ${left} preguntas`}. Te preguntaré solo lo que falta.` : 'Ya has contestado todas las preguntas. Solo falta guardarlo.')) : null,
        h('p', { class: 'prose' }, PNI_NOTE),
        h('ul', { class: 'bullets' },
          h('li', null, icon('quiz'), h('span', null, `${total} preguntas, de una en una, en ${PNI.length} secciones. Se tarda unos 10 minutos.`)),
          h('li', null, icon('check_circle'), h('span', null, 'Al tocar una respuesta pasas a la siguiente. Puedes volver atrás o saltar una, y al final te digo cuáles han quedado sin contestar.')),
          h('li', null, icon('group'), h('span', null, 'Tus respuestas las ven las personas con quienes se comparte este cuaderno, como el resto.')),
          h('li', null, icon('auto_awesome'), h('span', null, later() ? `Claude las valorará junto con tu historial ${laterText()}.` : 'Al terminar, Claude las valora junto con el historial.'))),
        age != null && age < PNI_ADULT ? h('div', { class: 'notice', id: 'pni-young' }, icon('info'), h('div', null, 'Este cuestionario está pensado para personas adultas. Con un niño o una niña, contesta solo lo que tenga sentido y salta lo demás.')) : null,
        last?.pni.complete && !n ? h('p', { class: 't-small muted' }, `La última vez lo completaste el ${fmtDate(last.date)}. Repetirlo sirve para ver qué ha cambiado.`) : null,
        n && again && !kept ? h('div', null, h('button', { type: 'button', class: 'btn', id: 'pni-anew', onclick: () => { again = false; began = load({}); trail = []; onlyMissing = false; enter(0); } }, icon('refresh'), 'Empezar de cero')) : null),
      foot: [
        h('button', { type: 'button', class: 'btn', onclick: () => api.requestClose() }, 'Ahora no'),
        h('button', { type: 'button', class: 'btn filled', id: 'pni-start', onclick: () => { trail = []; onlyMissing = n > 0; if (left) enter(missing()[0]); else review(); } }, n ? 'Seguir' : 'Empezar', icon('arrow_forward')),
      ],
    };
  }

  // ---------- Moving ----------
  /** To a question; first, when its section has not been started, the screen that says so. */
  function enter(i, known = false) {
    const { area } = all[i];
    const fresh = !known && !itemsFor(area, data.sex, age).some((q) => Object.hasOwn(answers, q.id)) && all[i].k === 0;
    if (fresh) section(i); else ask(i);
  }
  const goOn = (i) => {
    if (!whensOk()) return;
    trail.push(here);
    const to = onlyMissing ? missing().find((x) => x > i) : i + 1 < all.length ? i + 1 : null;
    if (to == null) review(); else enter(to);
  };
  const goBack = () => {
    const was = trail.pop();
    if (!was) { here = null; api.set(intro()); api.el.querySelector('#pni-start')?.focus(); return; }
    if (was.kind === 'section') section(was.i); else if (was.kind === 'review') review(); else ask(was.i);
  };

  const progress = (i) => h('div', { class: 'pni-bar', 'aria-hidden': 'true' }, PNI.map((area, k) => {
    const mine = itemsFor(area, data.sex, age), done = mine.filter((q) => Object.hasOwn(answers, q.id)).length;
    return h('i', { class: k === all[i]?.a ? 'on' : '', style: `--p:${mine.length ? Math.round(done / mine.length * 100) : 0}%` });
  }));
  const laterBtn = () => h('div', { class: 'pni-out' }, h('button', { type: 'button', class: 'btn', id: 'pni-later', onclick: (e) => save(false, e.currentTarget) }, icon('schedule'), h('span', { class: 'lbl' }, 'Guardar y seguir otro día')));
  const backBtn = () => h('button', { type: 'button', class: 'btn', id: 'pni-back', onclick: goBack }, icon('arrow_back'), 'Anterior');
  function show(parts, focus) {
    quiet = Date.now() + 350;   // a double tap answers one question, not two
    api.set(parts);
    const el = api.el.querySelector(focus);
    el?.focus({ preventScroll: true });
  }

  function section(i) {
    const { area, a } = all[i], n = itemsFor(area, data.sex, age).length;
    here = { kind: 'section', i };
    show({
      title: 'Cuestionario PNI',
      body: h('div', { class: 'pni-new' }, progress(i),
        h('div', { class: 'pni-new-in' },
          h('span', { class: 'pni-ico' }, icon(area.icon)),
          h('h3', { id: 'pni-sec', tabindex: '-1' }, h('span', { class: 'pni-kick' }, a ? 'Nueva sección' : 'Primera sección'), h('span', { class: 'sr-only' }, ': '), h('span', { class: 'pni-name' }, area.title)),
          h('p', { class: 'muted' }, `Sección ${a + 1} de ${PNI.length} · ${plural(n, 'pregunta', 'preguntas')}`)),
        errorBox('pni-error'), pniCount(answers) ? laterBtn() : null),
      foot: [backBtn(), h('button', { type: 'button', class: 'btn filled', id: 'pni-go', onclick: () => { if (Date.now() < quiet) return; trail.push(here); ask(i); } }, 'Empezar', icon('arrow_forward'))],
    }, '#pni-sec');
  }

  function ask(i) {
    const { q, area, a, k, of } = all[i], id = 'pni-' + q.id;
    here = { kind: 'ask', i };
    const has = () => Object.hasOwn(answers, q.id);
    const main = h('button', { type: 'button', id: 'pni-next', onclick: () => { if (Date.now() >= quiet) goOn(i); } });
    const label = () => { main.className = 'btn ' + (has() ? 'filled' : 'tonal'); main.replaceChildren(has() ? 'Siguiente' : 'Saltar', icon('arrow_forward')); };
    label();
    show({
      title: area.title,
      body: h('div', { class: 'pni-one' }, h('div', { class: 'pni-top' }, progress(i),
        h('p', { class: 't-small muted', id: 'pni-step' }, `Sección ${a + 1} de ${PNI.length} · Pregunta ${k + 1} de ${of}${onlyMissing ? ` · ${missing().length === 1 ? 'Falta 1' : `Faltan ${missing().length}`}` : ''}`)),
        h('h3', { class: 'pni-ask', id: id + '-t', tabindex: '-1', 'aria-describedby': 'pni-step' }, q.q),
        q.type === 'text' ? written(q, id, label) : chosen(q, id, i),
        errorBox('pni-error'), laterBtn()),
      foot: [backBtn(), main],
    }, `#${id}-t`);
  }

  /** Pressing an answer keeps it and goes on to the next question. */
  function chosen(q, id, i) {
    let picked = false;
    const box = h('div', { class: 'pni-opts', role: 'group', 'aria-labelledby': id + '-t', id: id + '-q' },
      q.type === 'freq' ? h('p', { class: 'muted' }, '¿Con qué frecuencia?') : null,
      q.options.map(([v, text]) => h('button', { type: 'button', class: 'pni-opt', 'data-v': v, 'aria-pressed': String(answers[q.id] === v), onclick: (e) => {
        if (picked || Date.now() < quiet) return;
        picked = true;
        answers[q.id] = v; keep();
        for (const b of box.querySelectorAll('.pni-opt')) b.setAttribute('aria-pressed', String(b === e.currentTarget));
        setTimeout(() => { if (box.isConnected) goOn(i); }, 260);   // long enough to see which one was pressed
      } }, h('span', { class: 'pni-dot', 'aria-hidden': 'true' }, icon('check')), h('span', null, text))));
    return box;
  }

  function written(q, id, label) {
    const w = q.when ? whenField(id + '-w', '¿Cuándo fue?', { start: 'none', birth: data.birth }) : null;
    const moved = () => { const v = answers[q.id] && w.value(); if (v) whens[q.id] = v; else delete whens[q.id]; keep(); };
    const box = h('textarea', { id, maxlength: '1500', value: answers[q.id] || '', 'aria-labelledby': id + '-t', 'aria-describedby': q.hint ? id + '-hint' : null, oninput: () => {
      const t = box.value.trim();
      if (t) answers[q.id] = t; else delete answers[q.id];
      if (w) { w.node.hidden = !t; w.watch(t); moved(); }
      keep(); label();
    } });
    if (w) {
      if (whens[q.id]) w.set(whens[q.id]);
      w.node.hidden = !answers[q.id];
      w.node.addEventListener('input', moved); w.node.addEventListener('change', moved);
    }
    return h('div', { class: 'stack', id: id + '-q' }, h('div', { class: 'field' }, q.hint ? h('span', { class: 'hint', id: id + '-hint' }, q.hint) : null, box), w ? w.node : null);
  }

  /** The end: what is left unanswered, each a tap away, or that nothing is. */
  function review() {
    const left = missing();
    here = { kind: 'review' };
    show({
      title: 'Repaso final',
      body: h('div', { class: 'stack', style: 'gap:20px' }, progress(-1),
        h('h3', { class: 't-title', id: 'pni-rest', tabindex: '-1' }, left.length ? (left.length === 1 ? 'Queda 1 pregunta sin contestar' : `Quedan ${left.length} preguntas sin contestar`) : 'Has contestado todas las preguntas'),
        h('p', null, left.length ? 'Puedes contestarlas ahora o terminar así. Toca una para ir a ella.' : 'Pulsa «Terminar» para guardarlo.'),
        left.length ? PNI.map((area, a) => { const mine = left.filter((i) => all[i].a === a); return mine.length ? h('section', { class: 'stack tight' }, h('h4', { class: 't-label' }, area.title),
          h('ul', { class: 'pni-rest' }, mine.map((i) => h('li', null, h('button', { type: 'button', class: 'pni-opt', 'data-q': all[i].q.id, onclick: () => { onlyMissing = true; trail.push(here); ask(i); } }, h('span', null, all[i].q.q), icon('chevron_right')))))) : null; }) : null,
        errorBox('pni-error'), pniCount(answers) && left.length ? laterBtn() : null),
      foot: left.length ? [
        h('button', { type: 'button', class: 'btn', id: 'pni-end', onclick: (e) => { if (Date.now() >= quiet) save(true, e.currentTarget); } }, h('span', { class: 'lbl' }, 'Terminar así')),
        h('button', { type: 'button', class: 'btn filled', id: 'pni-fill', onclick: () => { if (Date.now() < quiet) return; onlyMissing = true; trail.push(here); enter(left[0], true); } }, 'Contestarlas', icon('arrow_forward')),
      ] : [backBtn(), h('button', { type: 'button', class: 'btn filled', id: 'pni-end', onclick: (e) => { if (Date.now() >= quiet) save(true, e.currentTarget); } }, icon('check'), h('span', { class: 'lbl' }, 'Terminar'))],
    }, '#pni-rest');
  }

  // A date left half written is pointed out; everything else can stay blank.
  function whensOk() {
    for (const s of api.el.querySelectorAll('.when')) {
      if (s.hidden) continue;
      const bad = s.querySelector('.when-parts input:not([hidden])');
      const mode = s.querySelector('select').value;
      if (bad && !s.querySelector('.when-parts').hidden && !['none', 'today'].includes(mode) && !whens[s.id.replace(/^pni-|-w-f$/g, '')]) {
        showError('pni-error', 'Revisa la fecha: no puede ser futura. Si no la sabes, elige «No lo recuerdo».'); bad.focus(); return false;
      }
    }
    return true;
  }

  async function save(complete, btn) {
    if (isBusy(btn) || !whensOk()) return;
    if (!pniCount(answers)) { showError('pni-error', 'Aún no has contestado ninguna pregunta.'); return; }
    // Left for another day without touching anything: what was saved is still there, and a second copy would add nothing.
    if (!complete && again && JSON.stringify([answers, whens]) === began) {
      saved = true; sess.del('pni.' + pid); api.close();
      snackbar('No has cambiado nada: sigue guardado como estaba.');
      return;
    }
    showError('pni-error', '');
    setBusy(btn, true, 'Guardando…');
    try {
      await actions.savePni(pid, { v: 1, complete, total, ...(again ? {} : { anew: true }), answers: { ...answers }, whens: { ...whens } });
      saved = true;
      sess.del('pni.' + pid);
      if (complete && later()) done(); else api.close();
    } catch (e) { setBusy(btn, false); showError('pni-error', e?.copy || 'No se ha podido guardar.'); }
  }

  function done() {
    const top = pniTop(answers);
    api.set({
      title: 'Cuestionario guardado',
      body: h('div', { class: 'stack', style: 'gap:20px' },
        h('p', { class: 'prose' }, `Claude lo valorará con el resto de tu historial ${laterText()}.`),
        top.length ? [h('h3', { class: 't-title' }, 'Lo que más destaca en tus respuestas'), h('ul', { class: 'pni-areas' }, top.slice(0, 5).map(areaRow))]
          : h('p', null, 'Ninguna área destaca en tus respuestas.'),
        h('p', { class: 'foot' }, 'Es un recuento de lo que has contestado, no una puntuación médica.')),
      foot: [h('button', { type: 'button', class: 'btn filled', id: 'pni-close', onclick: () => api.close() }, 'Hecho')],
    });
    api.el.querySelector('#pni-close').focus();
  }
  api.el.querySelector('#pni-start')?.focus();
}
