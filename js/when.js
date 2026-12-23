// When something happened, as exactly as the person knows it. A moment is { date: 'YYYY-MM-DD', prec }:
//   day    that very day            approx  around that day
//   month  some day of that month   year    some day of that year
// `date` always holds a real day inside the period, so everything can be sorted together; only `prec` says how to read it.

import { h, icon, fmtDate, todayISO, isDay } from './dom.js';

export const PRECS = { day: 1, approx: 1, month: 1, year: 1 };
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const WORDS = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29 };
const TENS = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const back = (today, n) => { const d = day(today); d.setDate(d.getDate() - n); return iso(d); };
const notAfter = (date, today) => (date > today ? today : date);

export const ofMonth = (y, m, today = todayISO()) => ({ date: notAfter(`${y}-${pad(m)}-15`, today), prec: 'month' });
export const ofYear = (y, today = todayISO()) => ({ date: notAfter(`${y}-07-01`, today), prec: 'year' });

/** «12 mar 2021», «hacia el 12 mar 2021», «marzo de 2021» or «2015». */
export function fmtWhen(date, prec) {
  if (!isDay(date)) return 'Sin fecha';
  if (prec === 'year') return date.slice(0, 4);
  if (prec === 'month') return `${MONTHS[Number(date.slice(5, 7)) - 1]} de ${date.slice(0, 4)}`;
  return prec === 'approx' ? `hacia el ${fmtDate(date)}` : fmtDate(date);
}

/** A stored moment, or null when it is not one. */
export function moment(v) {
  if (!v || typeof v !== 'object' || !isDay(v.date) || v.date > back(todayISO(), -1)) return null;
  return { date: v.date, prec: typeof v.prec === 'string' && Object.hasOwn(PRECS, v.prec) ? v.prec : 'day' };
}

// Same length as the original, so a match can be quoted back as it was written.
const plain = (s) => [...s].map((c) => { const p = c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); return p.length === c.length ? p : c; }).join('');

// A machine that writes down speech puts «50 y 2» for «cincuenta y dos»: read as one number.
const NUM = `(\\d0 y \\d\\b|\\d{1,3}|(?:${Object.keys(TENS).join('|')})(?: y (?:un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve))?|${Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|')})`;
const MONTH = `(${MONTHS.join('|')}|setiembre)`;
const MONTH_OR_SHORT = `(${MONTHS.join('|')}|setiembre|(?:${SHORT.join('|')}|sept)\\b\\.?)`;
const VAGUE = '(?:(unos|unas|casi|mas de|menos de|aproximadamente|como|sobre|alrededor de)\\s+)?';
const monthOf = (s) => (s === 'setiembre' ? 9 : MONTHS.indexOf(s) + 1 || SHORT.indexOf(s.slice(0, 3)) + 1);
const count = (s) => { if (/^\d0 y \d$/.test(s)) return Number(s.slice(0, 2)) + Number(s.slice(-1)); if (/^\d/.test(s)) return Number(s); const [t, u] = s.split(' y '); return TENS[t] ? TENS[t] + (WORDS[u] || 0) : WORDS[s]; };
const real = (y, m, d) => { const s = `${y}-${pad(m)}-${pad(d)}`; return isDay(s) ? s : null; };
const fullYear = (y, today) => (y.length === 4 ? Number(y) : 2000 + Number(y) <= Number(today.slice(0, 4)) ? 2000 + Number(y) : 1900 + Number(y));

function ago(n, unit, vague, today) {
  if (unit.startsWith('hora') || unit.startsWith('minuto')) return { date: n >= 24 && unit.startsWith('hora') ? back(today, Math.round(n / 24)) : today, prec: 'day' };
  if (unit.startsWith('dia') || unit.startsWith('noche')) return { date: back(today, n), prec: vague || n > 14 ? 'approx' : 'day' };
  if (unit.startsWith('semana')) return { date: back(today, n * 7), prec: 'approx' };
  const d = day(today);
  if (unit.startsWith('mes')) { d.setDate(1); d.setMonth(d.getMonth() - Math.floor(n)); return ofMonth(d.getFullYear(), d.getMonth() + 1, today); }
  return ofYear(d.getFullYear() - Math.round(n), today);
}

// Easter Sunday of a year (Gregorian computus), to place Semana Santa and Carnaval.
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h_ = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h_ - k) % 7, m = Math.floor((a + 11 * h_ + 22 * l) / 451);
  const mo = Math.floor((h_ + l - 7 * m + 114) / 31), da = ((h_ + l - 7 * m + 114) % 31) + 1;
  return `${y}-${pad(mo)}-${pad(da)}`;
}
const around = (y, n) => back(easter(y), n);
// Days people date things by. A fixed one is MM-DD; the ones that move are worked out for the year.
const FEASTS = {
  reyes: '01-06', 'ano nuevo': '01-01', 'san jose': '03-19', fallas: '03-17', 'san juan': '06-24', 'san fermin': '07-07', pilar: '10-12',
  'todos los santos': '11-01', 'puente de diciembre': '12-07', constitucion: '12-06', nochebuena: '12-24', nochevieja: '12-31', 'fin de ano': '12-31',
  'semana santa': (y) => around(y, 3), pascua: (y) => easter(y), carnaval: (y) => around(y, 47), carnavales: (y) => around(y, 47),
};

const RULES = [
  // 12/03/2021 · 12-3-21 · 2021-03-12
  [/\b(\d{4})-(\d{2})-(\d{2})\b/, (m) => { const s = real(+m[1], +m[2], +m[3]); return s && { date: s, prec: 'day' }; }],
  [/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/, (m, c) => { const s = real(fullYear(m[3], c.today), +m[2], +m[1]); return s && { date: s, prec: 'day' }; }],
  // 12 de marzo (de 2021)
  [new RegExp(`\\b(\\d{1,2})\\s+(?:de\\s+)?${MONTH_OR_SHORT}(?:\\s+(?:de\\s+|del\\s+)?(?:(\\d{4})|(ano pasado))|\\s+del?\\s+'?(?<yy>\\d{2})(?![\\d/:.,-]|\\s+(?:de\\b|anos|dias|semanas|meses|horas|mg|gramos|miligramos|kilos|a\\s+\\d)))?`), (m, c) => {
    const mo = monthOf(m[2]);
    const now = Number(c.today.slice(0, 4));
    const yy = m.groups.yy ? fullYear(m.groups.yy, c.today) : 0;   // «del 21» is 2021, «del 98» is 1998
    if (m[3] || m[4] || yy) { const s = real(m[3] ? +m[3] : yy || now - 1, mo, +m[1]); return s && { date: s, prec: 'day' }; }
    const s = real(now, mo, +m[1]);
    if (s && s <= c.today) return { date: s, prec: 'day' };
    const p = real(now - 1, mo, +m[1]);
    return p && { date: p, prec: 'day' };
  }],
  // a principios / mediados / finales de 2019 (del año pasado, de este año)
  [/\b(principios?|comienzos?|mediados|finales|final)\s+de(?:l)?\s+(?:ano\s+)?(?:(\d{4})|(ano pasado|pasado ano|pasado)|(este ano|ano|este))\b/, (m, c) => {
    const y = m[2] ? Number(m[2]) : Number(c.today.slice(0, 4)) - (m[3] ? 1 : 0);
    if (y > Number(c.today.slice(0, 4))) return null;
    const d = `${y}-${/^(principio|comienzo)/.test(m[1]) ? '02-15' : m[1] === 'mediados' ? '07-01' : '11-15'}`;
    return { date: notAfter(d, c.today), prec: 'approx' };
  }],
  // (en) marzo (de 2021 | del año pasado); without a year, the last one that has started
  [new RegExp(`\\b(en|desde|a principios de|a mediados de|a finales de|hacia|por|sobre|este|el pasado)\\s+${MONTH}(?:\\s+(?:de\\s+|del\\s+)?(?:(\\d{4})|(ano pasado))|\\s+del?\\s+'?(?<yy>\\d{2})(?![\\d/:.,-]|\\s+(?:de\\b|anos|dias|semanas|meses|horas|mg|gramos|miligramos|kilos|a\\s+\\d)))?|\\b${MONTH}\\s+(?:de\\s+|del\\s+)?(\\d{4})`), (m, c) => {
    const mo = monthOf(m[2] || m[6]);   // (the two-figure year is group 5)
    const [y, mm] = c.today.split('-').map(Number);
    const said = m[3] || m[7] ? +(m[3] || m[7]) : m.groups.yy ? fullYear(m.groups.yy, c.today) : 0;
    if (said && `${said}-${pad(mo)}-01` > c.today) return null;   // «en marzo de 2027» is still to come
    return ofMonth(said || (m[4] ? y - 1 : mo > mm ? y - 1 : y), mo, c.today);
  }],
  // mar 2021 · sept. de 2019
  [new RegExp(`\\b((?:${SHORT.join('|')}|sept))\\.?\\s+(?:de\\s+)?(\\d{4})\\b`), (m, c) => (`${m[2]}-${pad(monthOf(m[1]))}-01` > c.today ? null : ofMonth(+m[2], monthOf(m[1]), c.today))],
  // «el verano pasado» is the last one that is over; without «pasado», the last one that has started
  [/\b(?:(?:en|desde|por|durante|este|esta|el|la|estas|las)\s+)?(?:(?:la|el|las)\s+)?(?:(pasad[oa]s?)\s+)?(primavera|verano|otono|invierno|navidad|navidades)\b(?:\s+(?:(?:de\s+|del\s+)?(\d{4})|(del ano pasado)|(pasad[oa]s?)))?/, (m, c) => {
    if (!/^(?:en|desde|por|durante|est)/.test(m[0]) && !m[1] && !m[3] && !m[4] && !m[5]) return null;   // «el verano me sienta mal» is no moment
    const mo = { primavera: 4, verano: 7, otono: 10, invierno: 1, navidad: 12, navidades: 12 }[m[2]];
    const [y, mm] = c.today.split('-').map(Number);
    const over = mo + (mo === 12 ? 0 : 2) < mm;
    if (m[3] && `${m[3]}-${pad(mo)}-01` > c.today) return null;
    return ofMonth(m[3] ? +m[3] : m[4] ? y - 1 : (m[1] || m[5] ? !over : mo > mm) ? y - 1 : y, mo, c.today);
  }],
  // hoy hace un año · hace hoy dos meses · tal día como hoy hace 3 años: the count is exact
  [new RegExp(`\\b(?:hoy (?:hace|se cumplen?|cumple|hizo)|hace hoy|(?:se cumplen?|cumple) hoy|tal dia como hoy hace)\\s+(?:ya\\s+|justo\\s+|exactamente\\s+)?${NUM}\\s+(dias?|semanas?|mes(?:es)?|anos?)\\b`), (m, c) => {
    const n = count(m[1]), d = day(c.today);
    if (m[2].startsWith('dia')) return { date: back(c.today, n), prec: 'day' };
    if (m[2].startsWith('semana')) return { date: back(c.today, n * 7), prec: 'day' };
    const dom = d.getDate();
    d.setDate(1);
    if (m[2].startsWith('mes')) d.setMonth(d.getMonth() - n); else d.setFullYear(d.getFullYear() - n);
    d.setDate(Math.min(dom, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));   // 29 feb → 28 feb
    return { date: iso(d), prec: 'day' };
  }],
  // hace medio año · hace una semana y media · hace 2 o 3 días · toda la semana
  [/\b(?:hace|hara|haria|llevo|lleva)\s+(?:ya\s+|casi\s+|mas de\s+)?medio ano\b/, (m, c) => ago(6, 'mes', true, c.today)],
  [new RegExp(`\\b(?:hace|hara|haria|llevo|lleva)\\s+(?:ya\\s+)?${NUM}\\s+(dias?|semanas?|mes(?:es)?|anos?)\\s+y\\s+medi[oa]\\b`), (m, c) => {
    const n = count(m[1]) + 0.5;
    if (m[2].startsWith('ano')) return ago(Math.round(n * 12), 'mes', true, c.today);
    return { date: back(c.today, Math.round(n * (m[2].startsWith('dia') ? 1 : m[2].startsWith('semana') ? 7 : 30))), prec: 'approx' };
  }],
  [new RegExp(`\\b(?:hace|hara|haria|llevo|lleva)\\s+(?:ya\\s+)?${VAGUE}${NUM}\\s*(?:o|a|-|u|y pico o)\\s*${NUM}\\s+(minutos?|horas?|dias?|noches?|semanas?|mes(?:es)?|anos?)\\b`), (m, c) => { const g = ago(count(m[3]), m[4], true, c.today); return m[4].startsWith('hora') || m[4].startsWith('minuto') ? g : { date: g.date, prec: g.prec === 'day' ? 'approx' : g.prec }; }],
  [/\b(?:toda|durante) (?:la|esta) semana\b/, (m, c) => ({ date: back(c.today, 7), prec: 'approx' })],
  // hace mes y medio · hace (unos) 3 días · llevo 4 días · desde hace un par de semanas
  [/\b(?:hace|hara|haria|llevo|lleva)\s+(mes|ano|semana|dia) y medi[oa]\b/, (m, c) => (m[1] === 'mes' ? { date: back(c.today, 45), prec: 'approx' } : m[1] === 'ano' ? ofMonth(...(([y, mo]) => (mo > 6 ? [y - 1, mo - 6] : [y - 2, mo + 6]))(c.today.split('-').map(Number)), c.today) : { date: back(c.today, m[1] === 'semana' ? 10 : 1), prec: 'approx' })],
  [new RegExp(`\\b(?:hace|hara|haria|llevo|lleva)\\s+(?:ya\\s+)?${VAGUE}${NUM}\\s+(minutos?|horas?|dias?|noches?|semanas?|mes(?:es)?|anos?)\\b`), (m, c) => ago(count(m[2]), m[3], !!m[1], c.today)],
  [/\b(?:hace|hara|haria|llevo|lleva)\s+(?:ya\s+)?(un par de|varios|varias|unos|unas|algunos|algunas|pocos|pocas|unos pocos|unos cuantos)\s+(horas|dias|noches|semanas|meses|anos)\b/, (m, c) => {
    const n = m[1] === 'un par de' ? 2 : 3;
    return m[2] === 'horas' ? { date: c.today, prec: 'day' } : m[2] === 'meses' ? { ...ago(n, 'mes', true, c.today), prec: 'month' } : { ...ago(n, m[2], true, c.today) };
  }],
  [/\b(anteanoche|antes de anoche)\b/, (m, c) => ({ date: back(c.today, 2), prec: 'day' })],
  [/\bhace\s+(?:como\s+|unos?\s+|apenas\s+)?(?:media hora|un cuarto de hora|tres cuartos de hora|un momento|un momentito|un ratito|nada|poco rato|muy poco)\b/, (m, c) => ({ date: c.today, prec: 'day' })],
  // el finde pasado · este fin de semana: the last Saturday that has come
  [/\b(?:el|este|desde el|durante el)\s+(?:pasado\s+)?(?:finde|fin de semana)(\s+pasado)?\b/, (m, c) => {
    const dow = day(c.today).getDay();
    const n = /pasado/.test(m[0]) ? (dow === 6 ? 7 : dow === 0 ? 8 : dow + 1) : (dow + 1) % 7;
    return { date: back(c.today, n), prec: 'approx' };
  }],
  // a primeros de mes · a mediados del mes pasado: around that part of the month, the last time it came
  [/\ba\s+(primeros?|principios?|comienzos?|mediados|finales|ultimos)\s+de(l)?\s+(?:este\s+)?mes(\s+pasado)?\b/, (m, c) => {
    const d = day(c.today);
    const n = /^(primer|princip|comienz)/.test(m[1]) ? 3 : m[1] === 'mediados' ? 15 : 27;
    if (m[3]) { d.setDate(1); d.setMonth(d.getMonth() - 1); }
    d.setDate(n);
    if (iso(d) > c.today) d.setMonth(d.getMonth() - 1);
    return { date: iso(d), prec: 'approx' };
  }],
  // el día 5: of this month if it has come, of the last one if not
  [/\bel dia (\d{1,2})\b(?!\s+de\b)/, (m, c) => {
    const [y, mm] = c.today.split('-').map(Number);
    const now = real(y, mm, +m[1]);
    if (now && now <= c.today) return { date: now, prec: 'day' };
    const p = mm === 1 ? real(y - 1, 12, +m[1]) : real(y, mm - 1, +m[1]);
    return p && { date: p, prec: 'day' };
  }],
  // desde Reyes · en Semana Santa · por San Juan: the last time that feast came (or the year that is said)
  [new RegExp(`\\b(?:desde|en|por|para|antes de|despues de|pasad[oa]s?|el dia de|la noche de|el puente de)\\s+(?:los\\s+|las\\s+|el\\s+|la\\s+)?(${Object.keys(FEASTS).join('|')})\\b(?:\\s+(?:(?:de\\s+|del\\s+)?(\\d{4})|(del ano pasado|pasad[oa]s?)))?`), (m, c) => {
    const now = Number(c.today.slice(0, 4));
    const on = (y) => { const f = FEASTS[m[1]]; return typeof f === 'function' ? f(y) : `${y}-${f}`; };
    if (m[2]) return on(+m[2]) <= c.today ? { date: on(+m[2]), prec: 'approx' } : null;
    const last = on(now) <= c.today ? on(now) : on(now - 1);
    return { date: m[3] && last === on(now) && back(c.today, 60) < last ? on(now - 1) : last, prec: 'approx' };
  }],
  [/\b(anteayer|antes de ayer|antier)\b/, (m, c) => ({ date: back(c.today, 2), prec: 'day' })],
  [/\b(ayer|anoche)\b/, (m, c) => ({ date: back(c.today, 1), prec: 'day' })],
  [/\b(hoy|esta manana|esta tarde|esta noche|esta madrugada|ahora mismo|hace un rato)\b/, (m, c) => ({ date: c.today, prec: 'day' })],
  [/\b(?:la semana pasada|la pasada semana)\b/, (m, c) => ({ date: back(c.today, 7), prec: 'approx' })],
  [/\besta semana\b/, (m, c) => ({ date: back(c.today, Math.floor(((day(c.today).getDay() + 6) % 7) / 2)), prec: 'approx' })],
  [/\b(?:el mes pasado|el pasado mes)\b/, (m, c) => ago(1, 'mes', true, c.today)],
  [/\b(?:el ano pasado|el pasado ano)\b/, (m, c) => ofYear(Number(c.today.slice(0, 4)) - 1, c.today)],
  [new RegExp(`\\b(?:desde el|el|este|el pasado)\\s+(${DAYS.join('|')})(?:\\s+pasado)?\\b`), (m, c) => {
    const n = (day(c.today).getDay() - DAYS.indexOf(m[1]) + 7) % 7 || 7;
    return { date: back(c.today, n), prec: 'day' };
  }],
  // a los 12 años · con 12 años · cuando tenía 12 años (only with a birth date, and only about this person)
  [new RegExp(`\\b(?:desde los|a los|con|cuando tenia|tenia)\\s+${VAGUE}${NUM}\\s+anos\\b`), (m, c, text) => {
    if (!isDay(c.birth) || /\b(madre|padre|abuel[oa]s?|herman[oa]s?|ti[oa]s?|hij[oa]s?|prim[oa]s?|suegr[oa]s?|marido|mujer|pareja)\b/.test(text.slice(Math.max(0, m.index - 90), m.index).split(/[.;]/).pop())) return null;
    const y = Number(c.birth.slice(0, 4)) + count(m[2]);
    return y <= Number(c.today.slice(0, 4)) ? ofYear(y, c.today) : null;
  }],
  // entre 2010 y 2012 · de 2010 a 2012 · del 2010 al 2012: the year it began (it is said as a year, nothing finer)
  [/\b(?:entre|desde|del?)\s+(?:el\s+)?((?:19|20)\d{2})\s+(?:y|al?|hasta)\s+(?:el\s+)?((?:19|20)\d{2})\b/, (m, c) => (Number(m[1]) <= Number(m[2]) && Number(m[1]) <= Number(c.today.slice(0, 4)) ? ofYear(Number(m[1]), c.today) : null)],
  // en los 90 · en los años ochenta · a finales de los 70: the middle of those ten years (their start or end if said)
  [new RegExp(`\\b(?:(principios|comienzos|mediados|finales)\\s+de\\s+|en\\s+|por\\s+|durante\\s+)(?:los|los anos|la decada de los?)\\s+(?:anos\\s+)?(?:([4-9]0)|(${Object.keys(TENS).filter((t) => t !== 'treinta').join('|')}))\\b(?!\\s+(?:anos|kilos|dias|mg|grados|euros|minutos|y\\b))`), (m, c) => {
    const tens = m[2] ? Number(m[2]) : TENS[m[3]];
    const y = 1900 + tens + (/^(princ|comien)/.test(m[1] || '') ? 1 : /^final/.test(m[1] || '') ? 8 : 5);
    return y <= Number(c.today.slice(0, 4)) ? ofYear(y, c.today) : null;
  }],
  // de pequeño · de niña · de adolescente · de joven (only with a birth date, and only about this person): a year around then
  [/\b(?:de|desde|cuando era|siendo)\s+(?:muy\s+)?(bebe|pequen[oa]|nin[oa]|crio|cria|chic[oa]|chaval|chavala|adolescente|joven|jovencit[oa])\b/, (m, c, text) => {
    if (!isDay(c.birth) || /\b(madre|padre|abuel[oa]s?|herman[oa]s?|ti[oa]s?|hij[oa]s?|prim[oa]s?|suegr[oa]s?|marido|mujer|pareja)\b/.test(text.slice(Math.max(0, m.index - 90), m.index).split(/[.;]/).pop())) return null;
    const age = m[1] === 'bebe' ? 1 : /^(adolesc|chaval)/.test(m[1]) ? 15 : /^joven/.test(m[1]) ? 20 : 7;
    const y = Number(c.birth.slice(0, 4)) + age;
    return y <= Number(c.today.slice(0, 4)) ? ofYear(y, c.today) : null;
  }],
  // en 2015 · desde el 2019 · en el año 2015 (never «de 2000 mg»)
  [/\b(?:en|desde|hacia|sobre|del?|por)\s+(?:el\s+)?(?:ano\s+)?((?:19|20)\d{2})\b(?!\s*(?:mg|ml|g|gr|ui|kcal|mcg|pasos|euros|%|miligramos|mililitros|gramos|microgramos|unidades|calorias|metros|veces|personas))/, (m, c) => (Number(m[1]) <= Number(c.today.slice(0, 4)) ? ofYear(Number(m[1]), c.today) : null)],
  // en el 98 · del 03 · en el año 85 (two figures that can only be a year)
  [/\b(?:(?:en|desde|hacia|sobre|por)\s+el|del|(?:en\s+|desde\s+|del?\s+)?(?:el\s+)?ano)\s+'?(0\d|3[2-9]|[4-9]\d)\b(?!\s*(?:%|por ciento|mg|ml|g|gr|kg|kilos|ui|kcal|mcg|pasos|euros|anos|meses|semanas|dias|horas|minutos|veces|grados|[.,:/-]\d))/, (m, c) => ofYear(fullYear(m[1], c.today), c.today)],
  [/^\s*((?:19|20)\d{2})\s*$/, (m, c) => (Number(m[1]) <= Number(c.today.slice(0, 4)) ? ofYear(Number(m[1]), c.today) : null)],
  [new RegExp(`^\\s*${MONTH}\\s*$`), (m, c) => { const [y, mm] = c.today.split('-').map(Number); const mo = monthOf(m[1]); return ofMonth(mo > mm ? y - 1 : y, mo, c.today); }],
];

// Years said in words, as a speech machine writes them: «dos mil quince», «mil novecientos noventa y ocho». They are put
// in figures and padded with spaces to the same length, so every rule reads them and a match is still quoted as written.
const UNITS = 'un|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve';
const UNDER_100 = `(?:(?:${Object.keys(TENS).join('|')})(?: y (?:${UNITS}))?|${Object.keys(WORDS).filter((w) => w !== 'una').sort((a, b) => b.length - a.length).join('|')})`;
const YEAR_WORDS = new RegExp(`\\b(mil novecientos|dos mil)(?: (${UNDER_100}))?\\b(?! (?:\\w*cientos|quinientos|cien|mil)\\b)`, 'g');
function yearsInFigures(p, spans = []) {
  return p.replace(YEAR_WORDS, (all, base, rest, at) => {
    const y = (base === 'dos mil' ? 2000 : 1900) + (rest ? count(rest) : 0);
    spans.push([at, at + all.length]);
    return String(y).padEnd(all.length, ' ');
  });
}
// «cuando llevo 10 minutos andando», «si llevo un rato de pie»: how long something is done before it hurts.
const EFFORT = /\b(?:cuando|si|siempre que|cada vez que|en cuanto|despues de|tras|al)\s+(?:ya\s+)?(?:llevo|lleva|llevas|llevamos|llevar)\s+[^.;,]{0,22}$/;
const ANNIVERSARY = /\b(?:hoy (?:hace|se cumplen?|cumple|hizo)|hace hoy|(?:se cumplen?|cumple) hoy|tal dia como hoy)\b/;

// What is still to come («el jueves tengo analítica», «el lunes que viene me operan») is not a moment of the past.
const COMING = /\b(?:que viene|proxim[oa]s?|manana (?:tengo|voy|me)|tengo (?:cita|hora|consulta|analitica|medico|revision|prueba|que (?:ir|hacer))|me (?:operan|ven|toca|haran|veran|citaron para|han citado)|voy a|ire al?)\b/;
const SINCE = /\b(?:empez\w+|comenz\w+|aparec\w+|me viene|viene|noto|notado|empece)\s+(?:a\s+\w+\s+)?(?:\w+\s+)?$/;

/**
 * Finds when something happened inside what a person wrote. Returns { date, prec, quote } or null.
 * The moment something began («empezó hace 3 semanas», «desde el lunes») wins over any other; then, the first in the text.
 * Nothing in the future is ever returned.
 */
export function guessWhen(text, { today = todayISO(), birth = '' } = {}) {
  const src = String(text || '').slice(0, 4000);
  const spans = [];   // where a year was said in words: a quote takes all of it
  const p = yearsInFigures(plain(src), spans);
  const whole = (end) => spans.find(([a, b]) => end > a && end < b)?.[1] ?? end;
  let best = null;
  for (const [re, make] of RULES) {
    for (const m of p.matchAll(new RegExp(re.source, 'g'))) {
      if (EFFORT.test(p.slice(Math.max(0, m.index - 24), m.index + m[0].length))) continue;   // how long an effort lasts is not when it began
      const got = make(m, { today, birth }, p);
      if (!got || !isDay(got.date) || got.date > today || got.date < '1900-01-01') continue;
      const start = Math.max(...['.', ';', ',', '\n', ' y '].map((ch) => p.lastIndexOf(ch, m.index))) + 1;
      const rest = p.slice(m.index).search(/[.;,\n]| y /);
      const clause = p.slice(start, rest < 0 ? p.length : m.index + Math.max(rest, m[0].length));
      const began = /^(?:desde|llevo|lleva)\b/.test(m[0]) || /\bdesde $/.test(p.slice(0, m.index)) || SINCE.test(p.slice(0, m.index));
      if (!began && !/^hace\b/.test(m[0]) && COMING.test(clause)) continue;
      // «hoy hace un año»: the «hoy» only says the count is exact; it is not the moment.
      if (/^hoy$/.test(m[0]) && ANNIVERSARY.test(p.slice(Math.max(0, m.index - 22), m.index + 40))) continue;
      const today_ = /^(?:hoy|est[ae]|ahora)\b/.test(m[0]) && /\b(?:peor|mejor|igual|sigo|sigue|encuentro|estoy|todavia|aun)\b/.test(clause);
      const rank = began ? 2 : today_ ? 0 : 1;
      if (best && (rank < best.rank || (rank === best.rank && (m.index > best.at || (m.index === best.at && m[0].length <= best.len))))) continue;
      best = { date: got.date, prec: got.prec, rank, at: m.index, len: m[0].length, quote: src.slice(m.index, whole(m.index + m[0].length)).trim() };
    }
  }
  return best ? { date: best.date, prec: best.prec, quote: best.quote } : null;
}

const MODES = [['', 'Elige cuándo'], ['today', 'Hoy'], ['day', 'Un día concreto'], ['approx', 'Alrededor de un día'], ['month', 'Solo sé el mes'], ['year', 'Solo sé el año'], ['none', 'No lo recuerdo']];

/**
 * A control for a moment of any precision. It never assumes one: until the text or the person says when, nothing is chosen. `watch(text)` reads the moment from what is being written, until the person
 * chooses one by hand. value() gives { date, prec } or null; error() marks and returns the control that needs a look, or null.
 */
export function whenField(id, label, { start = '', birth = '', hint = '', never = false } = {}) {
  const today = todayISO();
  let touched = false;
  const mode = h('select', { id, 'aria-describedby': `${id}-err ${id}-say` }, [...MODES, ...(never ? [['never', 'Nunca']] : [])].map(([v, t]) => h('option', { value: v }, t)));
  const date = h('input', { class: 'input', id: id + '-day', type: 'date', min: '1900-01-01', max: today, 'aria-label': `${label}: día`, 'aria-describedby': `${id}-err` });
  const month = h('select', { id: id + '-month', 'aria-label': `${label}: mes` }, MONTHS.map((m, i) => h('option', { value: String(i + 1) }, m[0].toUpperCase() + m.slice(1))));
  const year = h('input', { class: 'input mono', id: id + '-year', type: 'number', inputmode: 'numeric', min: '1900', max: today.slice(0, 4), 'aria-label': `${label}: año`, 'aria-describedby': `${id}-err` });
  const parts = h('div', { class: 'when-parts' }, date, month, year);
  const err = h('span', { class: 'err-msg', id: id + '-err', role: 'alert', hidden: true });
  const say = h('span', { class: 'hint when-say', id: id + '-say', role: 'status' });

  function value() {
    const m = mode.value;
    if (!m || m === 'none' || m === 'never') return null;
    if (m === 'today') return { date: today, prec: 'day' };
    if (m === 'day' || m === 'approx') return isDay(date.value) && date.value <= today && date.value >= '1900-01-01' ? { date: date.value, prec: m } : null;
    const y = Number(year.value);
    if (!Number.isInteger(y) || y < 1900 || y > Number(today.slice(0, 4))) return null;
    if (m === 'year') return ofYear(y, today);
    return `${y}-${pad(month.value)}-01` > today ? null : ofMonth(y, Number(month.value), today);
  }
  function paint(quote) {
    const m = mode.value;
    date.hidden = m !== 'day' && m !== 'approx';
    month.hidden = m !== 'month';
    year.hidden = m !== 'month' && m !== 'year';
    parts.hidden = date.hidden && year.hidden;
    const v = value();
    say.replaceChildren(...(quote && v
      ? [icon('event'), h('span', null, `Por «${quote}» lo anoto como ${fmtWhen(v.date, v.prec)}. Cámbialo si no es así.`)]
      : [h('span', null, m === 'none' ? 'Se guardará sin fecha de cuándo pasó.' : v && m !== 'today' ? `Se guardará como ${fmtWhen(v.date, v.prec)}.` : hint)]));
    say.hidden = !say.textContent;
  }
  function set(v, quote) {
    if (!v) mode.value = start;
    else {
      mode.value = v.date === today && v.prec === 'day' ? 'today' : v.prec;
      date.value = v.date; month.value = String(Number(v.date.slice(5, 7))); year.value = v.date.slice(0, 4);
    }
    clear();
    paint(quote);
  }
  function clear() { err.hidden = true; for (const el of [mode, date, month, year]) el.removeAttribute('aria-invalid'); }
  mode.addEventListener('change', () => {
    touched = true; clear();
    if (!date.value) date.value = today;
    if (!year.value) { year.value = today.slice(0, 4); month.value = String(Number(today.slice(5, 7))); }
    paint();
  });
  for (const el of [date, month, year]) el.addEventListener('input', () => { touched = true; clear(); paint(); });
  year.value = today.slice(0, 4); month.value = String(Number(today.slice(5, 7)));
  set(null);
  return {
    node: h('div', { class: 'field when', id: id + '-f' }, h('label', { for: id }, label), h('div', { class: 'when-row' }, mode, parts), err, say),
    value, set,
    get touched() { return touched; },
    get mode() { return mode.value; },
    /** What the person chose by hand, to keep it in a draft; null while the control only follows the text. */
    state: () => (touched ? { mode: mode.value, date: date.value, month: month.value, year: year.value } : null),
    restore(s) {
      if (!s || typeof s !== 'object' || ![...mode.options].some((o) => o.value === s.mode)) return;
      touched = true;
      mode.value = s.mode;
      if (isDay(s.date)) date.value = s.date;
      if (/^\d{1,2}$/.test(s.month)) month.value = s.month;
      if (/^\d{4}$/.test(s.year)) year.value = s.year;
      clear(); paint();
    },
    // `since`: the day the text was written, when that was not today («ayer» is counted from it).
    watch(text, since = '') { if (touched) return; const g = guessWhen(text, { birth, ...(isDay(since) && since < today ? { today: since } : {}) }); set(g, g?.quote); },
    error() {
      clear();
      if (['none', 'never', 'today'].includes(mode.value) || value()) return null;
      if (!mode.value) {
        err.textContent = 'Elige cuándo, aunque sea aproximado. También vale «No lo recuerdo».';
        err.hidden = false; mode.setAttribute('aria-invalid', 'true');
        return mode;
      }
      const el = mode.value === 'day' || mode.value === 'approx' ? date : year;
      err.textContent = el === date ? 'Elige un día que no sea futuro.' : `Escribe un año entre 1900 y ${today.slice(0, 4)}, sin pasar de hoy.`;
      err.hidden = false; el.setAttribute('aria-invalid', 'true');
      return el;
    },
  };
}
