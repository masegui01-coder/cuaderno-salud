// The four destinations and the pieces they share. Every function returns DOM nodes.

import { h, icon, field, fmtDate, fmtDateTime, relDay, dayParts, ageFrom, initials, num, todayISO } from './dom.js';
import { S, later, laterText, pendingFor, profile, hidden, seenBy, labelOf, profilesSorted, ficha, fichaVersions, entriesOf, analysesOf, testsOf, labSeries, pniOf, byText, voiceOf, unheardClips } from './store.js';
import { U, actions, assetUrl, working, drafts } from './core.js';
import { fmtWhen } from './when.js';
import { withVoice, canVoice, storedClips, clipsOf } from './audio.js';
import { pniWhere } from './pni.js';
import { claudeAsks } from './guion.js';
import {
  HUES, HUE_NAMES, KINDS, FILTERS, METRICS, FICHA, URGENCY, TRIGGERS, AXIS, EVIDENCE,
  metricValue, fichaMissing, FICHA_FIELDS, entryTitle, entrySnippet, outOfRange, unread, fieldText
} from './model.js';

const SVG = 'http://www.w3.org/2000/svg';
const s = (tag, attrs) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

const canAsk = () => S.canWrite && (!!S.sample || later());

/** On the family's page: what is waiting for the Claude notebook, so nobody wonders where the valoración is. */
function pendingNotice(pid) {
  if (!later()) return null;
  const { unread, fresh, requests } = pendingFor(pid);
  const parts = [];
  if (unread.length) parts.push(unread.length === 1 ? '1 archivo por leer' : `${unread.length} archivos por leer`);
  const news = fresh.filter((e) => e.kind !== 'file').length;
  if (news) parts.push(news === 1 ? '1 anotación nueva' : `${news} anotaciones nuevas`);
  if (requests.length) parts.push(requests.length === 1 ? '1 valoración pedida' : `${requests.length} valoraciones pedidas`);
  if (!parts.length) return null;
  const list = parts.length > 1 ? parts.slice(0, -1).join(', ') + ' y ' + parts[parts.length - 1] : parts[0];
  const asked = requests.filter((r) => r.question);
  return h('div', { class: 'notice', id: 'pending-note' }, icon('hourglass_top'), h('div', { class: 'stack tight' },
    h('span', null, h('strong', null, 'Pendiente de Claude: '), `${list}. Se hará ${laterText()}.`),
    asked.length ? h('ul', { class: 'asked' }, asked.slice(0, 5).map((r) => h('li', null, `«${r.question}»`, r.audio?.length ? h('span', { class: 't-small muted' }, ' · dictada con un audio') : null, byText(r) ? h('span', { class: 't-small muted' }, ' · ', byNode(r)) : null))) : null));
}

// After a run of automatic valoraciones in the Claude notebook: all of them, the most urgent first, until closed.
function batchNotice() {
  const b = U.batchNotice;
  if (!b || !b.items.some((it) => !hidden(it.pid))) return null;
  return h('section', { class: 'notice batch', id: 'batch-note', 'aria-labelledby': 'batch-title' }, icon('auto_awesome'), h('div', { class: 'stack tight' },
    h('strong', { id: 'batch-title' }, `Claude ha hecho ${b.items.filter((it) => !hidden(it.pid)).length === 1 ? '1 valoración' : b.items.filter((it) => !hidden(it.pid)).length + ' valoraciones'}`),
    h('ul', { class: 'batch-list' }, b.items.filter((it) => !hidden(it.pid)).map((it) => {
      const u = URGENCY[it.urgencia] || URGENCY.rutina;
      return h('li', null, h('button', { type: 'button', class: 'btn small', 'data-fk': 'batch-' + it.pid, onclick: () => actions.selectPerson(it.pid) },
        h('span', { class: `pill ${u.pill} plain` }, u.short), profile(it.pid)?.name || 'Sin nombre'));
    })),
    h('div', null, h('button', { type: 'button', class: 'btn tonal small', id: 'batch-close', onclick: () => actions.closeBatch() }, 'Entendido'))));
}
// A person whose last valoración asks to act soon carries a dot on their chip.
function urgencyOf(pid) {
  const last = analysesOf(pid)[0];
  const u = last?.result?.urgencia;
  return u === 'urgente' || u === 'pronto' ? u : '';
}
// A button that starts a job: it stays focusable while Claude is busy and app.js keeps its state in step.
const lock = () => ({ 'data-lock': '', 'aria-disabled': working() ? 'true' : null });

/**
 * Who wrote it, as a node. What came from the Claude notebook carries the Claude mark (an icon in a tonal chip), which
 * no account name can imitate: names are only letters.
 */
export function byNode(item, prefix = '') {
  const text = byText(item);
  if (!text) return null;
  if (!item.by) return h('span', { class: 'by-owner' }, prefix, icon('auto_awesome'), text);
  return h('bdi', null, prefix + text);
}

// ---------- People ----------
export function renderPeople() {
  const people = profilesSorted();
  if (!people.length) return [];
  return [
    ...people.map((p) => {
      const urg = urgencyOf(p.id);
      return h('button', {
        type: 'button', class: 'person', 'aria-pressed': String(p.id === U.pid), style: `--h:${p.hue ?? 250}`, 'data-fk': 'p-' + p.id,
        onclick: () => actions.selectPerson(p.id),
      }, h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(p.name)), h('bdi', { class: 'nm' }, labelOf(p)),
        urg ? h('span', { class: 'udot ' + urg, title: URGENCY[urg].short }, h('span', { class: 'sr-only' }, `: ${URGENCY[urg].short.toLowerCase()}`)) : null);
    }),
    S.canWrite && h('button', { type: 'button', class: 'person add', id: 'person-add', onclick: () => actions.openPerson() }, icon('person_add'), h('span', { class: 'nm' }, 'Añadir persona')),
  ];
}

// ---------- Job bar ----------
export function renderJob() {
  const job = U.job;
  if (!job) return null;
  // Work on a notebook that is not shared with whoever is here is not told: it would say that somebody has just written.
  const who = job.hush ? '' : profile(job.pid)?.name, queue = U.queue.filter((q) => !hidden(q.pid)).length;
  if (job.hush && !job.error) return queue ? [h('strong', null, 'Claude lo valorará en cuanto termine lo que tiene entre manos')] : null;
  const waiting = [
    queue ? h('p', { class: 't-small' }, queue === 1 ? 'Hay 1 cosa más en espera: irá después.' : `Hay ${queue} cosas más en espera: irán después, una a una.`) : null,
    U.failed.length ? h('p', { class: 't-small' }, U.failed.length === 1 ? '1 cosa no se ha podido hacer; te diré por qué al terminar.' : `${U.failed.length} cosas no se han podido hacer; te diré por qué al terminar.`) : null,
  ];
  if (job.error) {
    return [
      h('div', { class: 'row' },
        h('div', { role: 'alert', class: 'job-err' }, h('span', { class: 't-small' }, job.hush ? 'Una valoración no se ha podido completar' : `No se ha podido completar: ${job.title.toLowerCase()}` + (who ? ` · ${who}` : '')), h('strong', null, job.error)),
        h('div', { class: 'row', style: 'flex:none' },
          job.task && h('button', { type: 'button', class: 'btn small', id: 'job-retry', onclick: () => actions.retryJob() }, 'Reintentar'),
          h('button', { type: 'button', class: 'btn small', id: 'job-close', onclick: () => actions.dismissJob() }, 'Cerrar'))),
      ...waiting,
    ];
  }
  return [
    h('div', { class: 'row' },
      h('strong', null, job.title + (who ? ` · ${who}` : '')),
      h('button', { type: 'button', class: 'btn small', id: 'job-stop', onclick: () => actions.cancelJob() }, icon('stop_circle'), 'Parar')),
    h('div', { class: 'progress', 'aria-hidden': 'true' }),
    h('ol', { class: 'steps' }, job.steps.map((label, i) => h('li', { class: i < job.at ? 'done' : i === job.at ? 'on' : '' },
      i < job.at ? icon('check') : null, label + (i === job.at && job.note ? ` (${job.note.toLowerCase()})` : '')))),
    job.at === job.aiStep && h('p', { class: 't-small' }, 'Claude suele tardar entre 20 segundos y un par de minutos. Puedes seguir usando el cuaderno.'),
    ...waiting,
  ];
}

// ---------- Notices ----------
function statusNotices() {
  const out = [];
  if (S.dead) out.push(h('div', { class: 'notice err', role: 'alert' }, icon('error'), h('div', null,
    h('span', null, 'Se ha perdido la conexión con el cuaderno. Lo que ves puede no estar al día.'),
    h('button', { type: 'button', class: 'btn tonal small', id: 'reconnect', onclick: () => actions.reconnect() }, icon('refresh'), 'Volver a conectar'))));
  else if (S.slow) out.push(h('div', { class: 'notice warn' }, icon('schedule'), h('div', null, 'El cuaderno tarda en responder. Lo que ves puede no estar al día; se actualizará solo.')));
  if (!S.canWrite) out.push(h('div', { class: 'notice' }, icon('lock'), h('div', null, 'Puedes leer este cuaderno, pero no añadir nada. Pide a quien lo creó que te invite como editor.')));
  return out;
}

// ---------- Welcome (no people yet) ----------
export function personFields(prefix, name = '') {
  return [
    field(prefix + '-name', 'Nombre',
      h('input', { class: 'input', id: prefix + '-name', type: 'text', maxlength: '40', autocomplete: 'off', placeholder: 'Por ejemplo, Marta', value: name, 'aria-required': 'true', 'data-guard': '' })),
    h('fieldset', { class: 'field', style: 'border:0;padding:0;margin:0' },
      h('legend', { class: 'lbl', style: 'padding:0;margin-bottom:6px;font-weight:700;font-size:.875rem' }, 'Color de su cuaderno'),
      h('div', { class: 'hues' }, HUES.map((hue, i) => h('label', { style: `--h:${hue}` },
        h('input', { type: 'radio', name: prefix + '-hue', value: String(hue), checked: i === nextHueIndex(), 'aria-label': HUE_NAMES[hue] }),
        h('span', null, icon('check')))))),
  ];
}

/** Who sees a notebook, in a few words. */
export function seenText(pid) {
  const s = seenBy(pid);
  if (!s) return '';
  const n = s.rest.length;
  if (!s.mine) return s.owner ? `Es de ${s.owner.name}${n > 1 ? ` · lo veis ${n + 1}` : ''}` : 'Quien lo creó no tiene acceso ahora';
  return !n ? (s.away.length ? 'Ahora solo lo ves tú' : 'Solo lo ves tú') : n === 1 ? `Lo veis tú y ${s.rest[0].name}` : `Lo veis tú y ${n} personas más`;
}

/** The one limit of «only who you choose», said wherever that is promised. */
export const limitNote = () => h('p', { class: 't-small muted limit' }, 'La base de datos es de quien gestiona el cuaderno: su página no le enseña lo que no compartes, pero técnicamente podría llegar a ello. ',
  h('button', { type: 'button', class: 'linklike', onclick: () => document.getElementById('btn-privacy')?.click() }, 'Más sobre la privacidad'));

function nextHueIndex() {
  const used = new Set(S.profiles.map((p) => p.hue));
  const i = HUES.findIndex((x) => !used.has(x));
  return i < 0 ? 0 : i;
}

export function viewWelcome() {
  const mine = S.mode === 'web';
  const form = h('form', { class: 'card stack', id: 'first-form', novalidate: true, onsubmit: (e) => { e.preventDefault(); actions.submitPerson('first'); } },
    h('h2', { class: 't-title' }, mine ? 'Crea tu cuaderno' : 'Empieza por la primera persona'),
    mine ? h('p', { class: 'muted' }, 'Solo lo verás tú, hasta que lo compartas con quien quieras. Si alguien ya ha hecho el tuyo, pídele que lo comparta contigo y aparecerá aquí.') : null,
    mine ? limitNote() : null,
    personFields('first', mine ? String(U.me?.name || '').split(' ')[0] : ''),
    h('div', null, h('button', { type: 'submit', class: 'btn filled', id: 'first-save' }, icon('person_add'), mine ? 'Crear mi cuaderno' : 'Crear su cuaderno')));
  return h('section', { class: 'view welcome anim' },
    h('header', { class: 'hero' },
      h('h1', { class: 't-display' }, 'La salud de casa, anotada y con fecha'),
      h('p', { class: 'prose muted' }, 'Un cuaderno privado para cada persona: guarda sus antecedentes, sus síntomas y sus analíticas, y recibe una valoración orientativa cuando la pide.')),
    statusNotices(),
    unsavedCard(),
    mine && S.canWrite ? form : null,
    h('ol', { class: 'how' },
      h('li', null, h('b', null, 'Cuenta los antecedentes'), h('span', null, 'Enfermedades, operaciones, medicación y lo que haya en la familia.')),
      h('li', null, h('b', null, 'Anota y sube'), h('span', null, 'Síntomas, analíticas en PDF o foto, tensión, peso, notas. Todo queda fechado y nada se borra.')),
      h('li', null, h('b', null, 'Pide una valoración'), h('span', null, 'Posibles causas, pruebas que conviene pedir y señales para ir a urgencias.'))),
    !mine && S.canWrite ? form : null);
}

// ---------- Valoración (assessment) ----------
function likely(level) {
  const n = { alta: 3, media: 2, baja: 1 }[level] || 2;
  return h('span', { class: 'likely' },
    h('i', { 'aria-hidden': 'true' }, [1, 2, 3].map((i) => h('b', { class: i <= n ? 'on' : '' }))),
    `Probabilidad ${level}`);
}

function bullets(items, ico, cls) {
  return h('ul', { class: 'bullets' + (cls ? ' ' + cls : '') }, items.map((t) => h('li', null, icon(ico), h('span', null, t))));
}

// The PNI part: axes with their state and how solid the evidence behind each is, how they connect, and a plan.
function pniBlock(p) {
  return h('section', { class: 'pni-result stack' },
    h('h3', { class: 't-title sec-title' }, icon('psychology'), 'Mirada PNI'),
    p.resumen && h('p', { class: 'prose' }, p.resumen),
    p.ejes.length ? h('ul', { class: 'axes' }, p.ejes.map((x) => { const st = AXIS[x.estado]; return h('li', { class: 'axis' },
      h('div', { class: 'cause-head' }, h('h4', null, x.nombre), h('span', { class: `pill ${st.pill} plain` }, st.label)),
      x.explicacion && h('p', { class: 't-small' }, x.explicacion),
      x.evidencia && h('span', { class: 't-small muted ev' }, icon(x.evidencia === 'solida' ? 'verified' : 'info'), EVIDENCE[x.evidencia])); })) : null,
    p.conexiones.length ? h('div', { class: 'stack' }, h('h4', { class: 't-label' }, 'Cómo se relaciona'), bullets(p.conexiones, 'link')) : null,
    p.plan.length ? h('div', { class: 'stack' }, h('h4', { class: 't-label' }, 'Por dónde empezar'), h('ol', { class: 'plan' }, p.plan.map((x) => h('li', null, h('div', { class: 'stack tight' },
      h('strong', null, x.que), x.como && h('span', null, x.como), x.plazo && h('span', { class: 't-small muted' }, x.plazo)))))) : null,
    h('p', { class: 'foot' }, 'La PNI es una mirada de conjunto con evidencia desigual, no una prueba diagnóstica. Lo que apunte a una enfermedad se confirma con tu médico.'));
}

function assessment(a, { full }) {
  const r = a.result || {};
  const u = URGENCY[r.urgencia] || URGENCY.rutina;
  const kids = [
    h('div', { class: 'assess-head' },
      h('span', { class: 'assess-when mono' }, fmtDateTime(a.createdAt)),
      h('span', { class: 'pill plain' }, TRIGGERS[a.trigger] || 'Valoración')),
    h('div', { class: `urg u-${r.urgencia || 'rutina'}` }, icon(u.icon, 'fill'),
      h('div', null, h('strong', null, u.label), r.urgencia_motivo && h('span', null, r.urgencia_motivo))),
    r.resumen && h('p', { class: 'prose' }, r.resumen),
  ];
  if (a.question) {
    kids.push(h('div', { class: 'notice' }, icon('quiz'), h('div', null,
      h('span', { class: 't-small muted' }, `Pregunta${a.askedBy ? ' de ' + a.askedBy : ''}: ${a.question}`), r.respuesta && h('span', null, r.respuesta),
      storedClips(a.audio, { label: 'Audio de la pregunta', host: { coll: 'analyses', doc: a } }))));
  }
  if (r.posibilidades?.length) {
    kids.push(h('div', { class: 'stack' },
      h('h3', { class: 't-label' }, 'Posibles causas'),
      h('div', null, r.posibilidades.map((c) => h('div', { class: 'cause' },
        h('div', { class: 'cause-head' }, h('h4', null, c.nombre), likely(c.probabilidad)),
        c.explicacion && h('p', { class: 't-small' }, c.explicacion),
        full && (c.a_favor?.length || c.en_contra?.length) ? h('ul', { class: 'procon' },
          (c.a_favor || []).map((t) => h('li', null, icon('add'), h('span', { class: 'sr' }, 'A favor: '), h('span', null, t))),
          (c.en_contra || []).map((t) => h('li', null, icon('help'), h('span', { class: 'sr' }, 'En contra o dudoso: '), h('span', null, t)))) : null)))));
  }
  if (r.senales_alarma?.length) {
    kids.push(h('div', { class: 'stack' }, h('h3', { class: 't-label' }, 'Ve a urgencias sin esperar si aparece'), bullets(r.senales_alarma, 'warning', 'alarm')));
  }
  if (full && r.pruebas?.length) {
    kids.push(h('div', { class: 'stack' }, h('h3', { class: 't-label' }, 'Pruebas que conviene pedir'),
      h('ul', { class: 'bullets' }, r.pruebas.map((t) => h('li', null, icon('science'),
        h('span', null, h('strong', null, t.nombre), t.para_que ? ` — ${t.para_que}` : '', t.quien ? ` (${t.quien})` : ''))))));
  }
  if (full && r.mientras_tanto?.length) {
    kids.push(h('div', { class: 'stack' }, h('h3', { class: 't-label' }, 'Mientras tanto'), bullets(r.mientras_tanto, 'check')));
  }
  if (r.pni) {
    kids.push(full ? pniBlock(r.pni) : h('div', { class: 'notice' }, icon('psychology'), h('div', null, h('strong', null, 'Incluye la mirada PNI'), h('span', null, r.pni.resumen.length > 220 ? r.pni.resumen.slice(0, 220).replace(/\s\S*$/, '') + '…' : r.pni.resumen))));
  }
  if (r.preguntas?.length) {
    const answered = S.entries.some((e) => e.kind === 'answers' && e.analysisId === a.id) || (a === analysesOf(a.pid)[0] && !claudeAsks(a.pid).length);
    kids.push(h('div', { class: 'card ter stack' },
      h('h3', { class: 't-title' }, r.preguntas.length === 1 ? 'Una pregunta para afinar' : `${r.preguntas.length} preguntas para afinar`),
      bullets(r.preguntas, 'help'),
      answered
        ? h('span', { class: 'pill ok', style: 'justify-self:start' }, icon('check'), 'Respondidas')
        : S.canWrite && (S.sample || later()) && h('div', null, h('button', { type: 'button', class: 'btn filled small', ...lock(), 'data-fk': 'ans-' + a.id, onclick: () => actions.openAnswers(a.id) }, icon('edit_note'), 'Responder por escrito'),
          a === analysesOf(a.pid)[0] && h('button', { type: 'button', class: 'btn small', 'data-fk': 'ans-chat-' + a.id, onclick: () => actions.openAssistant(a.pid) }, icon('forum'), 'De una en una'))));
  }
  kids.push(h('p', { class: 'foot' }, 'Orientativo: no es un diagnóstico. Confírmalo con tu médico.'));
  if (!full) kids.push(h('div', null, h('a', { class: 'btn tonal small', href: '#valoraciones' }, 'Ver la valoración completa')));
  return h('article', { class: 'card assess' }, kids);
}

// ---------- Tests ----------
const STATUS_WORD = { hecha: 'hecha', descartada: 'descartada', pendiente: 'vuelta a pendiente' };
/** Earlier changes of a test's status, so a recovered or re-done test shows how it got there. */
function testHistory(t) {
  const steps = (t.history || []).slice(0, -1);
  if (!steps.length) return null;
  return h('span', { class: 'mono' }, 'Antes: ' + steps.map((x) => `${STATUS_WORD[x.status] || x.status} el ${fmtDate(x.at)}`).join(' · '));
}

function testsSection(pid) {
  const all = testsOf(pid);
  const pending = all.filter((t) => t.status === 'pendiente');
  const closed = all.filter((t) => t.status !== 'pendiente');
  if (!all.length) return null;
  const rank = { alta: 0, media: 1, baja: 2 };
  pending.sort((a, b) => (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1));
  return h('section', { class: 'section' },
    h('div', { class: 'section-head' }, h('h2', { class: 't-headline' }, 'Pruebas sugeridas'),
      pending.length ? h('span', { class: 'pill plain mono' }, `${pending.length} pendiente${pending.length === 1 ? '' : 's'}`) : null),
    h('div', { class: 'card' },
      pending.length ? pending.map((t) => h('div', { class: 'test' },
        h('div', { class: 'test-body' },
          h('span', { class: 'test-name' }, t.name),
          t.why && h('span', { class: 't-small muted' }, t.why),
          h('div', { class: 'test-meta' },
            t.priority === 'alta' && h('span', { class: 'pill warn plain' }, 'Prioritaria'),
            t.who && h('span', null, t.who),
            h('span', { class: 'mono' }, `Sugerida el ${fmtDate(t.createdAt)}`), testHistory(t)),
          S.canWrite && h('div', { class: 'row', style: 'margin-top:6px' },
            h('button', { type: 'button', class: 'btn tonal small', 'data-fk': `t-${t.id}-ok`, 'aria-label': `Ya está hecha: ${t.name}`, onclick: () => actions.markTest(t.id, 'hecha') }, icon('check'), 'Ya está hecha'),
            h('button', { type: 'button', class: 'btn small', 'data-fk': `t-${t.id}-no`, 'aria-label': `Descartar: ${t.name}`, onclick: () => actions.markTest(t.id, 'descartada') }, 'Descartar')))))
        : h('p', { class: 'muted' }, 'No queda ninguna pendiente.'),
      closed.length ? detailsBlock('tests-closed-' + pid, `Hechas y descartadas (${closed.length})`,
        closed.map((t) => h('div', { class: 'test done' }, h('div', { class: 'test-body' },
          h('span', { class: 'test-name' }, t.name),
          h('div', { class: 'test-meta' }, h('span', { class: 'mono' }, `${t.status === 'hecha' ? 'Hecha' : 'Descartada'} el ${fmtDate(t.statusAt)}`), testHistory(t)),
          S.canWrite && h('div', null, h('button', { type: 'button', class: 'btn small', 'data-fk': `t-${t.id}-back`, 'aria-label': `Volver a pendiente: ${t.name}`, onclick: () => actions.markTest(t.id, 'pendiente') }, icon('history'), 'Volver a pendiente')))))) : null));
}

function detailsBlock(id, summary, content) {
  const d = h('details', { class: 'more', open: U.open.has(id) },
    h('summary', { 'data-fk': 'd-' + id }, h('span', null, summary), icon('expand_more')),
    h('div', null, content));
  d.addEventListener('toggle', () => { if (d.open) U.open.add(id); else U.open.delete(id); });
  return d;
}

// ---------- Measurements ----------
function sparkline(series) {
  const W = 120, H = 32, P = 4;
  const all = series.flat();
  const lo = Math.min(...all), hi = Math.max(...all);
  const span = hi - lo || 1;
  const n = series[0].length;
  const x = (i) => P + (i * (W - 2 * P)) / Math.max(1, n - 1);
  const y = (v) => H - P - ((v - lo) / span) * (H - 2 * P);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, 'aria-hidden': 'true', style: `width:${W}px;max-width:100%` });
  series.forEach((line, k) => {
    svg.append(s('polyline', {
      points: line.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' '),
      fill: 'none', stroke: 'currentColor', 'stroke-width': k === 0 ? 2 : 1.5, 'stroke-opacity': k === 0 ? 0.9 : 0.5,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }));
    svg.append(s('circle', { cx: x(n - 1).toFixed(1), cy: y(line[n - 1]).toFixed(1), r: k === 0 ? 3 : 2.5, fill: 'currentColor' }));
  });
  return svg;
}

function tilesSection(pid) {
  const readings = entriesOf(pid).filter((e) => e.kind === 'measure' && e.metrics).reverse(); // oldest first
  const tiles = METRICS.map((metric) => {
    const have = readings.filter((e) => metric.fields.every((f) => e.metrics[f] != null));
    if (!have.length) return null;
    const last = have[have.length - 1];
    const flag = metric.flag(last.metrics);
    const recent = have.slice(-12);
    return h('div', { class: 'tile' + (flag ? ' flag' : '') },
      h('span', { class: 'tile-k' }, icon(metric.icon), metric.label),
      h('span', { class: 'tile-v' }, metricValue(metric, last.metrics), h('small', null, metric.unit)),
      recent.length > 1 ? sparkline(metric.fields.map((f) => recent.map((e) => e.metrics[f]))) : null,
      h('span', { class: 'tile-d' }, flag ? `${flag} · ${relDay(last.date)}` : `${relDay(last.date)}${recent.length > 1 ? ` · ${recent.length} medidas` : ''}`));
  }).filter(Boolean);
  if (!tiles.length) return null;
  return h('section', { class: 'section' },
    h('h2', { class: 't-headline' }, 'Mediciones'),
    h('div', { class: 'tiles' }, tiles));
}

// ---------- The same lab value across analíticas ----------
function labsSection(pid) {
  const flagged = (x) => x.estado === 'alto' || x.estado === 'bajo';
  const picks = [...labSeries(pid).values()]
    .map((list) => ({ list, now: list[list.length - 1], prev: list[list.length - 2] || null }))
    .filter((x) => x.prev || flagged(x.now))
    .sort((a, b) => (flagged(b.now) - flagged(a.now)) || (!!b.prev - !!a.prev) || b.now.date.localeCompare(a.now.date))
    .slice(0, 6);
  if (!picks.length) return null;
  return h('section', { class: 'section' },
    h('h2', { class: 't-headline' }, 'Analíticas en el tiempo'),
    h('p', { class: 't-small muted' }, 'El mismo valor en tus analíticas, de la más antigua a la última. Primero lo que está fuera de rango.'),
    h('div', { class: 'tiles' }, picks.map(({ list, now, prev }) => {
      const recent = list.slice(-12);
      const state = flagged(now) ? (now.estado === 'alto' ? 'Alto' : 'Bajo') : '';
      return h('button', { type: 'button', class: 'tile lab-tile' + (state ? ' flag' : ''), 'data-fk': 'lab-' + now.key, onclick: () => actions.openEntry(now.entryId) },
        h('span', { class: 'tile-k' }, icon('science'), h('span', null, now.nombre)),
        h('span', { class: 'tile-v' }, now.valor, now.unidad ? h('small', null, now.unidad) : null),
        recent.length > 1 ? sparkline([recent.map((x) => x.n)]) : null,
        h('span', { class: 'tile-d' }, [state, prev ? `antes ${prev.valor} (${fmtDate(prev.date)})` : fmtDate(now.date)].filter(Boolean).join(' · ')));
    })));
}

// ---------- Timeline ----------
/** What was told with its own date (to the assistant, in an answer, in the PNI), as moments of its own in the timeline. */
function tellings(entries) {
  const out = [];
  for (const e of entries) {
    for (const x of e.qa || []) if (x.date && (x.prec !== 'day' || x.date !== e.date) && !/^rev-/.test(x.id || '')) out.push({ told: e, id: e.id, date: x.date, prec: x.prec, q: x.q, text: x.a });
    for (const [id, w] of Object.entries(e.pni?.whens || {})) out.push({ told: e, id: e.id, date: w.date, prec: w.prec, q: 'En el cuestionario PNI', text: e.pni.answers[id] });
  }
  return out;
}
const newest = (a, b) => (b.date || '').localeCompare(a.date || '');
// The date column says only what is known: a day, a month, or just that year.
const dateCell = (e, d) => (e.prec === 'year' ? [h('b', { class: 'approx' }, '—'), h('span', null, 'ese año')]
  : e.prec === 'month' ? [h('b', { class: 'approx' }, '—'), h('span', null, d.month)]
  : [h('b', null, (e.prec === 'approx' ? '≈' : '') + d.day), h('span', null, d.month)]);

function timeline(entries) {
  const out = [];
  let year = null;
  const notes = new Map();
  for (const a of S.addenda) if (!a.voice || a.host) notes.set(a.entryId, (notes.get(a.entryId) || 0) + 1);
  for (const e of entries) {
    const d = dayParts(e.date);
    if (d.year !== year) { year = d.year; out.push(h('div', { class: 'year' }, String(year || 'Sin fecha'))); }
    if (e.told) {
      out.push(h('button', { type: 'button', class: 'tl-item k-told', 'data-fk': `told-${e.id}-${out.length}`, onclick: () => actions.openEntry(e.id) },
        h('span', { class: 'tl-date' }, dateCell(e, d)),
        h('span', { class: 'tl-ico', 'aria-hidden': 'true' }, icon('event')),
        h('span', { class: 'tl-body' }, h('span', { class: 'tl-title' }, e.text), h('span', { class: 'tl-text' }, `${fmtWhen(e.date, e.prec)[0].toUpperCase()}${fmtWhen(e.date, e.prec).slice(1)}. Contado el ${fmtDate(e.told.date || e.told.createdAt)}: ${e.q}`)),
        h('span', { class: 'tl-go', 'aria-hidden': 'true' }, icon('chevron_right'))));
      continue;
    }
    const k = KINDS[e.kind] || KINDS.note;
    const out_of = e.kind === 'file' ? outOfRange(e).length : 0;
    const files = e.files || [];
    const extra = (notes.get(e.id) || 0) + (e.addenda || []).length;
    const pending = unread(e);
    out.push(h('button', { type: 'button', class: `tl-item k-${k.filter}`, 'data-fk': 'e-' + e.id, onclick: () => actions.openEntry(e.id) },
      h('span', { class: 'tl-date' }, dateCell(e, d)),
      h('span', { class: 'tl-ico', 'aria-hidden': 'true' }, icon(e.kind === 'file' && e.docType === 'foto' ? 'image' : k.icon)),
      h('span', { class: 'tl-body' },
        h('span', { class: 'tl-title' }, entryTitle(e)),
        h('span', { class: 'tl-text' }, entrySnippet(e)),
        (out_of || pending || e.reading?.legible === false || e.reading?.leidas < e.reading?.paginas || extra || e.audio?.length) ? h('span', { class: 'tl-tags' },
          e.voice?.pending.length ? h('span', { class: 'pill warn plain' }, icon('voice_over_off'), 'Sin transcribir') : e.audio?.length ? h('span', { class: 'pill plain' }, icon('graphic_eq'), e.audio.length === 1 ? 'Con audio' : `${e.audio.length} audios`) : null,
          out_of ? h('span', { class: 'pill err plain' }, `${out_of} valor${out_of === 1 ? '' : 'es'} fuera de rango`) : null,
          pending ? h('span', { class: 'pill warn plain' }, e.reading?.status === 'missing' ? 'No se puede leer' : 'Sin leer') : null,
          e.reading?.legible === false ? h('span', { class: 'pill warn plain' }, 'Lectura dudosa') : null,
          e.reading?.leidas < e.reading?.paginas ? h('span', { class: 'pill warn plain' }, `Leídas ${e.reading.leidas} de ${e.reading.paginas} páginas`) : null,
          extra ? h('span', { class: 'pill plain' }, `${extra} aclaraci${extra === 1 ? 'ón' : 'ones'}`) : null) : null,
        files.length ? h('span', { class: 'thumbs' }, files.slice(0, 4).map((f) => h('img', { class: 'thumb', src: assetUrl(f.id), 'data-asset': f.id, alt: '', loading: 'lazy' })),
          files.length > 4 ? h('span', { class: 'pill plain', style: 'align-self:center' }, `+${files.length - 4}`) : null) : null),
      h('span', { class: 'tl-go', 'aria-hidden': 'true' }, icon('chevron_right'))));
  }
  return h('div', { class: 'tl' }, out);
}

// ---------- What to do now ----------
function quick(pid) {
  if (!S.canWrite) return null;
  const act = (id, ico, title, text, run, main) => h('button', { type: 'button', class: 'quick' + (main ? ' main' : ''), id, onclick: run }, icon(ico), h('span', { class: 'quick-t' }, h('b', null, title), h('span', null, text)));
  const asks = claudeAsks(pid).length;
  return h('div', { class: 'quicks-box' }, h('div', { class: 'quicks' },
    S.assets ? act('quick-file', 'upload_file', 'Subir documento', 'PDF o foto: analíticas, informes, recetas', () => actions.openAdd('file'), true) : null,
    act('quick-symptom', 'sick', 'Contar un síntoma', 'Qué notas y desde cuándo', () => actions.openAdd('symptom')),
    canVoice() ? act('quick-voice', 'mic', 'Contarlo con un audio', 'Graba o sube uno de WhatsApp', () => actions.openAdd('voice')) : null,
    act('quick-chat', 'forum', 'Hablar con el asistente', asks ? (asks === 1 ? 'Claude dejó 1 pregunta' : `Claude dejó ${asks} preguntas`) : 'Te pregunta de una en una', () => actions.openAssistant(pid)),
    act('quick-pni', 'psychology', 'Cuestionario PNI', pniState(pid), () => actions.openPni(pid))));
}
function pniState(pid) {
  const last = pniOf(pid)[0];
  if (!last) return 'Sin hacer. Unos 10 minutos';
  const { all, open, missing: n } = pniWhere(pniOf(pid), ficha(pid)?.data?.sex, ageFrom(ficha(pid)?.data?.birth));
  const done = !last.pni.complete && pniOf(pid).find((e) => e.pni.complete);
  return open && !last.pni.complete ? `A medias: ${all.length - n} de ${all.length}${done ? `. El anterior, del ${fmtDate(done.date)}` : ''}` : `Hecho el ${fmtDate(last.date)}${open && n ? `. ${n === 1 ? 'Falta 1 respuesta' : `Faltan ${n} respuestas`}` : ''}`;
}

// ---------- Resumen ----------
// What was written or recorded on this device and never saved: said here, where everyone lands, with the way back.
function unsavedCard() {
  const list = S.canWrite && S.status === 'ready' ? actions.unsaved() : [];
  if (!list.length) return null;
  const many = S.profiles.length > 1;
  return h('section', { class: 'card notice-card', id: 'unsaved', 'aria-labelledby': 'unsaved-t' },
    h('h2', { class: 't-title', id: 'unsaved-t' }, icon('edit_note'), list.length === 1 ? 'Tienes algo sin guardar' : `Tienes ${list.length} cosas sin guardar`),
    h('p', { class: 't-small muted' }, list.every((x) => !x.pid) ? 'Está solo en este dispositivo: ábrelo para copiarlo o descargarlo.' : 'Está solo en este dispositivo: ábrelo y guárdalo para que quede en el cuaderno.'),
    h('ul', { class: 'todo-list' }, list.map((x, i) => h('li', null,
      h('span', null, h('b', null, x.label), many && x.pid ? ` · ${profile(x.pid)?.name}` : '', h('span', { class: 't-small muted' }, ` · ${x.detail}`)),
      h('button', { type: 'button', class: 'btn small tonal', 'data-fk': 'unsaved-' + i, onclick: x.open }, 'Abrir')))));
}
// Audios kept in the notebook that nobody has put into words, wherever they are: each can be done from here.
function unheardCard(pid) {
  const list = unheardClips(pid);
  if (!list.length) return null;
  const where = (u) => (u.coll === 'entries' ? entryTitle(u.doc) : u.coll === 'fichas' ? `Ficha: ${FICHA_FIELDS.find((f) => 'f:' + f.id === u.clip.slot)?.label || 'un apartado'}` : u.coll === 'addenda' ? 'Una aclaración' : 'Una pregunta');
  const day = (u) => fmtDate(u.clip.at || u.doc.createdAt || u.doc.savedAt || u.doc.at);
  return h('section', { class: 'card notice-card', id: 'unheard', 'aria-labelledby': 'unheard-t' },
    h('h2', { class: 't-title', id: 'unheard-t' }, icon('voice_over_off'), list.length === 1 ? '1 audio sin transcribir' : `${list.length} audios sin transcribir`),
    h('p', { class: 't-small muted' }, `Están guardados y se pueden escuchar, pero Claude no puede tener en cuenta lo que dicen hasta que tengan texto.${S.mode === 'owner' ? ' Se transcriben desde la página de la familia; aquí puedes escribir tú lo que dicen.' : ''}`),
    h('ul', { class: 'todo-list' }, list.slice(0, 6).map((u) => h('li', null,
      h('span', null, h('b', null, where(u)), h('span', { class: 't-small muted' }, ` · ${day(u)}`)),
      S.canWrite ? h('button', { type: 'button', class: 'btn small tonal', 'data-fk': 'unheard-' + u.clip.id, onclick: () => actions.transcribeClip(u.coll, u.doc.id, u.clip.id) }, S.mode === 'owner' ? 'Escribir lo que dice' : 'Transcribir') : null))),
    list.length > 6 ? h('p', { class: 't-small muted' }, `Y ${list.length - 6} más: aparecerán aquí cuando transcribas estos.`) : null);
}

export function viewResumen(pid, anim) {
  const p = profile(pid);
  const f = ficha(pid);
  const entries = entriesOf(pid);
  const last = analysesOf(pid)[0];
  const age = ageFrom(f?.data?.birth);
  const missing = fichaMissing(f?.data);
  const first = [...entries].reverse().find((e) => e.date);

  const left = [
    unsavedCard(), unheardCard(pid),
    h('section', { class: 'section' },
      h('h2', { class: 't-headline' }, 'Última valoración'),
      last ? assessment(last, { full: false }) : h('div', { class: 'empty' }, icon('stethoscope'),
        h('b', null, 'Todavía no hay ninguna valoración'),
        h('span', null, later()
          ? `Claude las escribe ${laterText()}, después de que pidas una, cuentes síntomas, subas un documento o completes el cuestionario PNI.`
          : S.sample
          ? 'Se hace cuando la pides, cuentas síntomas, subes un documento, hablas con el asistente o completas el cuestionario PNI.'
          : 'Las valoraciones las escribe Claude. En esta vista no está disponible; lo que anotes queda guardado igualmente.'))),
    h('section', { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', { class: 't-headline' }, 'Lo último anotado'),
        entries.length > 4 ? h('a', { class: 'btn small', href: '#historial' }, `Ver las ${entries.length} entradas`) : null),
      entries.length ? timeline(entries.slice(0, 4)) : h('div', { class: 'empty' }, icon('edit_note'),
        h('b', null, 'El historial está vacío'),
        h('span', null, 'Empieza por subir tu última analítica o por contarle al asistente tus antecedentes.'))),
  ];
  const right = [testsSection(pid), labsSection(pid), tilesSection(pid)].filter(Boolean);

  return h('section', { class: 'view' + (anim ? ' anim' : '') },
    h('header', { class: 'hero' },
      h('h1', { class: 't-display' }, p.name),
      h('div', { class: 'hero-meta' },
        age != null && h('span', null, `${age} años`),
        f ? h('span', null, `Ficha del ${fmtDate(f.savedAt)}`) : h('span', null, 'Ficha sin rellenar'),
        first && h('span', null, `${entries.length} entrada${entries.length === 1 ? '' : 's'} desde ${first.prec === 'month' || first.prec === 'year' ? fmtWhen(first.date, first.prec) : 'el ' + fmtDate(first.date)}`)),
      S.noPeople ? h('div', { id: 'who-unknown', class: 'row' }, h('span', { class: 't-small muted' }, 'Ahora no se puede leer quién ve este cuaderno. No ha cambiado nada.'), h('button', { type: 'button', class: 'btn small', onclick: () => actions.refreshNames() }, 'Reintentar')) : null,
      seenText(pid) ? h('div', null, h('button', { type: 'button', class: 'chip-btn seen', id: 'who-sees', 'aria-haspopup': 'dialog', onclick: () => actions.openShare(pid) },
        icon(seenBy(pid).list.length > 1 ? 'group' : 'lock'), h('span', null, seenText(pid)), h('b', null, seenBy(pid).mine ? 'Compartir' : 'Ver quién'))) : null,
      h('div', { class: 'hero-actions' },
        canAsk() && h('button', { type: 'button', class: 'btn tonal', id: 'ask-now', ...lock(), onclick: () => actions.requestAnalysis(pid, '') }, icon('auto_awesome'), 'Pedir valoración'),
        (entries.length || f) ? h('button', { type: 'button', class: 'btn', id: 'copy-report', onclick: () => actions.copyReport(pid) }, icon('content_copy'), 'Copiar informe para el médico') : null)),
    statusNotices(),
    batchNotice(),
    quick(pid),
    pendingNotice(pid),
    missing.length >= 3 ? h('div', { class: 'notice' }, icon('assignment_ind'), h('div', null,
      h('span', null, f ? `A la ficha le falta: ${missing.join(', ').toLowerCase()}.` : 'Rellena la ficha de antecedentes: con ella las valoraciones aciertan mucho más.'),
      h('a', { class: 'btn tonal small', href: '#ficha' }, f ? 'Completar la ficha' : 'Rellenar la ficha'))) : null,
    right.length ? h('div', { class: 'cols' }, h('div', { class: 'stack', style: 'gap:28px' }, left), h('div', { class: 'stack', style: 'gap:28px' }, right)) : left);
}

// ---------- Historial ----------
export function viewHistorial(pid, anim) {
  const all = entriesOf(pid);
  const count = (key) => (key === 'all' ? all.length : all.filter((e) => (KINDS[e.kind] || KINDS.note).filter === key).length);
  const picked = U.filter === 'all' ? all : all.filter((e) => (KINDS[e.kind] || KINDS.note).filter === U.filter);
  // What was told with its own date also takes its place in time.
  const told = U.filter === 'all' || U.filter === 'talk' ? tellings(picked) : [];
  const shown = told.length ? [...picked, ...told].sort(newest) : picked;
  return h('section', { class: 'view' + (anim ? ' anim' : '') },
    h('header', { class: 'hero' },
      h('h1', { class: 't-display' }, 'Historial'),
      h('p', { class: 'prose muted' }, `Todo lo anotado de ${profile(pid).name}, de lo más reciente a lo más antiguo. Las entradas no se borran.`),
      S.canWrite && S.assets ? h('div', { class: 'hero-actions' }, h('button', { type: 'button', class: 'btn filled', id: 'hist-file', onclick: () => actions.openAdd('file') }, icon('upload_file'), 'Subir documento o foto')) : null),
    statusNotices(),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrar por tipo' }, FILTERS.map(([key, label]) => h('button', {
      type: 'button', class: 'filter', 'aria-pressed': String(U.filter === key), 'data-fk': 'f-' + key, onclick: () => actions.setFilter(key),
    }, icon('check'), label, h('span', { class: 'n' }, String(count(key)))))),
    shown.length ? timeline(shown.slice(0, U.limit)) : h('div', { class: 'empty' }, icon('timeline'),
      h('b', null, all.length ? 'Nada de este tipo todavía' : 'El historial está vacío'),
      h('span', null, 'Lo que añadas aparecerá aquí con su fecha.'),
      S.canWrite && h('button', { type: 'button', class: 'btn tonal small', id: 'add-first', onclick: () => actions.openAdd() }, icon('add'), 'Añadir')),
    shown.length > U.limit ? h('div', { class: 'more-row' },
      h('span', { class: 't-small muted' }, `Se muestran las ${U.limit} más recientes de ${shown.length}.`),
      h('button', { type: 'button', class: 'btn tonal', id: 'show-more', onclick: () => actions.showMore() }, icon('expand_more'), `Ver ${Math.min(150, shown.length - U.limit)} más antiguas`)) : null);
}

// ---------- Valoraciones ----------
export function viewValoraciones(pid, anim) {
  const list = analysesOf(pid);
  const ask = S.sample || later()
    ? (S.canWrite ? h('form', { class: 'card stack', 'data-save-scope': '', onsubmit: (e) => { e.preventDefault(); actions.requestAnalysis(pid, drafts.get(pid, 'ask-q').trim()); } },
      h('div', { class: 'field' },
        h('label', { for: 'ask-q' }, '¿Quieres preguntar algo concreto?'),
        withVoice(h('textarea', { id: 'ask-q', maxlength: '1500', 'aria-describedby': 'ask-hint', placeholder: 'Por ejemplo: ¿puede tener relación el dolor de espalda con los gases? (opcional)', value: drafts.get(pid, 'ask-q'), oninput: (e) => drafts.set(pid, 'ask-q', e.target.value) }),
          { pid, key: 'ask-q', label: 'Pregunta para la valoración', loose: true, about: 'Pregunta para la valoración' }),
        h('span', { class: 'hint', id: 'ask-hint' }, later()
          ? `Claude la escribirá ${laterText()}, con la ficha y el historial de esta persona.`
          : 'Claude lee cada vez la ficha y el historial de esta persona. Si el historial es muy largo, las mediciones antiguas van resumidas.')),
      h('div', null, h('button', { type: 'submit', class: 'btn filled', id: 'ask-send', ...lock() }, icon('auto_awesome'), 'Pedir valoración'))) : null)
    : h('div', { class: 'notice' }, icon('info'), h('div', null, S.capsReady
      ? 'Las valoraciones las escribe Claude y en esta vista no está disponible. Abre el cuaderno desde claude.ai con tu sesión iniciada.'
      : 'Comprobando si Claude está disponible…'));
  return h('section', { class: 'view' + (anim ? ' anim' : '') },
    h('header', { class: 'hero' },
      h('h1', { class: 't-display' }, 'Valoraciones'),
      h('p', { class: 'prose muted' }, 'Se hacen solo cuando las pides o cuando añades algo que valorar: síntomas, documentos, respuestas o el cuestionario PNI. Todas quedan guardadas con su fecha.')),
    statusNotices(),
    pendingNotice(pid),
    ask,
    list.length ? h('div', { class: 'stack', style: 'gap:20px' },
      h('section', { class: 'section' }, h('h2', { class: 't-headline' }, 'La más reciente'), assessment(list[0], { full: true })),
      list.length > 1 ? h('section', { class: 'section' },
        h('h2', { class: 't-headline' }, 'Anteriores'),
        h('div', null, list.slice(1).map((a) => {
          const u = URGENCY[a.result?.urgencia] || URGENCY.rutina;
          return detailsBlock('a-' + a.id,
            h('span', { class: 'row', style: 'gap:8px 12px' }, h('span', { class: 'mono t-small' }, fmtDate(a.createdAt)), h('span', { class: `pill ${u.pill} plain` }, u.short)),
            assessment(a, { full: true }));
        }))) : null)
      : h('div', { class: 'empty' }, icon('stethoscope'), h('b', null, 'Todavía no hay ninguna valoración'),
        h('span', null, 'Cuantos más datos tenga el cuaderno (ficha, síntomas, analíticas), más útil será.')));
}

// ---------- Ficha ----------
function fichaField(field$, value, pid, conflict = null, current = null) {
  const id = 'ficha-' + field$.id;
  let control;
  if (field$.type === 'select') {
    control = h('select', { id, name: field$.id }, field$.options.map(([v, label]) => h('option', { value: v }, label)));
    control.value = value ?? '';
  } else if (field$.type === 'text') {
    // What is told with the voice goes into the field as text; its audio is kept with the version that saves it.
    control = withVoice(h('textarea', { id, name: field$.id, 'data-history': '', maxlength: '3000', value: value ?? '' }), { pid, key: id, label: field$.label, loose: true, about: `Ficha: ${field$.label}` });
  } else if (field$.type === 'number') {
    control = h('div', { class: 'with-unit' },
      h('input', { class: 'input', id, name: field$.id, type: 'number', inputmode: 'decimal', min: field$.min, max: field$.max, step: field$.step || '1', value: value ?? '' }),
      h('span', { class: 'unit' }, field$.unit));
  } else {
    control = h('input', { class: 'input', id, name: field$.id, type: 'date', min: '1900-01-01', max: todayISO(), value: value ?? '' });
  }
  const node = field(id, field$.label, control, { hint: field$.hint, style: field$.wide ? 'grid-column:1/-1' : null });
  if (conflict) node.append(fichaConflict(field$, conflict, pid, current));
  // Audios told for this field in any version of the ficha, newest first, each with the day it was saved. One that
  // nobody has put into words says so, with its button.
  const told = field$.type === 'text' ? fichaVersions(pid).map((v) => ({ v, list: v.audio.filter((c) => c.slot === 'f:' + field$.id) })).filter((x) => x.list.length) : [];
  const n = told.reduce((sum, x) => sum + x.list.length, 0);
  const mute = told.reduce((sum, x) => sum + voiceOf(x.v).pending.filter((c) => c.slot === 'f:' + field$.id).length, 0);
  if (n) node.append(h('details', { class: 'told-audio', open: mute ? true : null }, h('summary', null, (n === 1 ? '1 audio contado para este apartado' : `${n} audios contados para este apartado`) + (mute ? ` · ${mute} sin transcribir` : '')),
    told.map(({ v, list }) => storedClips(list, { label: `Audio del ${fmtDate(v.savedAt)}`, host: { coll: 'fichas', doc: v } }))));
  return node;
}

// Two texts for one field, saved or written at the same time: both are shown, and the person decides.
export function fichaConflict(field$, c, pid, current) {
  // Whose each text is. The one in the form («arriba») is this person's own, unless it came from a version that
  // someone saved at the same moment as the latest one: then it is that person's, and it is said by name.
  const fromId = U.fichaDrafts[pid]?.from?.[field$.id];
  const other = fromId ? fichaVersions(pid).find((v) => v.id === fromId) : null;
  const me = U.me?.id || '';
  const name = (v) => (v?.by && v.by === me ? '' : byText(v) || 'otra persona');   // '' means «you»
  const up = other ? name(other) : '', down = name(current);
  const theirs = fieldText(field$, field$.type === 'number' ? Number(c.theirs) : c.theirs);
  const pick = (choice, label, cls = '') => h('button', { type: 'button', class: 'btn small ' + cls, 'data-fk': `fc-${field$.id}-${choice}`, onclick: () => actions.settleFicha(pid, field$.id, choice) }, label);
  const when = current?.savedAt ? ` (${fmtDateTime(current.savedAt)})` : '';
  const title = other
    ? `Este apartado lo guardaron dos personas a la vez: ${up || 'tú'} y ${down || 'tú'}${when}.`
    : `Este apartado lo ha cambiado también ${down || 'otra persona'}${when}.`;
  const theirLabel = down ? `Texto de ${down}: ` : 'Tu texto guardado: ';
  const upLabel = !other ? (c.mine ? 'El tuyo es el que está arriba.' : 'Tú lo has dejado vacío.') : c.mine ? `El de arriba es ${up ? 'el de ' + up : 'el tuyo'}.` : `${up || 'Tú'} lo ${up ? 'dejó' : 'dejaste'} vacío.`;
  return h('div', { class: 'ficha-conflict notice warn', id: `ficha-${field$.id}-conflict`, role: 'group', 'aria-label': `Dos textos para «${field$.label}»` }, icon('group'),
    h('div', { class: 'stack tight', 'data-theirs': c.theirs },
      h('b', null, title),
      c.theirs ? h('span', null, other ? theirLabel : 'Su texto: ', h('span', { class: 'quote' }, theirs)) : h('span', null, `${other && !down ? 'Tú lo dejaste' : 'Lo ha dejado'} vacío.`),
      h('span', { class: 't-small' }, `${upLabel} No se guarda nada hasta que elijas.`),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
        pick('mine', c.mine ? (other && up ? `Dejar el de ${up}` : 'Dejar el de arriba') : 'Dejarlo vacío', 'tonal'),
        pick('theirs', c.theirs ? (other ? (down ? `Poner el de ${down}` : 'Poner el tuyo') : 'Poner el suyo') : 'Dejarlo vacío'),
        field$.type === 'text' && c.mine && c.theirs ? pick('both', 'Juntar los dos') : null)));
}

export function readFichaForm(form) {
  const data = {};
  for (const section of FICHA) for (const field of section.fields) {
    const raw = form.elements[field.id]?.value ?? '';
    if (field.type === 'number') { const n = num(raw); if (n != null) data[field.id] = n; }
    else if (String(raw).trim()) data[field.id] = String(raw).trim();
  }
  return data;
}

export function viewFicha(pid, anim) {
  const p = profile(pid);
  const versions = fichaVersions(pid);
  const current = versions[0];
  // Versions saved at the same moment as the current one are folded in first; then the form is brought up to date:
  // what the person changed stays, everything else shows the latest, and what both changed is asked about.
  if (S.canWrite) actions.foldFicha(pid);
  const st = S.canWrite ? actions.fichaSync(pid) : { data: current?.data || {}, conflicts: [], dirty: false };
  // An audio that waits for one of the fields is something to save too: the button says so.
  const told$ = FICHA_FIELDS.some((f) => f.type === 'text' && clipsOf(pid, 'ficha-' + f.id).length);
  const data = st.data, dirty = st.dirty || told$;
  if (S.canWrite && !st.dirty) actions.owedSoon(pid);
  const conflicts = new Map(st.conflicts.map((c) => [c.field, c]));
  const readOnly = !S.canWrite && h('div', { class: 'stack', style: 'gap:16px' }, FICHA.map((section) => h('section', { class: 'form-sec' },
    h('h2', { class: 't-title sec-title' }, icon(section.icon), section.sec),
    h('dl', { class: 'dl' }, section.fields.map((f) => [h('dt', null, f.label), h('dd', { class: 'quote' }, fieldText(f, data[f.id]) || '—')])))));
  const form = readOnly || h('form', {
    id: 'ficha-form', class: 'stack', style: 'gap:16px', novalidate: true, 'data-save-scope': '',
    oninput: (e) => actions.fichaChanged(pid, e.currentTarget),
    onsubmit: (e) => { e.preventDefault(); actions.saveFicha(pid, e.currentTarget); },
  },
    FICHA.map((section) => h('fieldset', { class: 'form-sec', style: 'border:0;margin:0;min-width:0', disabled: !S.canWrite },
      h('legend', { class: 't-title', style: 'float:left;width:100%;padding:0;display:flex;align-items:center;gap:8px' }, icon(section.icon), section.sec),
      h('div', { class: section.fields.some((f) => f.type !== 'text') ? 'grid2' : 'stack', style: 'clear:both' },
        section.fields.map((field) => fichaField(field, data[field.id], pid, conflicts.get(field.id), current))))),
    S.canWrite ? h('div', { class: 'savebar' + (dirty ? ' dirty' : '') },
      h('span', { class: 't-small', id: 'ficha-state', role: 'status' }, dirty ? 'Hay cambios sin guardar.' : current ? `Guardada el ${fmtDateTime(current.savedAt)}${byText(current) ? ' por ' + byText(current) : ''}` : 'Aún no se ha guardado.'),
      h('button', { type: 'submit', class: 'btn filled', id: 'ficha-save', 'aria-disabled': dirty ? null : 'true' }, icon('check'), 'Guardar ficha')) : null);

  return h('section', { class: 'view' + (anim ? ' anim' : '') },
    h('header', { class: 'hero' },
      h('h1', { class: 't-display' }, `Ficha de ${p.name}`),
      h('p', { class: 'prose muted' }, S.canWrite
        ? 'Los antecedentes que Claude tiene en cuenta en cada valoración. Cada vez que guardas se crea una versión nueva con su fecha; las anteriores se conservan.'
        : 'Los antecedentes que Claude tiene en cuenta en cada valoración. Solo puedes leerla: la cambia quien tiene permiso de edición, y cada cambio queda como versión fechada.')),
    statusNotices(),
    form,
    versions.length > 1 ? h('section', { class: 'section' },
      h('h2', { class: 't-headline' }, 'Versiones guardadas'),
      h('ul', { class: 'card versions' }, versions.map((v, i) => h('li', null,
        h('span', null, h('span', { class: 'mono' }, fmtDateTime(v.savedAt)), byText(v) ? h('span', { class: 't-small muted' }, ' · ', byNode(v)) : null, i === 0 ? h('span', { class: 'pill ok plain', style: 'margin-left:10px' }, 'Actual') : null),
        h('button', { type: 'button', class: 'btn small nowrap', 'data-fk': 'v-' + v.id, 'aria-label': `Ver la ficha del ${fmtDateTime(v.savedAt)}`, onclick: () => actions.openVersion(v.id) }, 'Ver'))))) : null);
}
