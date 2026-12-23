// The PNI questionnaire (psiconeuroinmunología): how digestion, sleep, stress, defences, hormones, food, movement and
// life events look together. It is a way of asking, not a validated test: it gives no score, only which answers stand out.

const FREQ = [['0', 'Nunca'], ['1', 'Rara vez'], ['2', 'A veces'], ['3', 'A menudo'], ['4', 'Siempre']];

// high: the answers that stand out (worth a look). Without it, an answer never stands out by itself.
const often = (id, q) => ({ id, q, type: 'freq', options: FREQ, high: ['3', '4'] });
const seldom = (id, q) => ({ id, q, type: 'freq', options: FREQ, high: ['0', '1'] });
const pick = (id, q, options, high = [], more = {}) => ({ id, q, type: 'choice', options: options.map((t, i) => [String(i), t]), high: high.map(String), ...more });
const text = (id, q, more = {}) => ({ id, q, type: 'text', ...more });

export const PNI = [
  { id: 'dig', title: 'Digestión', icon: 'gastroenterology', items: [
    often('dig_gas', 'Hinchazón o gases después de comer'),
    often('dig_ardor', 'Ardor, reflujo o digestiones pesadas'),
    often('dig_dolor', 'Dolor o retortijones de tripa'),
    pick('dig_bano', '¿Cómo vas al baño?', ['Bien, casi a diario', 'Estreñimiento', 'Heces blandas o diarrea', 'Unos días una cosa y otros otra'], [1, 2, 3]),
    pick('dig_antib', 'Antibióticos en los dos últimos años', ['Ninguno', '1 o 2 veces', '3 veces o más', 'No lo sé'], [2]),
    text('dig_mal', '¿Hay alimentos que te sienten mal?', { hint: 'Cuáles y qué te pasa.', none: 'Ninguno me sienta mal' }),
  ] },
  { id: 'ene', title: 'Energía', icon: 'bolt', items: [
    often('ene_cansa', 'Cansancio que no se va descansando'),
    often('ene_despierta', 'Te levantas sin haber descansado'),
    often('ene_bajon', 'Bajón o sueño después de comer'),
    often('ene_cafe', 'Necesitas café, dulce o bebidas energéticas para tirar del día'),
    often('ene_mareo', 'Mareo al levantarte o al pasar horas sin comer'),
  ] },
  { id: 'sue', title: 'Sueño y luz', icon: 'bedtime', items: [
    pick('sue_horas', '¿Cuántas horas duermes?', ['Menos de 6', 'Entre 6 y 7', 'Entre 7 y 9', 'Más de 9'], [0, 3]),
    often('sue_dormir', 'Te cuesta dormirte'),
    often('sue_noche', 'Te despiertas de noche y te cuesta volver a dormir'),
    often('sue_ronca', 'Roncas fuerte o te han dicho que dejas de respirar al dormir'),
    often('sue_pantalla', 'Pantallas en la última hora antes de dormir'),
    seldom('sue_luz', 'Sales a la luz del día por la mañana'),
    pick('sue_turnos', '¿Trabajas de noche o a turnos?', ['No', 'A veces', 'Sí, de forma habitual'], [2]),
  ] },
  { id: 'ani', title: 'Estrés y ánimo', icon: 'psychology', items: [
    often('ani_desborda', 'Te sientes con más de lo que puedes llevar'),
    often('ani_nervio', 'Nervios, tensión o preocupación difícil de parar'),
    often('ani_bajo', 'Desánimo o pocas ganas de hacer cosas'),
    often('ani_irrita', 'Irritabilidad o saltas con facilidad'),
    seldom('ani_calma', 'Encuentras ratos para desconectar de verdad'),
  ] },
  { id: 'inm', title: 'Defensas', icon: 'shield', items: [
    pick('inm_infec', 'Catarros u otras infecciones en un año', ['Ninguna o una', '2 o 3', '4 o más'], [2]),
    often('inm_alergia', 'Estornudos, mocos o picor de ojos por alergia'),
    often('inm_aftas', 'Llagas en la boca o calenturas (herpes)'),
    pick('inm_cura', '¿Las heridas te tardan en curar?', ['No', 'Un poco', 'Mucho'], [2]),
    pick('inm_auto', '¿Tienes alguna enfermedad autoinmune?', ['No', 'Sí', 'No lo sé'], [1]),
  ] },
  { id: 'dol', title: 'Dolor y músculos', icon: 'accessibility_new', items: [
    often('dol_art', 'Dolor en las articulaciones'),
    pick('dol_rigidez', 'Rigidez al levantarte', ['No', 'Menos de media hora', 'Media hora o más'], [2]),
    often('dol_espalda', 'Contracturas o dolor de cuello o espalda'),
    often('dol_cabeza', 'Dolor de cabeza o migraña'),
    text('dol_donde', 'Si te duele algo a menudo, ¿dónde y cómo es?', { none: 'No me duele nada a menudo' }),
  ] },
  { id: 'pie', title: 'Piel y pelo', icon: 'face', items: [
    often('pie_pica', 'Eccemas, ronchas o picor'),
    often('pie_acne', 'Granos o acné'),
    often('pie_seca', 'Piel, ojos o boca muy secos'),
    pick('pie_pelo', '¿Se te cae más pelo que antes?', ['No', 'Un poco', 'Mucho'], [2]),
  ] },
  { id: 'hor', title: 'Hormonas y temperatura', icon: 'thermostat', items: [
    often('hor_frio', 'Frío cuando los demás están bien'),
    often('hor_calor', 'Sofocos o sudores sin motivo'),
    pick('hor_peso', 'Tu peso en el último año, sin buscarlo', ['Igual', 'Ha subido', 'Ha bajado'], [1, 2]),
    pick('hor_etapa', '¿En qué momento estás?', ['Tengo la regla', 'Embarazo o posparto', 'La regla empieza a fallar', 'Ya no tengo la regla', 'No se aplica'], [], { not: 'hombre', from: 10 }),
    pick('hor_regla', 'Si tienes la regla, ¿cómo es?', ['Regular y llevadera', 'Dolorosa', 'Muy abundante', 'Irregular', 'No se aplica'], [1, 2, 3], { not: 'hombre', from: 10 }),
  ] },
  { id: 'com', title: 'Comida y bebida', icon: 'restaurant', items: [
    pick('com_veces', '¿Cuántas veces comes al día, contando el picoteo?', ['1 o 2', '3', '4 o 5', '6 o más'], [3]),
    pick('com_verdura', 'Raciones de fruta y verdura al día', ['Casi ninguna', '1 o 2', '3 o 4', '5 o más'], [0]),
    often('com_ultra', 'Bollería, refrescos, fritos de bolsa o platos preparados'),
    pick('com_pescado', 'Legumbre o pescado a la semana', ['Casi nunca', '1 o 2 veces', '3 veces o más'], [0]),
    pick('com_noche', 'Desde que cenas hasta que desayunas pasan', ['Menos de 10 horas', 'Entre 10 y 12', 'Más de 12'], [0]),
    pick('com_agua', 'Vasos de agua al día', ['Menos de 4', 'Entre 4 y 8', 'Más de 8'], [0]),
  ] },
  { id: 'mov', title: 'Movimiento', icon: 'directions_walk', items: [
    pick('mov_andar', '¿Cuánto andas en un día normal?', ['Casi nada', 'Menos de 30 minutos', 'De 30 a 60 minutos', 'Más de una hora'], [0]),
    pick('mov_fuerza', 'Ejercicio de fuerza a la semana', ['Nada', '1 día', '2 días o más'], [0]),
    pick('mov_sentado', 'Horas que pasas en una silla al día', ['Menos de 4', 'De 4 a 8', 'Más de 8'], [2]),
    pick('mov_despues', '¿Cómo te quedas después de hacer ejercicio?', ['Mejor', 'Igual', 'Sin fuerzas un día o más', 'No hago ejercicio'], [2]),
  ] },
  { id: 'ent', title: 'Entorno y apoyo', icon: 'diversity_1', items: [
    seldom('ent_gente', 'Pasas ratos con gente que te sienta bien'),
    pick('ent_apoyo', '¿Tienes con quien contar si lo necesitas?', ['Sí', 'A medias', 'No', 'Prefiero no decirlo'], [2]),
    pick('ent_aire', 'Tiempo al aire libre', ['A diario', 'Algunos días', 'Casi nunca'], [2]),
    pick('ent_expone', '¿Respiras humo, productos químicos o moho en casa o en el trabajo?', ['No', 'A veces', 'A menudo'], [2]),
  ] },
  { id: 'his', title: 'Tu historia', icon: 'history', items: [
    text('his_antes', '¿Cuándo fue la última vez que te sentiste bien del todo?', { when: true, none: 'No lo recuerdo' }),
    text('his_cambio', '¿Qué pasaba en tu vida cuando empezaste a encontrarte peor?', { when: true, hint: 'Una mudanza, una infección, un parto, una pérdida, mucho trabajo…', none: 'No lo sé' }),
    pick('his_infancia', 'En tu infancia, ¿tuviste muchas infecciones o antibióticos?', ['No', 'Sí', 'No lo sé'], [1]),
    text('his_suceso', '¿Algo difícil que creas que te sigue afectando?', { when: true, hint: 'Solo si quieres contarlo: lo leerá quien vea este cuaderno.', none: 'Prefiero no contestar' }),
    text('his_mejorar', '¿Qué es lo primero que te gustaría mejorar?', { none: 'Nada en especial' }),
  ] },
];

export const PNI_NOTE = 'La PNI mira el cuerpo en conjunto: digestión, descanso, estrés, defensas, hormonas y forma de vida. Sirve para ordenar pistas y hábitos, pero no es un diagnóstico ni una prueba validada.';

const ITEMS = new Map(PNI.flatMap((a) => a.items.map((q) => [q.id, q])));

/** The questions of an area that apply to this person. */
export const itemsFor = (area, sex, age = null) => area.items.filter((q) => (!q.not || q.not !== sex) && !(q.from && age != null && age < q.from));
export const pniTotal = (sex, age = null) => PNI.reduce((n, a) => n + itemsFor(a, sex, age).length, 0);
/** The questionnaire is written for adults: below this age it says so. */
export const PNI_ADULT = 16;
export const pniCount = (answers) => Object.keys(answers || {}).length;

/** Answers from the store or a draft, reduced to known questions with a possible value. */
export function pniAnswers(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, q] of ITEMS) {
    if (!Object.hasOwn(raw, id)) continue;
    const v = raw[id];
    if (q.type === 'text') { if (typeof v === 'string' && v.trim()) out[id] = v.slice(0, 1500); }
    else if (q.options.some(([k]) => k === v)) out[id] = v;
  }
  return out;
}

const RECENT = 31 * 864e5;
/**
 * Where a person is with the questionnaire, for the page and for the questionnaire itself (so both say the same).
 * past: the saved ones, newest first. all: the questions that apply, in order. open: the last one was left half way, or
 * finished with blanks less than a month ago, so it goes on from `answers`: its own and, for what it left blank, those of
 * the times shortly before (up to one that was begun from nothing on purpose). missing: how many questions are left.
 */
export function pniWhere(past, sex, age = null) {
  const all = PNI.flatMap((area, a) => itemsFor(area, sex, age).map((q, k, list) => ({ q, area, a, k, of: list.length })));
  const left = (x) => all.filter(({ q }) => !Object.hasOwn(x, q.id)).length;
  const last = past[0], at = (e) => Date.parse(e.createdAt || ''), answers = {}, whens = {};
  const open = !!last && left(last.pni.answers) > 0 && (!last.pni.complete || Date.now() - at(last) < RECENT);
  if (open) for (const e of past) {
    if (e !== last && !(at(last) - at(e) < RECENT)) break;
    for (const [k, v] of Object.entries(e.pni.answers)) if (!Object.hasOwn(answers, k)) { answers[k] = v; if (e.pni.whens?.[k]) whens[k] = e.pni.whens[k]; }
    if (e.pni.anew) break;
  }
  return { all, last, open, answers, whens, missing: open ? left(answers) : 0 };
}

export const questionText = (id) => ITEMS.get(id)?.q || '';
export const answerText = (id, v) => { const q = ITEMS.get(id); return !q ? '' : q.type === 'text' ? String(v) : q.options.find(([k]) => k === v)?.[1] || ''; };
export const standsOut = (id, v) => !!ITEMS.get(id)?.high?.includes(v);

/** Per area: what was answered and which answers stand out, most of them first. */
export function pniAreas(answers) {
  return PNI.map((a) => {
    const said = a.items.filter((q) => Object.hasOwn(answers, q.id)).map((q) => ({ id: q.id, q: q.q, a: answerText(q.id, answers[q.id]), out: standsOut(q.id, answers[q.id]) }));
    const closed = said.filter((x) => ITEMS.get(x.id).high?.length);
    return { id: a.id, title: a.title, icon: a.icon, said, of: closed.length, out: closed.filter((x) => x.out).length };
  }).filter((a) => a.said.length);
}
export const pniTop = (answers) => pniAreas(answers).filter((a) => a.out).sort((a, b) => b.out - a.out || b.out / b.of - a.out / a.of);
