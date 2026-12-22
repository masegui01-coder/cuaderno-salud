// What the assistant asks, and in what order, when Claude is not there to ask live. Plain rules over what the
// notebook already knows: nothing here interprets an answer, it only decides the next question.
//
// A question: { id, q, type: 'text' | 'choice' | 'when' | 'date', options?, hint?, dated?, ficha?, never? }
//   dated: the answer tells something that happened, so its moment is asked for when the text does not say it.
//   ficha: the answer also fills that field of the ficha.   never: a 'when' question that can be answered «Nunca».

import { S, ficha, entriesOf, analysesOf, norm } from './store.js';
import { FICHA_FIELDS } from './model.js';
import { ageFrom, fmtDate, todayISO } from './dom.js';

const MAX_MAIN = 11;      // questions planned for one conversation, besides the ones an answer brings up
export const MAX_QA = 20; // what one entry holds

const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const short = (t, n = 70) => { const s = t.replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n).replace(/\s\S*$/, '') + '…' : s; };

const GONE = 'Ya se me pasó';
export const MOOD = { id: 'hoy', q: '¿Cómo te encuentras hoy?', type: 'choice', options: ['Bien', 'Regular', 'Mal'] };
const WHAT = { id: 'que-notas', q: 'Cuéntame qué notas.', type: 'text', dated: true, symptom: true, hint: 'Dónde, cómo es y desde cuándo.' };
export const LAST = { id: 'algo-mas', q: '¿Quieres contar algo más?', type: 'text', dated: true, symptom: true, hint: 'También vale algo de hace tiempo: una operación, un susto, algo que te dijo un médico.' };

const FICHA_ASK = {
  birth: ['¿Cuál es tu fecha de nacimiento?', 'Con la edad sé qué revisiones te tocan.'],
  sex: ['¿Cuál es tu sexo?', 'Cambia los valores normales y las revisiones.'],
  conditions: ['¿Te han diagnosticado alguna enfermedad?', 'Aunque esté controlada o fuera hace años. Si ninguna, escribe «no».'],
  meds: ['¿Qué medicinas o suplementos tomas ahora?', 'Nombre y dosis si los sabes. Si ninguno, escribe «no».'],
  allergies: ['¿Tienes alergia o intolerancia a algo?', 'Medicamentos, alimentos, otras. Si no, escribe «no».'],
  family: ['¿Qué enfermedades hay en tu familia directa?', 'Padres, hermanos y abuelos: corazón, diabetes, cáncer (cuál y a qué edad), ictus, tiroides.'],
  surgeries: ['¿Te han operado o has estado ingresado?', 'Qué fue y en qué año, más o menos. Si no, escribe «no».'],
  smoke: ['¿Fumas?', ''], exercise: ['¿Cuánto ejercicio haces?', ''],
};
// From what age a question of the ficha makes sense.
const ADULT_ASK = { smoke: 14 };
const fichaQuestion = (id) => {
  const f = FICHA_FIELDS.find((x) => x.id === id);
  const [q, hint] = FICHA_ASK[id];
  return { id: 'ficha-' + id, q, hint, ficha: id, type: f.type === 'select' ? 'choice' : f.type === 'date' ? 'date' : 'text', options: f.type === 'select' ? f.options.filter(([v]) => v).map(([, t]) => t) : undefined };
};

// Usual checks in Spain, by age and sex. They only ask when the last one was: what to do about it is for the valoración and the doctor.
const CHECKS = [
  { id: 'rev-sangre', q: '¿Cuándo te hicieron la última analítica de sangre?', from: 18 },
  { id: 'rev-tension', q: '¿Cuándo te tomaron la tensión por última vez?', from: 18 },
  { id: 'rev-colon', q: '¿Cuándo te hiciste la última prueba de sangre en heces o colonoscopia?', from: 50, to: 74 },
  { id: 'rev-mama', q: '¿Cuándo fue tu última mamografía?', from: 45, to: 74, sex: 'mujer' },
  { id: 'rev-cervix', q: '¿Cuándo fue tu última citología o prueba del virus del papiloma?', from: 25, to: 65, sex: 'mujer' },
  { id: 'rev-tetanos', q: '¿Cuándo te pusieron la última vacuna del tétanos?', from: 40 },
  { id: 'rev-boca', q: '¿Cuándo fuiste al dentista por última vez?', from: 3 },
  { id: 'rev-vista', q: '¿Cuándo te revisaron la vista por última vez?', from: 40 },
];

/** Every question already answered to the assistant or in a valoración's form, with the last day it was. */
export function answered(pid) {
  const ids = new Map(), texts = new Set();
  for (const e of entriesOf(pid)) {
    if (e.kind !== 'answers' && e.kind !== 'interview') continue;
    const at = (e.createdAt || e.date || '').slice(0, 10);
    for (const x of e.qa || []) { if (x.id && (ids.get(x.id) || '') < at) ids.set(x.id, at); texts.add(norm(x.q)); }
  }
  return { ids, texts };
}

/** Symptoms the person has already said are over («Ya se me pasó»): the assistant does not ask about them again. */
function over(pid) {
  const last = new Map();
  for (const e of [...entriesOf(pid)].sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))) {
    if (e.kind !== 'answers' && e.kind !== 'interview') continue;
    for (const x of e.qa || []) if (x.id?.startsWith('sigue-')) last.set(x.id.slice(6), x.a);
  }
  return new Set([...last].filter(([, a]) => a === GONE).map(([id]) => id));
}

/** What Claude asked in its last valoración and nobody has answered yet. */
export function claudeAsks(pid) {
  const last = analysesOf(pid)[0];
  if (!last || S.entries.some((e) => e.kind === 'answers' && e.analysisId === last.id)) return [];
  const { texts } = answered(pid);
  return (last.result?.preguntas || []).filter((q) => !texts.has(norm(q)));
}

/** The questions of a conversation, most useful first. */
export function plan(pid) {
  const data = ficha(pid)?.data || {};
  const age = ageFrom(data.birth);
  const entries = entriesOf(pid);
  const { ids } = answered(pid);
  const recent = (id, days) => (ids.get(id) || '') >= daysAgo(days);

  const claude = claudeAsks(pid).map((q) => ({ id: 'claude', q, type: 'text', from: 'claude' }));
  const done = over(pid);
  const follow = entries.filter((e) => e.kind === 'symptom' && e.text && e.date >= daysAgo(45) && e.date < todayISO() && !e.ended && !done.has(e.id) && !recent('sigue-' + e.id, 7)).slice(0, 2)
    .map((e) => ({ id: 'sigue-' + e.id, q: `El ${fmtDate(e.date)} anotaste «${short(e.text)}». ¿Cómo va?`, type: 'choice', options: [GONE, 'Mejor', 'Igual', 'Peor'] }));
  // A child is not asked what only makes sense for an adult.
  const gaps = ['birth', 'sex', 'conditions', 'meds', 'allergies', 'family', 'surgeries', 'smoke', 'exercise']
    .filter((id) => !String(data[id] ?? '').trim() && !(age != null && age < (ADULT_ASK[id] || 0))).map(fichaQuestion);
  const hasBlood = entries.some((e) => e.kind === 'file' && e.docType === 'analitica_sangre' && e.date >= daysAgo(365));
  const hasPressure = entries.some((e) => e.kind === 'measure' && e.metrics?.sys != null && e.date >= daysAgo(365));
  const checks = age == null ? [] : CHECKS.filter((c) => age >= c.from && age <= (c.to || 130) && (!c.sex || c.sex === data.sex)
    && !recent(c.id, 300) && !(c.id === 'rev-sangre' && hasBlood) && !(c.id === 'rev-tension' && hasPressure))
    .map((c) => ({ id: c.id, q: c.q, type: 'when', never: true }));
  // The gaps of the ficha matter most when it is almost empty; otherwise they share the room with the checks.
  return [MOOD, ...claude.slice(0, 5), ...follow, ...gaps.slice(0, claude.length ? 4 : 6), ...checks.slice(0, 3)].slice(0, MAX_MAIN).concat(LAST);
}

// What an answer brings up. Each rule is used once per conversation.
const yes = (id, q, then) => ({ id, q, type: 'choice', options: ['No', 'Sí'], then });
const TOPICS = [
  { id: 'tripa', re: /hincha|gases|barriga|tripa|estomag|abdom|digesti|diarrea|estren|nausea|vomit|ardor|reflujo/, ask: [
    { id: 'tripa-comida', q: '¿Tiene que ver con alguna comida o con la hora del día?', type: 'text' },
    yes('tripa-alarma', '¿Has visto sangre en las heces, has tenido fiebre o has adelgazado sin querer?', { id: 'tripa-alarma-que', q: '¿Cuál de esas cosas, y desde cuándo?', type: 'text', dated: true })] },
  { id: 'orina', re: /rinon|lumbar|orina|orinar|escozor|\bpis\b/, ask: [
    yes('orina-1', '¿Te escuece al orinar, vas más a menudo o la orina sale oscura o con sangre?', { id: 'orina-que', q: '¿Qué has notado exactamente?', type: 'text' }),
    { id: 'orina-lado', q: 'El dolor, ¿es en un lado o en los dos? ¿Cambia al moverte?', type: 'text' }] },
  { id: 'cabeza', re: /cabeza|migran|jaqueca/, ask: [
    { id: 'cabeza-dias', q: '¿Cuántos días al mes te duele la cabeza?', type: 'choice', options: ['1 o 2', 'Entre 3 y 8', 'Más de 8', 'Casi todos'] },
    { id: 'cabeza-como', q: '¿Te molesta la luz o el ruido, o te da náuseas? ¿En qué lado duele?', type: 'text' }] },
  { id: 'fiebre', re: /fiebre|escalofri|tirit/, ask: [{ id: 'fiebre-cuanta', q: '¿Qué temperatura has tenido y cuántos días?', type: 'text' }] },
  { id: 'aire', re: /\btos\b|toser|\bmocos?\b|garganta|catarro|gripe|pitos|respirar/, ask: [{ id: 'aire-1', q: '¿Tienes flemas, fiebre o te falta el aire al andar?', type: 'text' }] },
  { id: 'corazon', re: /palpita|taquicard|corazon/, ask: [{ id: 'corazon-1', q: 'Las palpitaciones, ¿cuánto duran y qué estabas haciendo?', type: 'text' }] },
  { id: 'cansancio', re: /cansa|agota|sin energia|fatiga|sin fuerzas/, ask: [
    { id: 'cansancio-dormir', q: '¿Cuántas horas duermes? ¿Te levantas con energía?', type: 'text' },
    { id: 'cansancio-dia', q: '¿A qué hora del día lo notas más?', type: 'text' }] },
  { id: 'animo', re: /ansiedad|ansios|nervios|triste|llorar|desanim|estres|agobi|depre|insomnio|no duermo|dormir mal/, ask: [
    { id: 'animo-1', q: '¿Ha pasado algo en tu vida últimamente que tenga que ver?', type: 'text', dated: true },
    { id: 'animo-2', q: '¿Te está afectando en el trabajo, en casa o al dormir?', type: 'text' }] },
  { id: 'huesos', re: /rodilla|cadera|hombro|muneca|articula|espalda|cuello|cervical|contractura|musculo/, ask: [
    { id: 'huesos-1', q: '¿Hubo un golpe o un esfuerzo antes? ¿Está hinchado o caliente?', type: 'text' },
    { id: 'huesos-2', q: 'Por la mañana, ¿cuánto tarda en pasar la rigidez?', type: 'choice', options: ['No tengo', 'Menos de media hora', 'Media hora o más'] }] },
  { id: 'piel', re: /\bpiel\b|mancha|lunar|grano|roncha|picor|eccema|erupcion|sarpullido/, ask: [{ id: 'piel-1', q: '¿Ha cambiado de tamaño, forma o color? Si puedes, sube luego una foto.', type: 'text' }] },
  { id: 'mareo', re: /mareo|maread|vertigo/, ask: [{ id: 'mareo-1', q: 'Al marearte, ¿todo da vueltas o sientes que te vas a caer? ¿Te pasa al levantarte?', type: 'text' }] },
];
const HOW_MUCH = { id: 'cuanto', q: '¿Cuánto te molesta?', type: 'choice', options: ['Un poco', 'Bastante', 'Mucho, no me deja hacer vida normal'] };
const BETTER = { id: 'mejora', q: '¿Hay algo que lo mejore o lo empeore?', type: 'text' };
const plainText = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The questions that follow an answer. `used` is the set of ids already asked in this conversation. */
export function next(question, answer, used) {
  const out = [];
  if (question.id === MOOD.id && answer !== MOOD.options[0]) out.push(WHAT);
  if (question.then && answer === 'Sí') out.push(question.then);
  if (question.symptom || question.from === 'claude') {
    const t = plainText(answer);
    const topics = question.symptom ? TOPICS.filter((x) => x.re.test(t)).slice(0, 2) : [];
    out.push(...topics.flatMap((x) => x.ask));
    if (question.id === WHAT.id || topics.length) out.push(HOW_MUCH, ...(topics.length > 1 ? [] : [BETTER]));
  }
  if (question.id.startsWith('sigue-') && answer === 'Peor') out.push({ ...WHAT, id: 'peor-que', q: '¿Qué ha cambiado?' });
  const list = out.filter((x) => !used.has(x.id));
  if (question.id === LAST.id && used.size < 16) list.push({ ...LAST, q: '¿Algo más?', again: true });
  return list;
}
