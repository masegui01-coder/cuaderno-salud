// The report for the doctor. It is built by one function that is handed everything the person has in the notebook
// and must account for every piece of it: each entry, answer, aclaración, audio and field of the ficha is either
// printed or counted in a line that says «no incluido». `account` is that bookkeeping; the tests check it on
// random notebooks, so a new kind of thing cannot be left out without anyone noticing.

import { fmtDate, ageFrom } from './dom.js';
import { FICHA_FIELDS, DOC_TYPES, fieldText, measureText, outOfRange, entryTitle, sinceText } from './model.js';
import { fmtWhen } from './when.js';
import { pniTop, pniAreas } from './pni.js';

export const REPORT_MAX = { recent: 60, past: 60, undated: 40, docs: 12, measures: 15, asked: 12 };   // lines of each list; the rest is counted

/**
 * nb: { name, today, ficha, entries, addendaOf(entryId), unheard: [{ coll, doc, clip }], tests, analysis }
 *   entries   every entry of the person, newest first, as the page sees them (with what was transcribed later)
 *   unheard   every audio nobody has put into words, wherever it is kept
 * Returns { text, account: { printed: Set, omitted: Map(key → why) } }. Keys: «e:id» an entry, «qa:id:n» one
 * answer, «a:id» an aclaración, «c:id» an audio, «f:field» a field of the ficha.
 */
export function buildReport(nb) {
  const printed = new Set(), omitted = new Map();
  const lines = [`INFORME DE SALUD · ${nb.name}`, `Generado el ${fmtDate(nb.today)} desde su cuaderno de salud familiar.`, ''];
  const cutoff = new Date(Date.parse(nb.today + 'T12:00:00Z') - 183 * 864e5).toISOString().slice(0, 10);
  const mute = new Set(nb.unheard.map((u) => u.clip.id));
  const notesOf = (e) => nb.addendaOf(e.id);
  // An entry that is printed brings its aclaraciones and its audios with it; one that is only counted, counts them too.
  const show = (e) => { printed.add('e:' + e.id); const out = notesOf(e).map((x) => { printed.add('a:' + x.id); return `    Aclaración del ${fmtDate(x.at)}${x.voice || x.audio?.some((c) => c.auto) ? ' (dictada)' : ''}: ${x.text}`; }); for (const c of e.audio || []) if (!mute.has(c.id)) printed.add('c:' + c.id); return out; };
  const skip = (e, why) => { omitted.set('e:' + e.id, why); for (const x of notesOf(e)) omitted.set('a:' + x.id, why); (e.qa || []).forEach((_, i) => omitted.set(`qa:${e.id}:${i}`, why)); for (const c of e.audio || []) if (!mute.has(c.id)) omitted.set('c:' + c.id, why); };
  // The rest of a list that did not fit: counted, with what it carries, in words nobody can miss.
  const rest = (list, why) => {
    if (!list.length) return [];
    for (const e of new Set(list.map((x) => x.e))) if (!printed.has('e:' + e.id)) skip(e, why);
    for (const x of list) if (x.qi != null && !printed.has(`qa:${x.e.id}:${x.qi}`)) omitted.set(`qa:${x.e.id}:${x.qi}`, why);
    return [`  (y ${list.length} más, no incluido${list.length === 1 ? '' : 's'} en este informe: ${list.length === 1 ? 'está' : 'están'} en el cuaderno)`];
  };
  const waits = (e) => (e.voice?.pending || []).length;
  const unheardTail = (e) => (waits(e) ? ` [y ${waits(e) === 1 ? '1 audio' : waits(e) + ' audios'} sin transcribir]` : '');
  const voiced = (e) => (!e.text && waits(e) ? '[solo audio, sin transcribir]' : e.text + (e.audio?.some((c) => c.auto && c.slot === 'text') ? ' [dictado]' : '') + unheardTail(e));
  const spoken = (e, x) => (x.id && e.audio?.some((c) => c.slot === 'qa:' + x.id && c.auto) ? ' [dictado]' : '');

  // ----- Ficha: every field that holds something
  if (nb.ficha) {
    lines.push(`ANTECEDENTES (ficha del ${fmtDate(nb.ficha.savedAt)})`);
    const age = ageFrom(nb.ficha.data?.birth);
    if (age != null) lines.push(`- Edad: ${age} años`);
    for (const field of FICHA_FIELDS) { const t = fieldText(field, nb.ficha.data?.[field.id]); if (t) { lines.push(`- ${field.label}: ${t}`); printed.add('f:' + field.id); } }
    lines.push('');
  }

  // ----- What was told: every note, symptom and answer is one fact, and goes to exactly one of three lists
  const facts = [];
  for (const e of nb.entries) {
    if (e.kind === 'symptom' || e.kind === 'note') facts.push({ e, date: e.date || '', prec: e.prec, noted: e.createdAt, text: voiced(e) + (e.kind === 'symptom' ? (e.ended ? ' (ya pasó)' : sinceText(e) ? ` (empezó: ${sinceText(e)})` : '') : '') });
    if (e.kind === 'answers' || e.kind === 'interview') {
      e.qa.forEach((x, qi) => facts.push({ e, qi, date: x.date || '', prec: x.date ? x.prec : e.prec, noted: e.date || (e.createdAt || '').slice(0, 10), own: !!x.date, text: `${x.q} ${x.a}${spoken(e, x)}` }));
      // (an entry of answers with no answer left in it, only audios: it is still there)
      if (!e.qa.length) facts.push({ e, date: e.date || '', prec: e.prec, noted: e.createdAt, text: waits(e) ? '[solo audio, sin transcribir]' : '[sin respuestas]' });
    }
  }
  // An answer without a date of its own belongs to the day it was given, while that day is recent.
  const recent = facts.filter((x) => (x.date || (x.qi != null ? x.noted : '')) >= cutoff && (x.date || x.qi != null));
  const past = facts.filter((x) => x.date && x.date < cutoff && !recent.includes(x));
  const undated = facts.filter((x) => !recent.includes(x) && !past.includes(x));
  const newest = (a, b) => (b.date || b.noted || '').localeCompare(a.date || a.noted || '');
  const put = (x, line) => { const notes = printed.has('e:' + x.e.id) ? [] : show(x.e); if (x.qi != null) printed.add(`qa:${x.e.id}:${x.qi}`); lines.push(line, ...notes); };
  const section = (title, list, max, why, line) => {
    if (!list.length) return;
    lines.push(title);
    for (const x of list.slice(0, max)) put(x, line(x));
    lines.push(...rest(list.slice(max), why), '');
  };
  section('SÍNTOMAS, NOTAS Y RESPUESTAS (últimos 6 meses)', recent.sort(newest), REPORT_MAX.recent, 'reciente',
    (x) => `- ${fmtWhen(x.date || x.noted, x.date ? x.prec : 'day')}: ${x.text}`);
  section('HECHOS ANTERIORES', past.sort(newest), REPORT_MAX.past, 'anterior', (x) => `- ${fmtWhen(x.date, x.prec)}: ${x.text}`);
  section('SIN FECHA (anotado sin decir cuándo pasó)', undated.sort(newest), REPORT_MAX.undated, 'sin fecha',
    (x) => `- ${x.text} (${x.qi != null ? 'respondido' : 'anotado'} el ${fmtDate(x.noted)})`);

  // ----- Questionnaires
  const pnis = nb.entries.filter((e) => e.kind === 'pni').sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const pni = pnis.find((e) => e.pni.complete);
  if (pni) {
    const top = new Set(pniTop(pni.pni.answers).map((a) => a.id));
    lines.push(`CUESTIONARIO DE HÁBITOS Y SÍNTOMAS (PNI, ${fmtDate(pni.date)}): lo que destaca`);
    for (const a of pniAreas(pni.pni.answers).filter((x) => top.has(x.id))) lines.push(`- ${a.title}: ${a.said.filter((x) => x.out).map((x) => `${x.q} (${x.a.toLowerCase()})`).join('; ')}`);
    if (!top.size) lines.push('- Ninguna respuesta destaca.');
    lines.push(...show(pni));
  }
  const otherPni = pnis.filter((e) => e !== pni);
  if (otherPni.length) { for (const e of otherPni) skip(e, 'pni'); lines.push(`${pni ? '  ' : ''}(${otherPni.length === 1 ? 'hay 1 cuestionario PNI más, anterior o a medias, no incluido' : `hay ${otherPni.length} cuestionarios PNI más, anteriores o a medias, no incluidos`} en este informe)`); }
  if (pnis.length) lines.push('');

  // ----- Documents
  const files = nb.entries.filter((e) => e.kind === 'file');
  const docs = files.filter((e) => e.reading?.status === 'done');
  if (docs.length) {
    lines.push('DOCUMENTOS Y ANALÍTICAS');
    for (const e of docs.slice(0, REPORT_MAX.docs)) {
      lines.push(`- ${fmtDate(e.date)} · ${entryTitle(e)} (${DOC_TYPES[e.docType] || 'archivo'})`);
      for (const v of outOfRange(e)) lines.push(`    * ${v.nombre}: ${v.valor} ${v.unidad} (ref. ${v.referencia || 's/d'}) — ${v.estado}`);
      if (e.note) lines.push(`    Nota: ${e.note}${e.audio?.some((c) => c.slot === 'note' && c.auto) ? ' [dictada]' : ''}${unheardTail(e)}`);
      lines.push(...show(e));
    }
    lines.push(...rest(docs.slice(REPORT_MAX.docs).map((e) => ({ e })), 'documento'), '');
  }
  const unread = files.filter((e) => e.reading?.status !== 'done');
  if (unread.length) {
    // What the document says is not here (nobody has read it yet), and that is counted; what the PERSON wrote about
    // it (its note, its aclaraciones) is theirs, and is printed.
    lines.push(`DOCUMENTOS SIN LEER: ${unread.length} (contenido no incluido en este informe: ${unread.length === 1 ? 'está' : 'están'} en el cuaderno, pero aún no se ${unread.length === 1 ? 'ha' : 'han'} leído)`);
    for (const e of unread.slice(0, REPORT_MAX.docs)) {
      omitted.set('e:' + e.id, 'sin leer');
      for (const c of e.audio || []) if (!mute.has(c.id)) printed.add('c:' + c.id);
      lines.push(`- ${fmtDate(e.date)} · ${entryTitle(e)} (${DOC_TYPES[e.docType] || 'archivo'})${e.note ? `. Nota: ${e.note}${e.audio?.some((c) => c.slot === 'note' && c.auto) ? ' [dictada]' : ''}` : ''}${unheardTail(e)}`);
      for (const x of notesOf(e)) { printed.add('a:' + x.id); lines.push(`    Aclaración del ${fmtDate(x.at)}${x.voice || x.audio?.some((c) => c.auto) ? ' (dictada)' : ''}: ${x.text}`); }
    }
    lines.push(...rest(unread.slice(REPORT_MAX.docs).map((e) => ({ e })), 'sin leer'), '');
  }

  // ----- Measurements
  const measures = nb.entries.filter((e) => e.kind === 'measure');
  if (measures.length) {
    lines.push('MEDICIONES RECIENTES');
    for (const e of measures.slice(0, REPORT_MAX.measures)) lines.push(`- ${fmtDate(e.date)}${e.time ? ` ${e.time}` : ''}: ${measureText(e.metrics || {})}${e.text ? ` (${e.text})` : ''}`, ...show(e));
    lines.push(...rest(measures.slice(REPORT_MAX.measures).map((e) => ({ e })), 'medición'), '');
  }
  // Anything of a kind this report does not know yet is counted, never passed over.
  const strange = nb.entries.filter((e) => !printed.has('e:' + e.id) && !omitted.has('e:' + e.id));
  if (strange.length) { for (const e of strange) skip(e, 'otro'); lines.push(`OTRAS ANOTACIONES: ${strange.length} (no incluida${strange.length === 1 ? '' : 's'} en este informe: ${strange.length === 1 ? 'está' : 'están'} en el cuaderno)`, ''); }

  // ----- Audios nobody has put into words: what they say is in no line above
  if (nb.unheard.length) {
    const where = { entries: 'una anotación', fichas: 'la ficha', addenda: 'una aclaración', requests: 'una pregunta', analyses: 'una pregunta' };
    lines.push(`AUDIOS SIN TRANSCRIBIR: ${nb.unheard.length} (no incluido${nb.unheard.length === 1 ? '' : 's'} en este informe: nadie ${nb.unheard.length === 1 ? 'lo' : 'los'} ha pasado a texto todavía; se ${nb.unheard.length === 1 ? 'puede' : 'pueden'} escuchar en el cuaderno)`);
    for (const u of nb.unheard.slice(0, 20)) lines.push(`- Audio del ${fmtDate(u.clip.at || u.doc.createdAt || u.doc.savedAt || u.doc.at)}, en ${where[u.coll] || 'el cuaderno'}`);
    if (nb.unheard.length > 20) lines.push(`  (y ${nb.unheard.length - 20} más)`);
    for (const u of nb.unheard) omitted.set('c:' + u.clip.id, 'sin transcribir');
    lines.push('');
  }

  // ----- What the person asked Claude, in their words: a question often tells a symptom («orino sangre desde el lunes»)
  const asked = (nb.asked || []).filter((q) => (q.text || '').trim());
  if (asked.length) {
    lines.push('PREGUNTAS HECHAS A CLAUDE (con sus palabras)');
    for (const q of asked.slice(0, REPORT_MAX.asked)) { printed.add('r:' + q.id); lines.push(`- ${fmtDate(q.at)}: ${q.text.trim()}${q.open ? ' [aún sin contestar]' : ''}`); }
    const more = asked.slice(REPORT_MAX.asked);
    for (const q of more) omitted.set('r:' + q.id, 'pregunta');
    if (more.length) lines.push(`  (y ${more.length} más antigua${more.length === 1 ? '' : 's'}, no incluida${more.length === 1 ? '' : 's'} en este informe: ${more.length === 1 ? 'está' : 'están'} en el cuaderno)`);
    lines.push('');
  }

  const pending = nb.tests.filter((t) => t.status === 'pendiente');
  if (pending.length) {
    lines.push('PRUEBAS SUGERIDAS PENDIENTES');
    for (const t of pending) lines.push(`- ${t.name}${t.why ? `: ${t.why}` : ''}`);
    lines.push('');
  }
  const a = nb.analysis;
  if (a) {
    lines.push(`ÚLTIMA VALORACIÓN ORIENTATIVA (hecha por IA el ${fmtDate(a.createdAt)}, no es un diagnóstico)`);
    lines.push(a.result?.resumen || '');
    for (const c of a.result?.posibilidades || []) lines.push(`- ${c.nombre} (probabilidad ${c.probabilidad})`);
  }
  for (const k of printed) omitted.delete(k);   // counted in one list and printed in another: it is in the report
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), account: { printed, omitted } };
}
