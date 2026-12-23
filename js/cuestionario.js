// The PNI questionnaire: one area per screen, every question optional, and it can be left half way and finished
// another day. Each time it is saved it is a new dated entry; the ones before it stay.

import { h, icon, fmtDate, ageFrom, snackbar } from './dom.js';
import { later, laterText, ficha, pniOf } from './store.js';
import { actions, sess } from './core.js';
import { openDialog, errorBox, showError, setBusy, isBusy, areaRow } from './dialogs.js';
import { PNI, PNI_NOTE, PNI_ADULT, itemsFor, pniTotal, pniCount, pniAnswers, pniTop } from './pni.js';
import { whenField, moment } from './when.js';

export function openPni(pid) {
  const data = ficha(pid)?.data || {};
  const age = ageFrom(data.birth);
  const total = pniTotal(data.sex, age);
  const last = pniOf(pid)[0];
  const half = last && !last.pni.complete ? last : null;
  const kept = sess.get('pni.' + pid);
  const start = kept || (half ? { answers: half.pni.answers, whens: half.pni.whens } : {});
  const answers = pniAnswers(start.answers);
  const whens = {};
  for (const [k, v] of Object.entries(start.whens || {})) { const m = moment(v); if (m) whens[k] = m; }
  const began = JSON.stringify([half?.pni.answers || {}, half?.pni.whens || {}]);
  let step = -1, saved = false;

  const api = openDialog({
    title: 'Cuestionario PNI', key: 'pni', wide: true, build: intro,
    dirty: () => !saved && JSON.stringify([answers, whens]) !== began,
    guardText: '¿Salir sin guardar tus respuestas?',
    onDiscard: () => { saved = true; sess.del('pni.' + pid); },
  });
  api.el.classList.add('pni');
  const keep = () => sess.set('pni.' + pid, { answers, whens });

  function intro() {
    const n = pniCount(answers);
    const first = PNI.findIndex((a) => !itemsFor(a, data.sex, age).some((q) => Object.hasOwn(answers, q.id)));   // the first area not started
    return {
      title: 'Cuestionario PNI',
      body: h('div', { class: 'stack', style: 'gap:20px' },
        h('p', { class: 'prose' }, PNI_NOTE),
        h('ul', { class: 'bullets' },
          h('li', null, icon('schedule'), h('span', null, `${total} preguntas en ${PNI.length} áreas, unos 8 minutos. Todas se pueden dejar en blanco.`)),
          h('li', null, icon('group'), h('span', null, 'Tus respuestas las ven las personas con quienes se comparte este cuaderno, como el resto.')),
          h('li', null, icon('auto_awesome'), h('span', null, later() ? `Claude las valorará junto con tu historial ${laterText()}.` : 'Al terminar, Claude las valora junto con el historial.'))),
        age != null && age < PNI_ADULT ? h('div', { class: 'notice', id: 'pni-young' }, icon('info'), h('div', null, 'Este cuestionario está pensado para personas adultas. Con un niño o una niña, contesta solo lo que tenga sentido y deja lo demás en blanco.')) : null,
        n ? h('div', { class: 'notice' }, icon('history'), h('div', null, `Tienes ${n} ${n === 1 ? 'respuesta' : 'respuestas'} de otra vez. Puedes seguir donde estabas.`)) : null,
        last?.pni.complete && !n ? h('p', { class: 't-small muted' }, `La última vez lo completaste el ${fmtDate(last.date)}. Repetirlo sirve para ver qué ha cambiado.`) : null),
      foot: [
        h('button', { type: 'button', class: 'btn', onclick: () => api.requestClose() }, 'Ahora no'),
        h('button', { type: 'button', class: 'btn filled', id: 'pni-start', onclick: () => go(n && first > 0 ? first : 0) }, n ? 'Seguir' : 'Empezar', icon('arrow_forward')),
      ],
    };
  }

  function question(q) {
    const id = 'pni-' + q.id;
    if (q.type === 'text') {
      const w = q.when ? whenField(id + '-w', '¿Cuándo fue?', { start: 'none', birth: data.birth }) : null;
      const box = h('textarea', { id, maxlength: '1500', value: answers[q.id] || '', 'aria-describedby': q.hint ? id + '-hint' : null, oninput: () => {
        const t = box.value.trim();
        if (t) answers[q.id] = t; else delete answers[q.id];
        if (w) { w.node.hidden = !t; w.watch(t); moved(); }
        keep();
      } });
      const moved = () => { const v = answers[q.id] && w.value(); if (v) whens[q.id] = v; else delete whens[q.id]; keep(); };
      if (w) {
        if (whens[q.id]) w.set(whens[q.id]);
        w.node.hidden = !answers[q.id];
        w.node.addEventListener('input', moved); w.node.addEventListener('change', moved);
      }
      return h('div', { class: 'pni-q', id: id + '-q' }, h('div', { class: 'field' }, h('label', { for: id }, q.q), box, q.hint ? h('span', { class: 'hint', id: id + '-hint' }, q.hint) : null), w ? w.node : null);
    }
    const clear = h('button', { type: 'button', class: 'icon-btn pni-clear', hidden: !Object.hasOwn(answers, q.id), 'aria-label': `Quitar la respuesta: ${q.q}`, onclick: () => {
      delete answers[q.id]; keep(); clear.hidden = true;
      for (const r of set.querySelectorAll('input')) r.checked = false;
      set.querySelector('input').focus();
    } }, icon('close'));
    const set = h('fieldset', { class: 'pni-q plain', id: id + '-q' },
      h('legend', null, q.q),
      h('div', { class: q.type === 'freq' ? 'freq' : 'picks' }, q.options.map(([v, label]) => h('label', null,
        h('input', { type: 'radio', name: id, value: v, checked: answers[q.id] === v, onchange: () => { answers[q.id] = v; clear.hidden = false; keep(); } }), h('span', null, label)))),
      clear);
    return set;
  }

  function go(i) {
    step = i;
    const area = PNI[i];
    const end = i === PNI.length - 1;
    api.set({
      title: area.title,
      onBack: () => { if (step > 0) go(step - 1); else { step = -1; api.set(intro()); api.el.querySelector('#pni-start')?.focus(); } },
      body: [
        h('div', { class: 'pni-top' },
          h('div', { class: 'pni-bar', 'aria-hidden': 'true' }, PNI.map((_, k) => h('i', { class: k < i ? 'done' : k === i ? 'on' : '' }))),
          h('p', { class: 't-small muted', id: 'pni-step' }, `Área ${i + 1} de ${PNI.length}. Deja en blanco lo que no sepas o no quieras contestar.`)),
        h('div', { class: 'pni-list' }, itemsFor(area, data.sex, age).map(question)),
        errorBox('pni-error'),
      ],
      foot: [
        h('button', { type: 'button', class: 'btn', id: 'pni-later', onclick: (e) => save(false, e.currentTarget) }, h('span', { class: 'lbl' }, 'Seguir otro día')),
        end ? h('button', { type: 'button', class: 'btn filled', id: 'pni-end', onclick: (e) => save(true, e.currentTarget) }, icon('check'), h('span', { class: 'lbl' }, 'Terminar'))
          : h('button', { type: 'button', class: 'btn filled', id: 'pni-next', onclick: () => { if (whensOk()) go(i + 1); } }, 'Siguiente', icon('arrow_forward')),
      ],
    });
    const h2 = api.el.querySelector('.dlg-head h2');
    h2.setAttribute('tabindex', '-1'); h2.focus({ preventScroll: true });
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
    if (!complete && half && JSON.stringify([answers, whens]) === began) {
      saved = true; sess.del('pni.' + pid); api.close();
      snackbar('No has cambiado nada: sigue guardado como estaba.');
      return;
    }
    showError('pni-error', '');
    setBusy(btn, true, 'Guardando…');
    try {
      await actions.savePni(pid, { v: 1, complete, total, answers: { ...answers }, whens: { ...whens } });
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
