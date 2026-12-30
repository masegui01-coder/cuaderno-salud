// The PNI questionnaire: one question per screen, a screen of its own to say that a new section begins, and at the end
// what is left unanswered, so nothing stays blank without noticing. It can be left half way and finished another day.
// Each time it is saved it is a new dated entry; the ones before it stay.

import { h, icon, fmtDate, ageFrom, snackbar } from './dom.js';
import { later, laterText, ficha, pniOf } from './store.js';
import { actions, sess } from './core.js';
import { openDialog, errorBox, showError, setBusy, isBusy, areaRow } from './dialogs.js';
import { PNI, PNI_NOTE, PNI_ADULT, itemsFor, pniTotal, pniCount, pniAnswers, pniTop, pniWhere, answerText } from './pni.js';
import { whenField, moment } from './when.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function openPni(pid) {
  const data = ficha(pid)?.data || {};
  const age = ageFrom(data.birth);
  const total = pniTotal(data.sex, age);
  const past = pniOf(pid), from = pniWhere(past, data.sex, age), { all, last } = from;
  const kept = sess.get('pni.' + pid);
  const answers = {}, whens = {};
  const load = (x) => {
    for (const o of [answers, whens]) for (const k of Object.keys(o)) delete o[k];
    Object.assign(answers, pniAnswers(x.answers));
    for (const [k, v] of Object.entries(x.whens || {})) { const m = moment(v); if (m && answers[k]) whens[k] = m; }
    return JSON.stringify([answers, whens]);
  };
  let again = from.open && !(kept?.again === false && Object.keys(kept.answers || {}).length);   // goes on from what was already saved (false: begun from nothing on purpose)
  let began = load(again ? from : {});
  if (kept && (!from.open || again === (kept.again !== false))) load(kept);
  // What there was before beginning from nothing, saved or not: it can be brought back.
  // (also when it was begun again, left half way and saved: the longer one from before is still at hand; a finished one is not «half way»)
  const longer = last && !last.pni.complete && past.slice(1).find((e) => !e.pni.complete && Date.parse(last.createdAt) - Date.parse(e.createdAt) < 31 * 864e5 && pniCount(e.pni.answers) > 2 * pniCount(from.answers));   // (one answer taken off is not beginning again)
  let before = kept?.before || (!again && from.open ? { answers: from.answers, whens: from.whens, again: true } : longer ? { answers: longer.pni.answers, whens: longer.pni.whens, again: true } : null);
  let trail = [], here = null, saved = false, quiet = 0, shownAt = 0, timer = 0, sure = false;
  const missing = () => all.map((x, i) => i).filter((i) => !Object.hasOwn(answers, all[i].q.id));
  let onlyMissing = false;

  const api = openDialog({
    title: 'Cuestionario PNI', key: 'pni', wide: true, build: intro,
    dirty: () => !saved && JSON.stringify([answers, whens]) !== began,
    guardText: '¿Guardar lo que has contestado? Otro día sigues donde lo dejas.',
    saveText: 'Guardar y salir', onSave: async (btn, guard) => {
      await save(false, btn);
      if (saved) { if (!missing().length && later()) snackbar('Cuestionario guardado.'); return; }
      guard.hidden = true;   // it could not be saved: the reason is on the page behind
      const why = api.el.querySelector('#pni-error');
      why?.setAttribute('tabindex', '-1'); why?.focus();
    },
    keepText: 'Volver', dropText: 'Salir sin guardar',
    onDiscard: () => { saved = true; sess.del('pni.' + pid); },
  });
  api.el.classList.add('pni');
  const keep = () => sess.set('pni.' + pid, { answers, whens, again, ...(before ? { before } : {}) });

  function intro() {
    const n = pniCount(answers), left = missing().length;
    const old = !left && last && JSON.stringify([answers, whens]) === began;   // a finished one, only being looked up
    sure = false;
    return {
      title: 'Cuestionario PNI',
      body: h('div', { class: 'stack', style: 'gap:20px' },
        n ? h('div', { class: 'notice', id: 'pni-left' }, icon('history'), h('div', null,
          left ? `Ya tienes ${plural(n, 'respuesta', 'respuestas')}${again && !kept && last ? ` (lo último, del ${fmtDate(last.date)})` : ''} y ${left === 1 ? 'falta 1 pregunta' : `faltan ${left} preguntas`}. Te preguntaré solo lo que falta.` : old ? `Estas son tus respuestas del ${fmtDate(last.date)}. Cambia las que quieras.` : 'Ya has contestado todas las preguntas. Solo falta guardarlo.')) : null,
        errorBox('pni-error'),
        h('p', { class: 'prose' }, PNI_NOTE),
        h('ul', { class: 'bullets' },
          h('li', null, icon('quiz'), h('span', null, `${total} preguntas, de una en una, en ${PNI.length} secciones. Se tarda unos 10 minutos.`)),
          h('li', null, icon('check_circle'), h('span', null, 'Al tocar una respuesta pasas a la siguiente. Puedes volver atrás o saltar una, y al final te digo cuáles han quedado sin contestar.')),
          h('li', null, icon('group'), h('span', null, 'Tus respuestas las ven las personas con quienes se comparte este cuaderno, como el resto.')),
          h('li', null, icon('auto_awesome'), h('span', null, later() ? `Claude las valorará junto con tu historial ${laterText()}.` : 'Al terminar, Claude las valora junto con el historial.'))),
        age != null && age < PNI_ADULT ? h('div', { class: 'notice', id: 'pni-young' }, icon('info'), h('div', null, 'Este cuestionario está pensado para personas adultas. Con un niño o una niña, contesta solo lo que tenga sentido y salta lo demás.')) : null,
        last?.pni.complete && !n ? h('p', { class: 't-small muted' }, `La última vez lo completaste el ${fmtDate(last.date)}. Repetirlo sirve para ver qué ha cambiado.`) : null,
        last && !n && !before ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', id: 'pni-old', onclick: () => {
          again = true; began = load(last.pni); trail = []; mine();
        } }, icon('edit_note'), 'Ver o cambiar esas respuestas')) : null,
        n ? h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn', id: 'pni-mine', onclick: () => { trail = []; mine(); } }, icon('edit_note'), 'Ver o cambiar mis respuestas'),
          h('button', { type: 'button', class: 'btn', id: 'pni-anew', onclick: (e) => {
            // It is asked first: these answers stop counting (what was saved stays in the history).
            if (!sure) { sure = true; e.currentTarget.replaceChildren(icon('refresh'), `Sí, dejar ${n === 1 ? 'esa respuesta' : `esas ${n} respuestas`} y empezar de cero`); return; }
            sure = false;
            // (nothing is written down until something is answered: closed now, all stays as it was)
            if (again || !(pniCount(before?.answers || {}) >= n)) before = { answers: { ...answers }, whens: { ...whens }, again };
            again = false; began = load({}); trail = []; onlyMissing = false; enter(0);
          } }, icon('refresh'), 'Empezar de cero')) : null,
        before ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', id: 'pni-back-to', onclick: () => {
          again = before.again !== false; began = load(again ? (from.open ? from : last?.pni || {}) : {}); load(before); before = null; keep(); trail = []; api.set(intro()); api.el.querySelector('#pni-start')?.focus();
        } }, icon('history'), pniCount(before.answers) === 1 ? 'Volver a mi respuesta de antes' : `Volver a mis ${pniCount(before.answers)} respuestas de antes`)) : null),
      foot: [
        h('button', { type: 'button', class: 'btn', onclick: () => api.requestClose() }, 'Ahora no'),
        edited() ? keepBtn('pni-start') : h('button', { type: 'button', class: 'btn filled', id: 'pni-start', onclick: () => { trail = []; onlyMissing = n > 0; if (old) mine(); else if (left) enter(missing()[0]); else review(); } }, old ? 'Ver mis respuestas' : n ? 'Seguir' : 'Empezar', icon('arrow_forward')),
      ],
    };
  }

  // ---------- Moving ----------
  /** To a question; first, when it belongs to another section than the one before, the screen that says so. */
  const enter = (i, before = -1) => { if (before < 0 || all[i].a !== all[before].a) section(i); else ask(i); };
  const goOn = (i) => {
    if (!whensOk()) return;
    if (here.one) { goBack(); return; }   // one answer looked up to change it: back to the list
    trail.push(here);
    const to = onlyMissing ? missing().find((x) => x > i) : i + 1 < all.length ? i + 1 : null;
    if (to == null) review(); else enter(to, i);
  };
  const goBack = () => {
    if (!whensOk()) return;
    const was = trail.pop();
    if (!was) { here = null; api.set(intro()); api.el.querySelector('#pni-start')?.focus(); return; }
    if (was.kind === 'section') section(was.i); else if (was.kind === 'review') review(); else if (was.kind === 'mine') mine(was.i); else ask(was.i);
  };

  const progress = (i) => h('div', { class: 'pni-bar', 'aria-hidden': 'true' }, PNI.map((area, k) => {
    const mine = itemsFor(area, data.sex, age), done = mine.filter((q) => Object.hasOwn(answers, q.id)).length;
    return h('i', { class: k === all[i]?.a ? 'on' : '', style: `--p:${mine.length ? Math.round(done / mine.length * 100) : 0}%` });
  }));
  // A finished one that is being corrected is saved at once: there is nothing left to go through.
  function edited() { return !!last?.pni.complete && !missing().length && JSON.stringify([answers, whens]) !== began; }
  function keepBtn(id) { return h('button', { type: 'button', class: 'btn filled', id, onclick: (e) => { if (Date.now() >= quiet) save(true, e.currentTarget); } }, icon('check'), h('span', { class: 'lbl' }, 'Guardar los cambios')); }
  const laterBtn = () => pniCount(answers) > 0 && missing().length > 0 && h('div', { class: 'pni-out' }, h('button', { type: 'button', class: 'btn', id: 'pni-later', onclick: (e) => save(false, e.currentTarget) }, icon('schedule'), h('span', { class: 'lbl' }, 'Guardar y seguir otro día')));
  const backBtn = () => h('button', { type: 'button', class: 'btn', id: 'pni-back', onclick: goBack }, icon('arrow_back'), h('span', { class: 'lbl' }, 'Anterior'));
  function show(parts, focus) {
    clearTimeout(timer);
    shownAt = Date.now(); quiet = shownAt + 350;   // a double tap answers one question, not two
    api.set(parts);
    const el = api.el.querySelector(focus);
    el?.focus({ preventScroll: true });
  }

  function section(i) {
    const { area, a, of } = all[i], n = onlyMissing ? missing().filter((x) => all[x].a === a).length : of;
    here = { kind: 'section', i };
    show({
      title: 'Cuestionario PNI',
      body: h('div', { class: 'pni-new' }, progress(i),
        h('div', { class: 'pni-new-in' },
          h('span', { class: 'pni-ico' }, icon(area.icon)),
          h('h3', { id: 'pni-sec', tabindex: '-1' }, h('span', { class: 'pni-kick' }, a || n < of ? 'Nueva sección' : 'Primera sección'), h('span', { class: 'sr-only' }, ': '), h('span', { class: 'pni-name' }, area.title)),
          h('p', { class: 'muted' }, `Sección ${a + 1} de ${PNI.length} · ${n < of ? (n === 1 ? 'Falta 1 pregunta' : `Faltan ${n} preguntas`) : plural(n, 'pregunta', 'preguntas')}`)),
        errorBox('pni-error'), laterBtn()),
      foot: [backBtn(), h('button', { type: 'button', class: 'btn filled', id: 'pni-go', onclick: () => { if (Date.now() < quiet) return; trail.push(here); ask(i); } }, 'Empezar', icon('arrow_forward'))],
    }, '#pni-sec');
  }

  function ask(i, one = false) {
    const { q, area, a, k, of } = all[i], id = 'pni-' + q.id;
    here = { kind: 'ask', i, one };
    const has = () => Object.hasOwn(answers, q.id);
    const main = h('button', { type: 'button', id: 'pni-next', onclick: () => { if (Date.now() >= (has() ? quiet : shownAt + 600)) goOn(i); } });   // (skipping twice by accident takes longer)
    const label = () => { main.className = 'btn ' + (has() ? 'filled' : 'tonal'); main.replaceChildren(one ? 'Hecho' : has() ? 'Siguiente' : 'Saltar', icon(one ? 'check' : 'arrow_forward')); if (off) off.hidden = !has(); };
    const off = q.type === 'text' ? null : h('button', { type: 'button', class: 'btn', id: 'pni-clear', onclick: () => { clearTimeout(timer); delete answers[q.id]; keep(); ask(i, one); } }, icon('close'), 'Quitar esta respuesta');
    label();
    show({
      title: area.title,
      body: h('div', { class: 'pni-one' }, h('div', { class: 'pni-top' }, progress(i),
        h('p', { class: 't-small muted', id: 'pni-step' }, h('span', { class: 'sr-only' }, `${area.title}. `), `Sección ${a + 1} de ${PNI.length} · Pregunta ${k + 1} de ${of}${one || !missing().length ? '' : ` · ${missing().length === 1 ? 'Falta 1' : `Faltan ${missing().length}`}`}`)),
        h('h3', { class: 'pni-ask', id: id + '-t', tabindex: '-1', 'aria-describedby': 'pni-step' }, q.q),
        q.type === 'text' ? written(q, id, label, i) : chosen(q, id, i, label),
        errorBox('pni-error'), h('div', { class: 'row pni-out-row' }, laterBtn(), off)),
      foot: [backBtn(), main],
    }, `#${id}-t`);
  }

  /** Pressing an answer keeps it and goes on to the next question. */
  function chosen(q, id, i, label) {
    let picked = false;
    const box = h('div', { class: 'pni-opts', role: 'group', 'aria-labelledby': id + '-t', 'aria-describedby': 'pni-how', id: id + '-q' },
      h('span', { class: 'sr-only', id: 'pni-how' }, here.one ? 'Elige una. Al pulsarla vuelves a la lista.' : 'Elige una. Al pulsarla pasas a la siguiente pregunta.'),
      q.type === 'freq' ? h('p', { class: 'muted' }, '¿Con qué frecuencia?') : null,
      q.options.map(([v, text]) => h('button', { type: 'button', class: 'pni-opt', 'data-v': v, 'aria-pressed': String(answers[q.id] === v), onclick: (e) => {
        if (picked || Date.now() < quiet) return;
        picked = true;
        answers[q.id] = v; keep();
        for (const b of box.querySelectorAll('.pni-opt')) b.setAttribute('aria-pressed', String(b === e.currentTarget));
        label();
        // Long enough to see which one was pressed; and it waits if leaving is being asked, or something is being saved.
        timer = setTimeout(() => { picked = false; if (box.isConnected && api.el.querySelector('.guard').hidden && !api.el.classList.contains('is-saving')) goOn(i); }, 260);
      } }, h('span', { class: 'pni-dot', 'aria-hidden': 'true' }, icon('check')), h('span', null, text))));
    return box;
  }

  function written(q, id, label, i) {
    const w = q.when ? whenField(id + '-w', '¿Cuándo fue?', { start: 'none', birth: data.birth }) : null;
    const moved = () => { const v = answers[q.id] && w.value(); if (v) whens[q.id] = v; else delete whens[q.id]; keep(); };
    const box = h('textarea', { id, maxlength: '1500', value: answers[q.id] === q.none ? '' : answers[q.id] || '', 'aria-labelledby': id + '-t', 'aria-describedby': q.hint ? id + '-hint' : null, oninput: () => {
      const t = box.value.trim();
      if (t) answers[q.id] = t; else delete answers[q.id];
      if (none) { none.setAttribute('aria-pressed', 'false'); delete none.dataset.sure; none.lastChild.textContent = q.none; }
      if (w) { w.node.hidden = !t; w.watch(t); moved(); }
      keep(); label();
    } });
    // Nothing to tell is an answer too: one tap, and it is not asked again.
    const none = q.none ? h('button', { type: 'button', class: 'pni-opt', id: 'pni-none', 'aria-pressed': String(answers[q.id] === q.none), onclick: () => {
      if (Date.now() < quiet) return;
      // What was written is not wiped by one tap next to it.
      if (box.value.trim() && !none.dataset.sure) { none.dataset.sure = '1'; none.lastChild.textContent = `Borrar lo escrito y poner «${q.none}»`; return; }
      box.value = ''; answers[q.id] = q.none; delete whens[q.id]; keep(); if (w) w.node.hidden = true;
      none.setAttribute('aria-pressed', 'true'); label();
      clearTimeout(timer); timer = setTimeout(() => { if (box.isConnected && answers[q.id] === q.none && api.el.querySelector('.guard').hidden && !api.el.classList.contains('is-saving')) goOn(i); }, 260);
    } }, h('span', { class: 'pni-dot', 'aria-hidden': 'true' }, icon('check')), h('span', null, q.none)) : null;
    if (w) {
      if (whens[q.id]) w.set(whens[q.id]);
      w.node.hidden = !box.value.trim();
      w.node.addEventListener('input', moved); w.node.addEventListener('change', moved);
    }
    return h('div', { class: 'stack', id: id + '-q' }, h('div', { class: 'field' }, q.hint ? h('span', { class: 'hint', id: id + '-hint' }, q.hint) : null, box), w ? w.node : null, none);
  }

  /** The end: what is left unanswered, each a tap away, or that nothing is. */
  function review() {
    const left = missing();
    here = { kind: 'review' };
    show({
      title: 'Repaso final', onBack: left.length ? goBack : null,
      body: h('div', { class: 'stack', style: 'gap:20px' }, progress(-1),
        h('h3', { class: 't-title', id: 'pni-rest', tabindex: '-1' }, left.length ? (left.length === 1 ? 'Queda 1 pregunta sin contestar' : `Quedan ${left.length} preguntas sin contestar`) : 'Has contestado todas las preguntas'),
        h('p', null, left.length ? 'Puedes contestarlas ahora o terminar así. Toca una para ir a ella.' : 'Pulsa «Terminar» para guardarlo.'),
        left.length ? PNI.map((area, a) => { const mine = left.filter((i) => all[i].a === a); return mine.length ? h('section', { class: 'stack tight' }, h('h4', { class: 't-label' }, area.title),
          h('ul', { class: 'pni-rest' }, mine.map((i) => h('li', null, h('button', { type: 'button', class: 'pni-opt', 'data-q': all[i].q.id, onclick: () => { onlyMissing = true; trail.push(here); ask(i); } }, h('span', null, all[i].q.q), icon('chevron_right')))))) : null; }) : null,
        errorBox('pni-error'),
        pniCount(answers) ? h('div', { class: 'row pni-out-row' }, h('button', { type: 'button', class: 'btn', id: 'pni-mine', onclick: () => { trail.push(here); mine(); } }, icon('edit_note'), 'Ver o cambiar mis respuestas'), left.length ? laterBtn() : null) : null),
      foot: left.length ? [
        h('button', { type: 'button', class: 'btn', id: 'pni-end', onclick: (e) => { if (Date.now() >= quiet) save(true, e.currentTarget); } }, h('span', { class: 'lbl' }, 'Terminar así')),
        h('button', { type: 'button', class: 'btn filled', id: 'pni-fill', onclick: () => { if (Date.now() < quiet) return; onlyMissing = true; trail.push(here); enter(left[0]); } }, 'Contestarlas', icon('arrow_forward')),
      ] : [backBtn(), h('button', { type: 'button', class: 'btn filled', id: 'pni-end', onclick: (e) => { if (Date.now() >= quiet) save(true, e.currentTarget); } }, icon('check'), h('span', { class: 'lbl' }, 'Terminar'))],
    }, '#pni-rest');
  }

  /** Everything answered so far, by section, each a tap away to change it. */
  function mine(back = null) {
    here = { kind: 'mine' };
    // One taken off is no longer in the list: the next one takes its place.
    if (back != null) { const said = all.map((x, i) => i).filter((i) => Object.hasOwn(answers, all[i].q.id)); back = said.find((i) => i >= back) ?? said.at(-1) ?? null; }
    show({
      title: 'Mis respuestas', onBack: goBack,
      body: h('div', { class: 'stack', style: 'gap:20px' },
        h('p', { id: 'pni-mine-t', tabindex: '-1' }, pniCount(answers) ? 'Toca una respuesta para cambiarla.' : 'Todavía no hay ninguna respuesta.'),
        PNI.map((area, a) => { const said = all.map((x, i) => i).filter((i) => all[i].a === a && Object.hasOwn(answers, all[i].q.id)); return said.length ? h('section', { class: 'stack tight' }, h('h3', { class: 't-label' }, area.title),
          h('ul', { class: 'pni-rest' }, said.map((i) => h('li', null, h('button', { type: 'button', class: 'pni-opt', 'data-q': all[i].q.id, onclick: () => { trail.push({ kind: 'mine', i }); ask(i, true); } },
            h('span', null, h('span', { class: 'pni-was' }, all[i].q.q), h('strong', null, answerText(all[i].q.id, answers[all[i].q.id]))), icon('chevron_right')))))) : null; }),
        errorBox('pni-error')),
      foot: [h('button', { type: 'button', class: edited() ? 'btn' : 'btn filled', id: 'pni-mine-ok', onclick: goBack }, 'Volver'), edited() ? keepBtn('pni-mine-save') : null],
    }, back == null ? '#pni-mine-t' : `[data-q="${all[back].q.id}"]`);
    if (back != null) document.activeElement?.scrollIntoView({ block: 'center' });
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
    if ((!complete || !missing().length) && again && JSON.stringify([answers, whens]) === began) {
      saved = true; sess.del('pni.' + pid); api.close();
      snackbar('No has cambiado nada: sigue guardado como estaba.');
      return;
    }
    clearTimeout(timer);
    showError('pni-error', '');
    setBusy(btn, true, 'Guardando…');
    try {
      // (anew: it holds everything that counts, so nothing from before is added to it, not even an answer taken off now)
      await actions.savePni(pid, { v: 1, complete: complete || !missing().length, total, anew: true, answers: { ...answers }, whens: { ...whens } });
      saved = true;
      if (!complete && missing().length && before) sess.set('pni.' + pid, { answers: {}, whens: {}, again: false, before }); else sess.del('pni.' + pid);
      if (complete && later()) { setBusy(btn, false); done(); } else api.close();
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
