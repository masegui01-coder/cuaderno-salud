// How each kind of page reaches the notebook.
//  · The Claude notebook (owner) uses the Supabase connector: no sign-in screen, the owner's own Claude does the work.
//  · The family's page signs each person in with email and password; a new account waits until the owner approves it.

import { h, icon, $, field, setInvalid } from './dom.js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { ownerSource, webSource, projectRef, memberCode, approvalCode } from './backend.js';
import { forgetWriting, sess } from './core.js';
import { limitNote } from './views.js';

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
    await source.people();   // (a database from before each notebook had an owner needs schema.sql again)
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
  sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'pkce' }, global: { fetch: patientFetch } });
  return sb;
}

export async function signOut() {
  await forgetWriting();   // nothing of this account stays on the device once it has left
  try { await (await client()).auth.signOut({ scope: 'local' }); } catch { /* already out */ }
  try { localStorage.setItem('csf.out', String(Date.now())); } catch { /* private mode */ }   // other tabs leave too
  location.reload();
}

/** Resolves once the person is signed in and approved, with the data source and who they are. */
export async function connectWeb(show) {
  if ('__TEST_SOURCE' in window && !window.__SUPABASE) return window.__TEST_SOURCE ? { source: window.__TEST_SOURCE, me: { name: 'Prueba', email: '' } } : { problem: 'nodb' };
  if (!configured() && !window.__SUPABASE) return { problem: 'noconfig' };
  googleOn().catch(() => {});   // asked at once, so the answer is there when the sign-in screen is drawn
  let api;
  try { api = await client(); } catch { return { problem: 'unreachable' }; }
  let ended = !!sess.get('ended'); sess.del('ended');   // the session was closed from elsewhere (Google came to the account, or it was signed out of everywhere)
  let said = await backFromGoogle(api, show);   // what went wrong at Google, if anything: said once, on the sign-in screen
  for (;;) {
    let session = null;
    try { session = (await api.auth.getSession()).data?.session || null; } catch { /* treated as signed out */ }
    if (!session) { const say = said; said = ''; const was = ended; ended = false; await signInScreen(api, show, say, was); continue; }
    said = '';
    const [me, old] = await Promise.all([memberRow(api, session.user), oldRules(api)]);
    if (old) return { problem: 'oldrules' };
    if (me.status === 'out') { ended = true; await api.auth.signOut({ scope: 'local' }).catch(() => {}); continue; }
    if (me.status === 'aprobado') { current = { api, user: session.user }; return { source: webSource(api), me }; }
    if (me.status === 'error') { await offlineScreen(show); continue; }
    await waitScreen(api, show, me, session.user);
  }
}

// ---------- Google ----------
// One tap instead of a new password. Google confirms the e-mail; the account is as pending as any other until the owner
// approves it, and someone who already had an account with that e-mail enters the same one.
// The button shows itself only once Google is turned on in the Supabase project: nobody meets a button that fails.
const GOOGLE_KNOWN = 'csf.google';
let googleAsk = null;
function googleOn(fresh = false) {
  if (window.__SUPABASE) return Promise.resolve(!!window.__SUPABASE.google);   // tests
  if (googleAsk && !fresh) return googleAsk;
  const asked = patientFetch(SUPABASE_URL.replace(/\/$/, '') + '/auth/v1/settings', { headers: { apikey: SUPABASE_KEY }, cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('settings')))).then((x) => {
      const on = x?.external?.google === true;
      try { localStorage.setItem(GOOGLE_KNOWN, on ? '1' : '0'); } catch { /* private mode */ }
      return on;
    });
  asked.catch(() => { if (googleAsk === asked) googleAsk = null; });   // a failure is not remembered: it is asked again
  return (googleAsk = asked);
}
/** Whether Google was on the last time: true, false, or null when it has never been known on this device. */
const googleKnown = () => { try { const v = localStorage.getItem(GOOGLE_KNOWN); return v == null ? null : v === '1'; } catch { return null; } };
// Google refuses to sign anyone in inside the small browser of Facebook, Instagram, LinkedIn and the like.
const insideApp = () => {
  const ua = navigator.userAgent;
  if (/FBAN|FBAV|FB_IAB|Instagram|Barcelona|LinkedInApp|\bLine\/|; wv\)|MicroMessenger|TikTok|musical_ly|Snapchat|Pinterest|Twitter/i.test(ua)) return true;
  // On iPhone every real browser says «Safari/»; the page installed on the home screen does not, and it is not one of these.
  return /iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua) && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches;
};
// The way back needs something kept in this browser: without storage it could never finish.
const canStore = () => { try { localStorage.setItem('csf.try', '1'); localStorage.removeItem('csf.try'); return true; } catch { return false; } };
const within = (ms, promise) => { let t; return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new Error('network timeout')), ms); })]).finally(() => clearTimeout(t)); };

const GOOGLE_ERRORS = [
  [/signup.?_?disabled|signups not allowed/i, 'Ahora mismo no se admiten cuentas nuevas con Google. Usa tu correo o avisa a quien gestiona el cuaderno.'],
  [/banned/i, 'Esta cuenta no puede entrar. Habla con quien gestiona el cuaderno.'],
  [/verifier|flow.?state|pkce/i, 'La vuelta desde Google no se ha podido completar en este navegador. Prueba otra vez; si se repite, abre el enlace en Chrome o Safari, o usa tu correo.'],
  [/fetch|network|abort|timeout/i, 'Google te ha reconocido, pero la conexión ha fallado al volver. Pulsa otra vez «Continuar con Google».'],
  [/access_denied|cancel/i, 'No has terminado de entrar con Google. Puedes volver a intentarlo o usar tu correo.'],
];
/** Coming back from Google: the address carries a one-use code (or an error). It is used and taken off the address. */
async function backFromGoogle(api, show) {
  const q = new URLSearchParams(location.search);
  const f = new URLSearchParams(/(^#|&)error/.test(location.hash) ? location.hash.slice(1) : '');
  const code = q.get('code'), wrong = ['error_code', 'error', 'error_description'].map((k) => q.get(k) || f.get(k)).filter(Boolean).join(' ');
  if (!code && !wrong) return '';
  const before = sess.get('back'); sess.del('back');   // the section the person was going to
  history.replaceState(history.state, '', location.pathname + (f.get('error') ? '' : location.hash || (/^#[a-z]+$/.test(before || '') ? before : '')));
  const copy = (e) => GOOGLE_ERRORS.find(([re]) => re.test(e || ''))?.[1] || 'No se ha podido entrar con Google. Vuelve a pulsar «Continuar con Google» o usa tu correo.';
  if (!code) return copy(wrong);
  const slow = setTimeout(() => show(h('section', { class: 'view welcome auth' }, h('h1', { class: 't-display' }, 'Un momento'), h('p', { class: 'prose muted', role: 'status' }, 'Terminando de entrar con Google…'))), 1200);
  try {
    const { error } = await within(15000, api.auth.exchangeCodeForSession(code));
    return error ? copy(`${error.code || ''} ${error.name || ''} ${error.message || ''}`) : '';
  } catch (e) { return copy(`${e?.name || ''} ${e?.message || ''}`); } finally { clearTimeout(slow); }
}

const SVG = 'http://www.w3.org/2000/svg';
function googleMark() {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 48 48', width: '20', height: '20', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
  for (const [fill, d] of [
    ['#EA4335', 'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z'],
    ['#4285F4', 'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z'],
    ['#FBBC05', 'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z'],
    ['#34A853', 'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z'],
  ]) { const path = document.createElementNS(SVG, 'path'); path.setAttribute('fill', fill); path.setAttribute('d', d); svg.append(path); }
  return svg;
}
function googleBlock(api, say) {
  const wrong = h('p', { class: 'auth-err', id: 'google-err', role: 'alert' }, say);
  const err = (t) => { wrong.textContent = t; };
  const or = h('div', { class: 'or' }, h('span', null, 'o con tu correo'));
  if (insideApp()) {
    const copy = h('button', { type: 'button', class: 'btn tonal small', id: 'google-copy', onclick: async () => {
      try { await navigator.clipboard.writeText(location.origin + location.pathname); copy.textContent = 'Enlace copiado'; } catch { err('No se ha podido copiar. Usa el menú de esta ventana.'); }
    } }, 'Copiar el enlace');
    return [h('p', { class: 't-small', id: 'google-inside' }, 'Para entrar con Google, abre este enlace en Chrome o Safari: en el menú de esta ventana, «Abrir en el navegador».'), h('div', null, copy), wrong, or];
  }
  const label = h('span', { class: 'lbl' }, 'Continuar con Google');
  const free = () => { btn.removeAttribute('aria-disabled'); label.textContent = 'Continuar con Google'; };
  const btn = h('button', { type: 'button', class: 'btn google', id: 'auth-google', 'aria-describedby': 'google-hint', 'data-autofocus': say ? '' : null, onclick: async () => {
    if (btn.getAttribute('aria-disabled') === 'true') return;
    err('');
    if (!canStore()) { err('Este navegador tiene bloqueado el guardado de datos, y sin él Google no puede terminar. Usa tu correo, o abre el enlace en otro navegador sin modo privado.'); return; }
    btn.setAttribute('aria-disabled', 'true'); label.textContent = 'Abriendo Google…';
    // Coming back with the browser's «atrás» finds the page as it was left: the button is freed.
    window.addEventListener('pageshow', (e) => { if (e.persisted) free(); }, { once: true });
    try {
      // Leaving without a connection would end on the browser's own error page: it is checked before leaving.
      if (!navigator.onLine) throw new Error('network');
      if (!(await within(10000, googleOn(true)))) throw new Error('google off');
      if (/^#[a-z]+$/.test(location.hash)) sess.set('back', location.hash);
      // (always asks which account: a phone or a tablet at home is often shared)
      const { error } = await api.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } });
      if (error) throw error;
      setTimeout(free, 15000);   // still here: it did not open
    } catch (e) { free(); err(/google off/.test(e?.message) ? 'Entrar con Google está desactivado ahora mismo. Usa tu correo.' : authCopy(/settings/.test(e?.message) ? new Error('network') : e)); }
  } }, googleMark(), label);
  return [btn, wrong,
    h('p', { class: 't-small muted', id: 'google-hint' }, 'Sin contraseña nueva. La primera vez crea tu cuenta, que queda pendiente hasta que quien gestiona el cuaderno la apruebe.'),
    or];
}

// A database that does not answer (no internet, or a free project paused after a week without use) is said as such:
// never as «pendiente de aprobación».
async function memberRow(api, user) {
  let res;
  try { res = await api.from('members').select('status, name, email, seed').eq('user_id', user.id).maybeSingle(); } catch { res = { error: true }; }
  if (res?.error) return { status: 'error', name: user.user_metadata?.name || '', email: user.email || '' };
  const data = res?.data;
  if (!data) {
    // No row: the account was closed on the server (its session no longer exists), or this really is a hiccup.
    const { error } = await Promise.resolve(api.auth.getUser?.()).then((x) => x || {}, () => ({}));
    if (error && (error.status === 401 || error.status === 403 || /session/i.test(`${error.code || ''} ${error.name || ''}`))) return { status: 'out', name: '', email: '' };
    if (error) return { status: 'error', name: user.user_metadata?.name || '', email: user.email || '' };
  }
  return { status: data?.status || 'pendiente', nameless: !!data && !data.name, name: data?.name || user.user_metadata?.name || '', email: data?.email || user.email || '', id: user.id, seed: data?.seed || '' };
}

/** A database from before each notebook had an owner shows them all to everyone: this page, which says otherwise, does not open over it. */
async function oldRules(api) {
  const res = await Promise.resolve(api.rpc('notebook_people')).catch(() => null);
  return !!res?.error && (/PGRST202|42883/.test(res.error.code || '') || /does not exist|could not find the function/i.test(res.error.message || ''));
}

/** While the page is open: is this person still allowed in? 'aprobado', 'pendiente', 'rechazado', 'out' (its session was closed) or 'error'. */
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

async function signInScreen(api, show, say = '', ended = false) {
  // Usually the answer is already here and the form does not jump. On a slow line the form comes first and the button when it is known.
  const again = async () => { for (let k = 0; ; k++) { try { return await googleOn(); } catch (e) { if (k > 3) throw e; await new Promise((r) => setTimeout(r, 2000 * (k + 1))); } } };
  const asking = again().catch(() => googleKnown());
  let google = await Promise.race([asking, new Promise((r) => setTimeout(r, googleKnown() == null ? 1500 : 300, googleKnown()))]);
  return new Promise((done) => {
    let mode = 'in';
    const box = h('div');
    const top = h('div', { class: 'stack auth-google', hidden: true });
    const paintGoogle = () => { top.replaceChildren(...(google ? googleBlock(api, say) : [])); top.hidden = !google; };
asking.then((on) => {
      if (!!on === !!google) { google = !!on; return; }
      google = !!on; paintGoogle();   // (added above the form: what is written there and the focus stay as they are)
      const hint = $('auth-pass-hint'); if (hint && mode === 'in') hint.textContent = passHint();
    });
    const passHint = () => (google && !insideApp() ? 'Si la has olvidado y el correo es de Google, entra con el botón de Google. Si no, pide' : 'Si la has olvidado, pide') + ' a quien gestiona el cuaderno que te la cambie.';
    const paint = () => {
      const making = mode === 'up';
      const err = h('p', { class: 'auth-err', id: 'auth-err', role: 'alert' });
      const form = h('form', { class: 'stack', id: 'auth-form', novalidate: true, onsubmit: async (e) => {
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
        } catch (x) { err.textContent = authCopy(x) + (google && !insideApp() && /already/i.test(x?.message || '') ? ' Si la creaste con Google, usa el botón de Google.' : '') + (google && !insideApp() && /invalid (login|credentials)/i.test(x?.message || '') ? ' Si alguna vez entraste con Google, usa el botón de Google.' : ''); } finally { btn.removeAttribute('aria-disabled'); }
      } },
        h('div', { class: 'seg auth-seg', role: 'group', 'aria-label': 'Qué quieres hacer' },
          h('button', { type: 'button', class: 'seg-btn', 'aria-pressed': String(!making), onclick: () => { mode = 'in'; paint(); $('auth-email').focus(); } }, !making ? icon('check') : null, 'Entrar'),
          h('button', { type: 'button', class: 'seg-btn', 'aria-pressed': String(making), onclick: () => { mode = 'up'; paint(); $('auth-name').focus(); } }, making ? icon('check') : null, 'Crear cuenta')),
        making ? field('auth-name', 'Tu nombre', h('input', { class: 'input', id: 'auth-name', type: 'text', maxlength: '80', autocomplete: 'name', 'aria-required': 'true' })) : null,
        field('auth-email', 'Correo', h('input', { class: 'input', id: 'auth-email', 'data-autofocus': google === false ? '' : null, type: 'email', autocomplete: 'email', inputmode: 'email', 'aria-required': 'true' })),
        field('auth-pass', 'Contraseña', h('input', { class: 'input', id: 'auth-pass', type: 'password', minlength: '8', autocomplete: making ? 'new-password' : 'current-password', 'aria-required': 'true' }),
          { hint: making ? 'Al menos 8 caracteres.' : passHint() }),
        err,
        h('div', null, h('button', { type: 'submit', class: 'btn filled', id: 'auth-go' }, icon(making ? 'person_add' : 'login'), making ? 'Crear cuenta' : 'Entrar')),
        making ? h('p', { class: 't-small muted' }, 'Al crearla, tu cuenta queda pendiente hasta que quien gestiona el cuaderno la apruebe.') : null);
      box.replaceChildren(form);
    };
    paint(); paintGoogle();
    show(h('section', { class: 'view welcome anim auth' },
      h('h1', { class: 't-display' }, 'Cuaderno de salud familiar'),
      h('p', { class: 'prose muted' }, 'Tu historial de salud, privado y fechado. Entra con tu cuenta o crea una: tu cuaderno lo ven solo las personas con quienes tú lo compartes.'),
      ended && !say ? h('div', { class: 'notice', id: 'auth-ended', role: 'status' }, icon('logout'), h('div', null, 'Se ha cerrado tu sesión en este dispositivo. Lo que guardaste sigue ahí. Si tu cuenta se ha unido a Google, entra con «Continuar con Google»: la contraseña ya no sirve. Si no has sido tú, avisa a quien gestiona el cuaderno.')) : null,
      limitNote(),
      h('div', { class: 'card stack auth-card' }, top, box)));
  });
}

/** Google's name could not be shown to others (it had figures, emoji…): the person writes one, once. */
export function nameForm(api, then) {
  const err = h('p', { class: 'auth-err', role: 'alert' });
  return h('form', { class: 'card stack', id: 'name-form', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const name = $('my-name').value.trim().replace(/\s+/g, ' ');
    if (setInvalid('my-name', /^[A-Za-zÀ-ÖØ-öø-ÿĀ-ž' .-]+$/.test(name) ? '' : 'Escribe tu nombre, solo con letras.')) { $('my-name').focus(); return; }
    err.textContent = '';
    const { data, error } = await Promise.resolve(api.rpc('my_name', { p_name: name })).catch(() => ({ error: true }));
    const saved = Array.isArray(data) ? data[0]?.my_name : data;
    if (error || !saved) { err.textContent = error ? 'No se ha podido guardar. Comprueba la conexión y vuelve a intentarlo.' : 'Ese nombre no se puede usar. Pon tu nombre de pila.'; return; }
    then(saved);
  } },
    field('my-name', '¿Cómo te llamas?', h('input', { class: 'input', id: 'my-name', type: 'text', maxlength: '80', autocomplete: 'name', 'aria-required': 'true' }), { hint: 'Es el nombre que verán los demás.' }),
    err, h('div', null, h('button', { type: 'submit', class: 'btn tonal', id: 'my-name-save' }, 'Guardar mi nombre')));
}
/** The Claude notebook, once: which account is the owner's. Until then no notebook that belongs to an account is shown. */
export function chooseAccount(source, show, accounts, noOwner) {
  return new Promise((done) => {
    let picked = null, saving = false;
    const box = h('div', { class: 'stack', id: 'choose' });
    const err = h('p', { class: 'auth-err', role: 'alert' });
    const paint = (focus) => {
      box.replaceChildren(...(picked ? [
        h('div', { class: 'card stack' },
          h('p', { tabindex: '-1', id: 'choose-ask' }, '¿Tu cuenta es la de ', h('strong', null, picked.name || 'Sin nombre'), ` (${picked.email})? Aquí verás solo los cuadernos que vea esa cuenta.`),
          noOwner.length ? h('p', { class: 't-small' }, `Hay cuadernos creados desde aquí que no tienen dueño (${noOwner.join(', ')}). Pasarán a ser tuyos, y luego podrás darlos a quien sean.`) : null,
          h('div', { class: 'row' },
            h('button', { type: 'button', class: 'btn filled', id: 'choose-yes', onclick: async () => {
              if (saving) return;
              saving = true; err.textContent = '';
              try { await source.setManager(picked.user_id); done(picked.user_id); } catch { err.textContent = 'No se ha podido guardar. Vuelve a intentarlo.'; }
              saving = false;
            } }, icon('check'), 'Sí, es la mía'),
            h('button', { type: 'button', class: 'btn', onclick: () => { picked = null; paint(true); } }, 'Volver'))),
      ] : [
        h('ul', { class: 'members' }, accounts.map((m) => h('li', { class: 'member' },
          h('div', { class: 'member-who' }, h('b', null, m.name || 'Sin nombre'), h('span', { class: 't-small muted' }, `${m.email} · código ${memberCode(m.user_id).replace(' ', '\u00a0')}`)),
          h('div', { class: 'row member-act' }, h('button', { type: 'button', class: 'btn small tonal', 'aria-label': `Es mi cuenta: ${m.name || m.email}`, onclick: () => { picked = m; paint(true); } }, 'Es mi cuenta'))))),
        h('div', null, h('button', { type: 'button', class: 'btn', id: 'choose-later', onclick: () => done('') }, 'La mía no está aquí')),
      ]), err);
      if (focus) ($('choose-ask') || box.querySelector('button'))?.focus();
    };
    paint();
    show(h('section', { class: 'view welcome anim auth' },
      h('h1', { class: 't-display', tabindex: '-1' }, '¿Cuál es tu cuenta?'),
      h('p', { class: 'prose muted' }, 'Cada cuaderno lo ve solo quien su dueño elige. Dinos con qué cuenta entras tú en la web de la familia y aquí verás esos mismos cuadernos. Claude valorará también los demás, sin enseñártelos.'),
      box));
  });
}

/** The Claude notebook, when the owner's own account came through Google and waits to be approved again. */
export function approveMine(source, show, me) {
  return new Promise((done) => {
    let saving = false;
    const err = h('p', { class: 'auth-err', role: 'alert' });
    show(h('section', { class: 'view welcome anim auth', id: 'approve-mine' },
      h('h1', { class: 't-display', tabindex: '-1' }, 'Tu cuenta espera aprobación'),
      h('p', { class: 'prose muted' }, `Tu cuenta de la web de la familia (${me.email}) ha pasado a entrar con Google y hay que aprobarla otra vez. Hasta entonces aquí no se ven tus cuadernos. Siguen guardados.`),
      h('div', { class: 'card stack' },
        h('p', { class: 't-small' }, 'Abre la web de la familia, entra con Google y mira el código que te enseña. Tiene que ser este:'),
        h('strong', { class: 'member-code', id: 'mine-code' }, approvalCode(me)),
        h('p', { class: 't-small' }, 'Si no coincide, no la apruebes: alguien ha entrado con tu correo.'),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn filled', id: 'mine-yes', onclick: async (e) => {
            if (saving) return;
            saving = true; err.textContent = ''; const btn = e.currentTarget; btn.setAttribute('aria-disabled', 'true');
            try { await source.decide(me.user_id, 'aprobado'); done(me.user_id); } catch { err.textContent = 'No se ha podido guardar. Vuelve a intentarlo.'; }
            saving = false; btn.removeAttribute('aria-disabled');
          } }, icon('check'), 'Coincide: aprobar'),
          h('button', { type: 'button', class: 'btn', id: 'mine-later', onclick: () => done('') }, 'Ahora no'))), err));
  });
}

function waitScreen(api, show, me, user) {
  return new Promise((done) => {
    const rejected = me.status === 'rechazado';
    const code = approvalCode(me.id ? me : user);
    show(h('section', { class: 'view welcome anim auth' },
      h('h1', { class: 't-display', tabindex: '-1' }, rejected ? 'Sin acceso' : `Hola${me.name ? ', ' + me.name : ''}`),
      h('div', { class: 'notice' + (rejected ? ' err' : ''), role: 'status' }, icon(rejected ? 'block' : 'hourglass_top'), h('div', null,
        rejected
          ? 'Tu cuenta no tiene acceso a este cuaderno. Si crees que es un error, habla con quien lo gestiona.'
          : 'Tu cuenta está pendiente de aprobación. En cuanto te aprueben podrás entrar: esta página se actualiza sola.')),
      // Someone who had registered with a password and then came through Google: from now on only Google opens it.
      !rejected && user.app_metadata?.providers?.includes('google') && user.app_metadata.providers.includes('email')
        ? h('p', { class: 'prose', id: 'now-google' }, 'Has unido tu cuenta con Google: a partir de ahora entra siempre con «Continuar con Google» y la contraseña que pusiste ya no sirve. Aunque ya estuvieras dentro, hay que aprobarte otra vez, para asegurarnos de que eres tú, con el código nuevo que ves aquí: el de antes ya no vale. Lo que guardaste sigue ahí.') : null,
      !rejected && me.nameless ? nameForm(api, () => { clearInterval(t); done(); }) : null,
      rejected ? null : h('div', { class: 'card code-card' },
        h('span', { class: 't-small muted', id: 'code-label' }, 'Tu código'),
        h('strong', { class: 'member-code', id: 'my-code', 'aria-describedby': 'code-label' }, code),
        h('p', { class: 't-small' }, 'Díselo a quien gestiona el cuaderno (por teléfono o por el grupo). Así sabe que la cuenta es tuya antes de aprobarla.')),
      h('p', { class: 't-small muted' }, `Has entrado como ${me.email || user.email || ''}.`),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn tonal', id: 'auth-out', onclick: async () => { clearInterval(t); await forgetWriting(); await api.auth.signOut({ scope: 'local' }).catch(() => {}); done(); } }, icon('logout'), 'Salir'))));
    const t = setInterval(async () => {
      const now = await memberRow(api, user);
      if (now.status !== me.status && now.status !== 'error') { clearInterval(t); done(); }
    }, rejected ? 60000 : 15000);
  });
}
