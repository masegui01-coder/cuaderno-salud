// How each kind of page reaches the notebook.
//  · The Claude notebook (owner) uses the Supabase connector: no sign-in screen, the owner's own Claude does the work.
//  · The family's page signs each person in with email and password; a new account waits until the owner approves it.

import { h, icon, $, field, setInvalid } from './dom.js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { ownerSource, webSource, projectRef, memberCode } from './backend.js';
import { forgetWriting } from './core.js';

// supabase-js travels with the page (vendor/, the official UMD build of 2.120.1): no third-party CDN runs on the family's page.
const LIB = new URL('../vendor/supabase-2.120.1.js', import.meta.url).href;
const loadLib = () => new Promise((resolve, reject) => {
  if (window.supabase?.createClient) { resolve(window.supabase); return; }
  const s = document.createElement('script');
  s.src = LIB;
  s.onload = () => (window.supabase?.createClient ? resolve(window.supabase) : reject(new Error('supabase-js')));
  s.onerror = () => reject(new Error('supabase-js'));
  document.head.append(s);
});
export const configured = () => /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(SUPABASE_URL) && SUPABASE_KEY.length > 20 && !SUPABASE_KEY.startsWith('TU-');

// ---------- Owner ----------
export async function connectOwner() {
  if ('__TEST_SOURCE' in window) return window.__TEST_SOURCE ? { source: window.__TEST_SOURCE } : { problem: 'nodb' };
  if (!configured()) return { problem: 'noconfig' };
  const mcp = await window.claude.use('mcp').catch(() => null);
  if (!mcp) return { problem: 'nomcp' };
  const source = ownerSource(mcp, projectRef());
  try {
    await source.sql('select count(*)::int as n from public.items');
  } catch (e) {
    if (e?.code === 'not_connected') return { problem: 'nomcp' };
    if (e?.code === 'sql' && /relation .*items|does not exist/i.test(e.message || '')) return { problem: 'noschema' };
    const msg = e?.message || '';
    if (/paused|inactive|restor|unhealthy|coming up|not ready|timeout|timed out|ECONN|503|502/i.test(msg)) return { problem: 'unreachable', detail: msg };
    if (e?.code === 'sql' && /permission denied|unauthori[sz]ed|forbidden|not have (access|permission)|access denied|not a member|project.*not found/i.test(msg)) return { problem: 'noaccess', detail: msg };
    if (e?.code === 'bad_reply') return { problem: 'badreply' };
    return { problem: 'unreachable', detail: e?.message || '' };
  }
  return { source };
}

// ---------- Family ----------
// With one bar of signal a request can hang for minutes without failing, and a form being saved stays locked meanwhile.
// So every request ends: a page or a piece of audio has two and a half minutes, anything else forty-five seconds.
// Trying again is safe, because a retry sends the same document under the same id.
export function patientFetch(url, opts = {}) {
  const big = opts.method === 'POST' && /\/rest\/v1\/blobs/.test(String(url));
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), big ? 150000 : 45000);
  if (opts.signal) { if (opts.signal.aborted) stop.abort(); else opts.signal.addEventListener('abort', () => stop.abort(), { once: true }); }
  return fetch(url, { ...opts, signal: stop.signal }).then(async (r) => {
    // (the timer covers the body too: a reply can stop halfway)
    const body = [101, 204, 205, 304].includes(r.status) ? null : await r.arrayBuffer();
    return new Response(body, { status: r.status, statusText: r.statusText, headers: r.headers });
  }).finally(() => clearTimeout(timer));
}
let sb = null;
async function client() {
  if (sb) return sb;
  if (window.__SUPABASE) return (sb = window.__SUPABASE);   // tests
  const { createClient } = await loadLib();
  sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }, global: { fetch: patientFetch } });
  return sb;
}

export async function signOut() {
  await forgetWriting();   // nothing of this account stays on the device once it has left
  try { await (await client()).auth.signOut(); } catch { /* already out */ }
  try { localStorage.setItem('csf.out', String(Date.now())); } catch { /* private mode */ }   // other tabs leave too
  location.reload();
}

/** Resolves once the person is signed in and approved, with the data source and who they are. */
export async function connectWeb(show) {
  if ('__TEST_SOURCE' in window && !window.__SUPABASE) return window.__TEST_SOURCE ? { source: window.__TEST_SOURCE, me: { name: 'Prueba', email: '' } } : { problem: 'nodb' };
  if (!configured() && !window.__SUPABASE) return { problem: 'noconfig' };
  let api;
  try { api = await client(); } catch { return { problem: 'unreachable' }; }
  for (;;) {
    let session = null;
    try { session = (await api.auth.getSession()).data?.session || null; } catch { /* treated as signed out */ }
    if (!session) { await signInScreen(api, show); continue; }
    const me = await memberRow(api, session.user);
    if (me.status === 'aprobado') { current = { api, user: session.user }; return { source: webSource(api), me }; }
    if (me.status === 'error') { await offlineScreen(show); continue; }
    await waitScreen(api, show, me, session.user);
  }
}

// A database that does not answer (no internet, or a free project paused after a week without use) is said as such:
// never as «pendiente de aprobación».
async function memberRow(api, user) {
  let res;
  try { res = await api.from('members').select('status, name, email').eq('user_id', user.id).maybeSingle(); } catch { res = { error: true }; }
  if (res?.error) return { status: 'error', name: user.user_metadata?.name || '', email: user.email || '' };
  const data = res?.data;
  return { status: data?.status || 'pendiente', name: data?.name || user.user_metadata?.name || '', email: data?.email || user.email || '', id: user.id };
}

/** While the page is open: is this person still allowed in? 'aprobado', 'pendiente', 'rechazado' or 'error'. */
let current = null;
export async function checkAccess() {
  if (!current) return 'aprobado';
  return (await memberRow(current.api, current.user)).status;
}

function offlineScreen(show) {
  return new Promise((done) => {
    show(h('section', { class: 'view welcome anim auth' },
      h('h1', { class: 't-display', tabindex: '-1' }, 'No se puede conectar'),
      h('div', { class: 'notice err', role: 'alert' }, icon('cloud_off'), h('div', null,
        'El cuaderno no responde ahora mismo. Comprueba internet; si tienes conexión, puede que la base de datos esté en pausa por no usarse en unos días: avisa a quien gestiona el cuaderno. Lo guardado sigue a salvo.')),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn filled', id: 'offline-retry', onclick: () => { clearTimeout(t); done(); } }, icon('refresh'), 'Volver a intentarlo'))));
    const t = setTimeout(done, 30000);
  });
}

const AUTH_ERRORS = [
  [/invalid login|invalid credentials/i, 'El correo o la contraseña no son correctos.'],
  [/already registered|already exists/i, 'Ese correo ya tiene cuenta. Entra con tu contraseña.'],
  [/not confirmed/i, 'Esta cuenta aún no está confirmada. Avisa a quien gestiona el cuaderno.'],
  [/password.*(short|least|characters)/i, 'La contraseña tiene que tener al menos 8 caracteres.'],
  [/rate|too many/i, 'Demasiados intentos seguidos. Espera un minuto y vuelve a probar.'],
  [/fetch|network|failed/i, 'No hay conexión. Comprueba internet y vuelve a probar.'],
];
const authCopy = (e) => AUTH_ERRORS.find(([re]) => re.test(e?.message || ''))?.[1] || 'No se ha podido. Vuelve a intentarlo en un momento.';

// The account is made by a function on the project (supabase/functions/alta): no confirmation e-mail is involved,
// and it stays pending until it is approved from the Claude notebook.
const SIGNUP_ERRORS = { exists: 'already registered', password: 'password too short', rate: 'too many', invalid: 'invalid data' };
async function createAccount(api, body) {
  const { error } = await api.functions.invoke('alta', { body });
  if (!error) return;
  const why = await error.context?.json?.().then((r) => r?.error, () => '');
  throw new Error(SIGNUP_ERRORS[why] || (error.name === 'FunctionsFetchError' ? 'failed to fetch' : 'unavailable'));
}

function signInScreen(api, show) {
  return new Promise((done) => {
    let mode = 'in';
    const box = h('div');
    const paint = () => {
      const making = mode === 'up';
      const err = h('p', { class: 'auth-err', id: 'auth-err', role: 'alert' });
      const form = h('form', { class: 'card stack', id: 'auth-form', novalidate: true, onsubmit: async (e) => {
        e.preventDefault();
        const name = making ? $('auth-name').value.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim().replace(/\s+/g, ' ') : '';
        const email = $('auth-email').value.trim();
        const password = $('auth-pass').value;
        // Every field says what is wrong with it at once; focus goes to the first.
        const bad = [
          making && setInvalid('auth-name', !name ? 'Escribe tu nombre, para que sepan quién eres.'
            : !/^[A-Za-zÀ-ÖØ-öø-ÿĀ-ž' .-]+$/.test(name.normalize('NFKC')) ? 'Usa solo letras, espacios y guiones (por ejemplo, «Tía Rosa»).'
            : /claude|cuaderno/i.test(name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')) ? 'Pon tu nombre de pila (sin «Claude» ni «cuaderno»).' : ''),
          setInvalid('auth-email', /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? '' : 'Escribe un correo válido.'),
          setInvalid('auth-pass', making ? (password.length >= 8 ? '' : 'Elige una contraseña más larga.') : (password ? '' : 'Escribe tu contraseña.')),
        ].some(Boolean);
        if (bad) { form.querySelector('[aria-invalid="true"]')?.focus(); return; }
        const btn = $('auth-go');
        if (btn.getAttribute('aria-disabled') === 'true') return;
        btn.setAttribute('aria-disabled', 'true');
        err.textContent = '';
        try {
          if (making) await createAccount(api, { name, email, password });
          const res = await api.auth.signInWithPassword({ email, password });
          if (res.error) throw res.error;
          done();
        } catch (x) { err.textContent = authCopy(x); } finally { btn.removeAttribute('aria-disabled'); }
      } },
        h('div', { class: 'seg auth-seg', role: 'group', 'aria-label': 'Qué quieres hacer' },
          h('button', { type: 'button', class: 'seg-btn', 'aria-pressed': String(!making), onclick: () => { mode = 'in'; paint(); $('auth-email').focus(); } }, !making ? icon('check') : null, 'Entrar'),
          h('button', { type: 'button', class: 'seg-btn', 'aria-pressed': String(making), onclick: () => { mode = 'up'; paint(); $('auth-name').focus(); } }, making ? icon('check') : null, 'Crear cuenta')),
        making ? field('auth-name', 'Tu nombre', h('input', { class: 'input', id: 'auth-name', type: 'text', maxlength: '80', autocomplete: 'name', 'aria-required': 'true' })) : null,
        field('auth-email', 'Correo', h('input', { class: 'input', id: 'auth-email', 'data-autofocus': '', type: 'email', autocomplete: 'email', inputmode: 'email', 'aria-required': 'true' })),
        field('auth-pass', 'Contraseña', h('input', { class: 'input', id: 'auth-pass', type: 'password', minlength: '8', autocomplete: making ? 'new-password' : 'current-password', 'aria-required': 'true' }),
          { hint: making ? 'Al menos 8 caracteres.' : 'Si la has olvidado, pide a quien gestiona el cuaderno que te la cambie.' }),
        err,
        h('div', null, h('button', { type: 'submit', class: 'btn filled', id: 'auth-go' }, icon(making ? 'person_add' : 'login'), making ? 'Crear cuenta' : 'Entrar')),
        making ? h('p', { class: 't-small muted' }, 'Al crearla, tu cuenta queda pendiente hasta que quien gestiona el cuaderno la apruebe.') : null);
      box.replaceChildren(form);
    };
    paint();
    show(h('section', { class: 'view welcome anim auth' },
      h('h1', { class: 't-display' }, 'Cuaderno de salud familiar'),
      h('p', { class: 'prose muted' }, 'El historial de salud de la familia, privado y fechado. Entra con tu cuenta o crea una; nada de lo que se anota se borra.'),
      box));
  });
}

function waitScreen(api, show, me, user) {
  return new Promise((done) => {
    const rejected = me.status === 'rechazado';
    const code = memberCode(user.id);
    show(h('section', { class: 'view welcome anim auth' },
      h('h1', { class: 't-display', tabindex: '-1' }, rejected ? 'Sin acceso' : `Hola${me.name ? ', ' + me.name : ''}`),
      h('div', { class: 'notice' + (rejected ? ' err' : ''), role: 'status' }, icon(rejected ? 'block' : 'hourglass_top'), h('div', null,
        rejected
          ? 'Tu cuenta no tiene acceso a este cuaderno. Si crees que es un error, habla con quien lo gestiona.'
          : 'Tu cuenta está pendiente de aprobación. En cuanto te aprueben podrás entrar: esta página se actualiza sola.')),
      rejected ? null : h('div', { class: 'card code-card' },
        h('span', { class: 't-small muted', id: 'code-label' }, 'Tu código'),
        h('strong', { class: 'member-code', id: 'my-code', 'aria-describedby': 'code-label' }, code),
        h('p', { class: 't-small' }, 'Díselo a quien gestiona el cuaderno (por teléfono o por el grupo). Así sabe que la cuenta es tuya antes de aprobarla.')),
      h('p', { class: 't-small muted' }, `Has entrado como ${me.email || user.email || ''}.`),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn tonal', id: 'auth-out', onclick: async () => { clearInterval(t); await forgetWriting(); await api.auth.signOut().catch(() => {}); done(); } }, icon('logout'), 'Salir'))));
    const t = setInterval(async () => {
      const now = await memberRow(api, user);
      if (now.status !== me.status && now.status !== 'error') { clearInterval(t); done(); }
    }, rejected ? 60000 : 15000);
  });
}
