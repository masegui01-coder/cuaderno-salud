// Vocabulary of the notebook: kinds of entry, document types, measurements and ficha fields.

import { fmtNum, num, fmtDate } from './dom.js';
import { pniTop, pniCount } from './pni.js';
import { fmtWhen } from './when.js';

export const HUES = [250, 205, 165, 300, 345, 130];
export const HUE_NAMES = { 250: 'Azul', 205: 'Celeste', 165: 'Turquesa', 300: 'Violeta', 345: 'Rosa', 130: 'Verde' };

export const KINDS = {
  symptom: { one: 'Síntomas', icon: 'sick', filter: 'symptom' },
  answers: { one: 'Respuestas a Claude', icon: 'quiz', filter: 'talk' },
  interview: { one: 'Conversación con el asistente', icon: 'forum', filter: 'talk' },
  pni: { one: 'Cuestionario PNI', icon: 'psychology', filter: 'talk' },
  file: { one: 'Archivo', icon: 'description', filter: 'file' },
  measure: { one: 'Medición', icon: 'monitor_heart', filter: 'measure' },
  note: { one: 'Algo que pasó', icon: 'notes', filter: 'note' },
};

export const FILTERS = [
  ['all', 'Todo'], ['symptom', 'Síntomas'], ['file', 'Documentos'], ['talk', 'Preguntas y PNI'], ['measure', 'Mediciones'], ['note', 'Notas'],
];

export const DOC_TYPES = {
  analitica_sangre: 'Analítica de sangre',
  analitica_orina: 'Analítica de orina',
  informe: 'Informe médico',
  imagen: 'Radiografía, ecografía u otra imagen',
  foto: 'Foto (piel, herida, ojo…)',
  receta: 'Receta o tratamiento',
  otro: 'Otro documento',
};

export const INTENSITY = { leve: 'Leve', moderada: 'Moderada', fuerte: 'Fuerte' };

/** Each tile on the summary. `flag` returns a short reason when a reading is outside the usual adult range. */
export const METRICS = [
  { key: 'bp', label: 'Tensión', unit: 'mmHg', icon: 'cardiology', fields: ['sys', 'dia'],
    flag: (m) => (m.sys >= 140 || m.dia >= 90 ? 'Alta' : m.sys < 90 || m.dia < 60 ? 'Baja' : '') },
  { key: 'pulse', label: 'Pulso', unit: 'lpm', icon: 'favorite', fields: ['pulse'],
    flag: (m) => (m.pulse > 110 ? 'Alto en reposo' : m.pulse < 45 ? 'Bajo' : '') },
  { key: 'spo2', label: 'Oxígeno', unit: '%', icon: 'air', fields: ['spo2'],
    flag: (m) => (m.spo2 <= 92 ? 'Bajo' : '') },
  { key: 'temp', label: 'Temperatura', unit: '°C', icon: 'thermostat', fields: ['temp'],
    flag: (m) => (m.temp >= 38 ? 'Fiebre' : m.temp < 35 ? 'Baja' : '') },
  { key: 'weight', label: 'Peso', unit: 'kg', icon: 'scale', fields: ['weight'], flag: () => '' },
  { key: 'glucose', label: 'Glucosa', unit: 'mg/dL', icon: 'water_drop', fields: ['glucose'],
    flag: (m) => (m.glucose >= 200 ? 'Alta' : m.glucose < 70 ? 'Baja' : '') },
];

export const MEASURE_INPUTS = [
  { id: 'sys', label: 'Tensión alta (sistólica)', unit: 'mmHg', min: 50, max: 280 },
  { id: 'dia', label: 'Tensión baja (diastólica)', unit: 'mmHg', min: 30, max: 180 },
  { id: 'pulse', label: 'Pulso', unit: 'lpm', min: 25, max: 240 },
  { id: 'spo2', label: 'Oxígeno en sangre', unit: '%', min: 50, max: 100 },
  { id: 'temp', label: 'Temperatura', unit: '°C', min: 32, max: 43, step: '0.1' },
  { id: 'weight', label: 'Peso', unit: 'kg', min: 2, max: 350, step: '0.1' },
  { id: 'glucose', label: 'Glucosa', unit: 'mg/dL', min: 20, max: 700 },
];

export function metricValue(metric, m) {
  if (!m) return null;
  if (metric.key === 'bp') return m.sys != null && m.dia != null ? `${fmtNum(m.sys)}/${fmtNum(m.dia)}` : null;
  const v = m[metric.fields[0]];
  return v == null ? null : fmtNum(v);
}

export function measureText(m) {
  return METRICS.map((x) => { const v = metricValue(x, m); return v ? `${x.label} ${v} ${x.unit}` : ''; }).filter(Boolean).join(' · ');
}

export const FICHA = [
  { sec: 'Datos básicos', icon: 'assignment_ind', fields: [
    { id: 'birth', label: 'Fecha de nacimiento', type: 'date' },
    { id: 'sex', label: 'Sexo', type: 'select', options: [['', 'Sin indicar'], ['mujer', 'Mujer'], ['hombre', 'Hombre'], ['otro', 'Otro']] },
    { id: 'height', label: 'Altura', type: 'number', unit: 'cm', min: 30, max: 250 },
    { id: 'weight', label: 'Peso habitual', type: 'number', unit: 'kg', min: 2, max: 350, step: '0.1' },
  ] },
  { sec: 'Antecedentes personales', icon: 'history', fields: [
    { id: 'conditions', label: 'Enfermedades y diagnósticos', type: 'text', hint: 'Por ejemplo: asma desde niño, hipertensión desde 2021, migrañas.' },
    { id: 'surgeries', label: 'Operaciones e ingresos', type: 'text', hint: 'Qué fue y en qué año, aunque sea aproximado.' },
  ] },
  { sec: 'Antecedentes familiares', icon: 'favorite', fields: [
    { id: 'family', label: 'Enfermedades de padres, hermanos y abuelos', type: 'text', hint: 'Sobre todo corazón, diabetes, cáncer (cuál y a qué edad), ictus, tiroides, riñón.' },
  ] },
  { sec: 'Medicación y alergias', icon: 'science', fields: [
    { id: 'meds', label: 'Medicación y suplementos actuales', type: 'text', hint: 'Nombre, dosis y desde cuándo.' },
    { id: 'allergies', label: 'Alergias e intolerancias', type: 'text', hint: 'Medicamentos, alimentos, otras.' },
  ] },
  { sec: 'Hábitos', icon: 'monitor_heart', fields: [
    { id: 'smoke', label: 'Tabaco', type: 'select', options: [['', 'Sin indicar'], ['nunca', 'Nunca he fumado'], ['ex', 'Lo dejé'], ['si', 'Fumo']] },
    { id: 'alcohol', label: 'Alcohol', type: 'select', options: [['', 'Sin indicar'], ['nada', 'Nada'], ['ocasional', 'De vez en cuando'], ['semanal', 'Varias veces por semana'], ['diario', 'A diario']] },
    { id: 'exercise', label: 'Ejercicio', type: 'select', options: [['', 'Sin indicar'], ['poco', 'Poco o nada'], ['algo', '1 o 2 días por semana'], ['mucho', '3 o más días por semana']] },
    { id: 'other', label: 'Otros datos que quieras dejar anotados', type: 'text', hint: 'Trabajo, sueño, embarazo, vacunas, dieta…', wide: true },
  ] },
];

export const FICHA_FIELDS = FICHA.flatMap((s) => s.fields);
const KEY_FIELDS = ['birth', 'sex', 'conditions', 'family', 'meds', 'allergies'];

export function fichaMissing(data) {
  return KEY_FIELDS.filter((k) => !String(data?.[k] ?? '').trim()).map((k) => FICHA_FIELDS.find((f) => f.id === k).label);
}

export function fieldText(field, value) {
  if (value == null || value === '') return '';
  if (field.type === 'select') return field.options.find((o) => o[0] === value)?.[1] || String(value);
  if (field.type === 'number') return `${fmtNum(num(value))} ${field.unit}`;
  if (field.type === 'date') return fmtDate(value);
  return String(value);
}

/** A file counts as read only once Claude's reading is stored. */
export const unread = (e) => e.kind === 'file' && e.reading?.status !== 'done';

export function entryTitle(e) {
  if (e.kind === 'file') return e.reading?.titulo || e.title || DOC_TYPES[e.docType] || 'Archivo';
  if (e.kind === 'measure') return 'Medición';
  if (e.kind === 'answers') return 'Respuestas a las preguntas';
  if (e.kind === 'interview') return 'Conversación con el asistente';
  if (e.kind === 'pni') return e.pni.complete ? 'Cuestionario PNI' : 'Cuestionario PNI, a medias';
  if (!e.text && e.voice?.pending.length) return e.kind === 'note' ? 'Audio sin transcribir' : 'Síntomas contados en un audio';
  if (e.kind === 'note') return 'Nota';
  return 'Síntomas';
}

export function entrySnippet(e) {
  if (e.kind === 'file') {
    if (e.reading?.resumen || e.note) return e.reading?.resumen || e.note;
    const n = e.files?.length || 0;
    return `${n === 1 ? '1 imagen' : `${n} imágenes`}${e.reading?.status === 'done' ? '' : e.reading?.status === 'missing' ? ' · sus páginas no se guardaron' : ' · sin leer todavía'}`;
  }
  if (e.kind === 'measure') return measureText(e.metrics || {}) + (e.text ? ` — ${e.text}` : '');
  if (e.kind === 'pni') {
    const top = pniTop(e.pni.answers).slice(0, 3).map((a) => a.title.toLowerCase());
    return `${pniCount(e.pni.answers)} respuestas${top.length ? `. Destaca: ${top.join(', ')}` : ''}`;
  }
  if (e.kind === 'answers' || e.kind === 'interview') return (e.qa || []).map((x) => x.a).join(' · ');
  if (!e.text && e.voice?.pending.length) return `${e.about ? e.about + '. ' : ''}Ábrelo para escucharlo o pasarlo a texto.`;
  return e.text || '';
}

export const outOfRange = (e) => (Array.isArray(e.reading?.valores) ? e.reading.valores : []).filter((v) => v.estado === 'alto' || v.estado === 'bajo');

export const URGENCY = {
  urgente: { label: 'Ve a urgencias o llama al 112', icon: 'emergency', pill: 'err', short: 'Urgente' },
  pronto: { label: 'Pide cita con tu médico estos días', icon: 'event', pill: 'warn', short: 'Pide cita pronto' },
  rutina: { label: 'Coméntalo en tu próxima visita', icon: 'schedule', pill: 'pri', short: 'Sin prisa' },
  ninguna: { label: 'Nada que hacer ahora', icon: 'check_circle', pill: 'ok', short: 'Sin señales de alarma' },
};

export const TRIGGERS = {
  manual: 'A petición',
  symptom: 'Tras anotar síntomas',
  file: 'Tras subir un archivo',
  answers: 'Tras responder preguntas',
  interview: 'Tras hablar con el asistente',
  pni: 'Tras el cuestionario PNI',
};

// ---------- The PNI part of a valoración ----------
export const AXIS = {
  prioritario: { label: 'Empieza por aquí', pill: 'warn' },
  atencion: { label: 'A vigilar', pill: 'pri' },
  equilibrado: { label: 'En equilibrio', pill: 'ok' },
  sin_datos: { label: 'Faltan datos', pill: '' },
};
export const EVIDENCE = { solida: 'Evidencia sólida', moderada: 'Evidencia moderada', limitada: 'Evidencia limitada' };

/** The part of a text about when something started, as it is shown. */
export const sinceText = (e) => (e.onset ? fmtWhen(e.onset.date, e.onset.prec) : e.since);
