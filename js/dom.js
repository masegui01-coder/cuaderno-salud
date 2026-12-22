// Small DOM and formatting helpers. Everything that comes from the database, a file
// or Claude is inserted as text nodes, never as markup.

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.setAttribute('style', v);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'required' || k === 'multiple' || k === 'open') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, kids);
  return el;
}

function append(el, kids) {
  for (const kid of kids) {
    if (kid == null || kid === false) continue;
    if (Array.isArray(kid)) append(el, kid);
    else el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
}

export const icon = (name, cls) => h('span', { class: 'ms' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', 'data-i': name }, name);

export const $ = (id) => document.getElementById(id);

// ---------- Dates ----------
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const pad = (n) => String(n).padStart(2, '0');

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function nowLocalInput() {
  const d = new Date();
  return `${todayISO()}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Parses 'YYYY-MM-DD', 'YYYY-MM-DDTHH:mm' or a full ISO stamp into a local Date. */
function toDate(v) {
  if (!v || typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(v);
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0)) : new Date(v);
  if (isNaN(d)) return null;
  const iso = !m && /^(\d{4})-(\d{2})-(\d{2})T/.exec(v);
  if (iso) { const c = new Date(+iso[1], +iso[2] - 1, +iso[3]); if (c.getMonth() !== +iso[2] - 1 || c.getDate() !== +iso[3]) return null; }
  // An impossible day such as 2026-13-45 is no date, rather than one some months later.
  if (m && (d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3] || +(m[4] || 0) > 23 || +(m[5] || 0) > 59)) return null;
  return d;
}

/** True for a real calendar day written as YYYY-MM-DD. */
export const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !!toDate(v);
/** A stamp written by the app: a real moment, and not more than a day ahead of this device's clock. */
export const isStamp = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) && !!toDate(v) && Date.parse(v) < Date.now() + 864e5;
/** True for a real day, with or without a time: YYYY-MM-DD or YYYY-MM-DDTHH:mm. */
export const isWhen = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(v) && !!toDate(v);

export function fmtDate(v) {
  const d = toDate(v);
  return d ? `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` : 'Sin fecha';
}

export function fmtDateTime(v) {
  const d = toDate(v);
  return d ? `${fmtDate(v)}, ${pad(d.getHours())}:${pad(d.getMinutes())}` : 'Sin fecha';
}

export function dayParts(v) {
  const d = toDate(v);
  return d ? { day: pad(d.getDate()), month: MONTHS[d.getMonth()], year: d.getFullYear() } : { day: '--', month: '', year: '' };
}

export function relDay(v) {
  const d = toDate(v);
  if (!d) return '';
  const a = new Date(); a.setHours(0, 0, 0, 0);
  const b = new Date(d); b.setHours(0, 0, 0, 0);
  const n = Math.round((a - b) / 864e5);
  if (n === 0) return 'hoy';
  if (n === 1) return 'ayer';
  if (n > 1 && n < 31) return `hace ${n} días`;
  if (n >= 31 && n < 365) { const m = Math.round(n / 30.4); return m === 1 ? 'hace 1 mes' : `hace ${m} meses`; }
  if (n >= 365) { const y = Math.floor(n / 365); return y === 1 ? 'hace 1 año' : `hace ${y} años`; }
  return fmtDate(v);
}

export function ageFrom(birth) {
  const d = toDate(birth);
  if (!d) return null;
  const n = new Date();
  let a = n.getFullYear() - d.getFullYear();
  if (n.getMonth() < d.getMonth() || (n.getMonth() === d.getMonth() && n.getDate() < d.getDate())) a--;
  return a >= 0 && a < 130 ? a : null;
}

export const num = (v) => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

export const fmtNum = (n) => (n == null ? '' : String(Math.round(n * 10) / 10).replace('.', ','));

export const initials = (name) => (String(name || '?').trim()[0] || '?').toUpperCase();

export function fmtBytes(n) {
  return n > 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

// ---------- Form fields ----------
/** A labelled field whose error line is announced when it appears and is tied to the control. */
export function field(id, label, control, opts = {}) {
  const input = control.matches?.('input, textarea, select') ? control : control.querySelector('input, textarea, select');
  const ids = [id + '-err'];
  if (opts.hint) ids.push(id + '-hint');
  input?.setAttribute('aria-describedby', ids.join(' '));
  return h('div', { class: 'field' + (opts.cls ? ' ' + opts.cls : ''), id: id + '-f', style: opts.style },
    h('label', { for: id }, label), control,
    h('span', { class: 'err-msg', id: id + '-err', role: 'alert', hidden: true }),
    opts.hint && h('span', { class: 'hint', id: id + '-hint' }, opts.hint));
}

/** Shows (or, with an empty message, clears) the error of a field built with field(). */
export function setInvalid(id, message) {
  const input = $(id), err = $(id + '-err');
  if (!input || !err) return !!message;
  $(id + '-f')?.classList.toggle('bad', !!message);
  if (message) { input.setAttribute('aria-invalid', 'true'); err.hidden = false; err.textContent = message; }
  else { input.removeAttribute('aria-invalid'); err.hidden = true; err.textContent = ''; }
  return !!message;
}

// ---------- Focus ----------
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
const focusables = (box) => [...box.querySelectorAll(FOCUSABLE)].filter((el) => !el.closest('[hidden]'));
export const focusKey = (el) => (el && el !== document.body ? { id: el.id || '', fk: el.dataset?.fk || '' } : null);
export function focusByKey(key, root = document) {
  if (!key) return null;
  let el = null;
  if (key.id) el = document.getElementById(key.id);
  if (!el && key.fk) el = root.querySelector(`[data-fk="${CSS.escape(key.fk)}"]`);
  return el && root.contains(el) && !el.disabled && !el.closest('[hidden]') ? el : null;
}

/** Rebuilds part of the page without dropping keyboard focus (or the caret) that was inside it. */
export function keepFocus(box, rebuild, fallback) {
  const a = document.activeElement;
  if (!a || a === box || !box.contains(a)) { rebuild(); return; }
  const key = focusKey(a);
  const index = focusables(box).indexOf(a);
  let caret = null;
  try { if (a.selectionStart != null) caret = [a.selectionStart, a.selectionEnd]; } catch { /* not a text control */ }
  rebuild();
  let next = focusByKey(key, box);
  if (!next) { const now = focusables(box); next = now[Math.min(Math.max(index, 0), now.length - 1)] || null; }
  if (!next) { (fallback || box).focus?.({ preventScroll: true }); return; }
  next.focus({ preventScroll: true });
  if (caret) { try { next.setSelectionRange(caret[0], caret[1]); } catch { /* not a text control */ } }
}

// ---------- Feedback ----------
let snackTimer;
let snackMs = 0;

/** The message sits above whatever is in front: inside the topmost open dialog when there is one. */
export function placeSnack() {
  const el = $('snack');
  if (!el) return;
  const open = [...document.querySelectorAll('dialog[open]')];
  const host = open[open.length - 1] || document.body;
  // Inside a dialog it takes its own line above the dialog's buttons, so it covers nothing.
  const before = host === document.body ? null : host.querySelector(':scope > .guard');
  if (el.parentNode !== host || (before && el.nextSibling !== before)) host.insertBefore(el, before);
}

function armSnack(ms) {
  const el = $('snack');
  clearTimeout(snackTimer);
  snackMs = ms;
  snackTimer = setTimeout(() => { el.hidden = true; }, ms);
}

export function hideSnack() {
  const el = $('snack');
  if (el) el.hidden = true;
}

export function snackbar(text, action) {
  const el = $('snack');
  placeSnack();
  el.replaceChildren(h('span', null, text));
  if (action) {
    el.append(h('button', { type: 'button', class: 'btn', onclick: () => {
      const had = el.contains(document.activeElement);
      el.hidden = true;
      // Focus never falls to <body> with the message: it goes to what the action brought back, or to the content.
      Promise.resolve(action.run()).finally(() => {
        if (!had) return;
        setTimeout(() => (document.querySelector(action.focus || '#contenido') || $('contenido')).focus({ preventScroll: !action.focus }), 120);
      });
    } }, action.label));
  }
  if (!el.dataset.wired) {
    el.dataset.wired = '1';
    // It never disappears from under a pointer or while its button has focus.
    for (const type of ['pointerenter', 'focusin']) el.addEventListener(type, () => clearTimeout(snackTimer));
    for (const type of ['pointerleave', 'focusout']) el.addEventListener(type, () => armSnack(Math.max(3000, snackMs / 2)));
  }
  el.hidden = false;
  armSnack(action ? 12000 : 6000);
}

export function installRipple() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.addEventListener('pointerdown', (e) => {
    const host = e.target.closest?.('.btn, .fab, .person, .filter, .option, .chip-btn, .icon-btn, .tl-item, .nav-pill');
    if (!host) return;
    const r = host.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 2.2;
    const dot = h('span', { class: 'rip', style: `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px` });
    host.append(dot);
    dot.addEventListener('animationend', () => dot.remove());
  });
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
