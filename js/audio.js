// Telling things with the voice. Wherever someone writes what happened, a microphone button opens one small screen
// to record (or pick an audio they already have), turn it into text on the device itself, and check that text.
// The audio is kept with what it told, and can always be heard again. Nothing here loads until the button is used.

import { h, icon, $, snackbar } from './dom.js';
import { S, voiceOf } from './store.js';
import { U, actions, onForget, drafts } from './core.js';
import { openDialog, errorBox, showError, setBusy, isBusy } from './dialogs.js';
import { newId, AUDIO_MAX, sniffBlob } from './backend.js';
import { looped, GAP } from './repite.js';

const voz = () => import('./voz.js');   // the engine, only when it is needed
const MAX_CLIPS = 6;         // audios for one text box (a document holds 120: see store.js and check_shape)
const REC_MAX = 300;        // seconds: the same limit voz.js gives (kept here so the first screen loads nothing)
const FILE_MAX = 600;

export const clock = (secs) => { const s = Math.max(0, Math.round(secs)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const spoken = (secs) => { const s = Math.max(1, Math.round(secs)), m = Math.floor(s / 60), r = s % 60; return [m ? `${m} min` : '', r || !m ? `${r} s` : ''].filter(Boolean).join(' '); };
/** True where audio can be kept: the notebook has somewhere to store it and this viewer may write. */
export const canVoice = () => !!S.assets && S.canWrite;

// ---------- Audios waiting to be saved ----------
// What has been recorded for a form stays here until the form is saved, and in the browser's own database so that a
// reload, or the phone closing the page in the background, does not lose it.
const waiting = new Map();      // «pid|key» → [{ id, blob, mime, secs, src, auto, at, parts }]
const painters = new Set();
const group = (pid, key) => `${pid}|${key}`;
export const clipsOf = (pid, key) => waiting.get(group(pid, key)) || [];
export const hasClips = (pid, prefix) => [...waiting].some(([k, list]) => k.startsWith(`${pid}|${prefix}`) && list.length);
const watchers = new Set();
/** Calls `fn` whenever an audio starts or stops waiting (the Resumen says what is still unsaved). */
export const onClipsChange = (fn) => watchers.add(fn);
function changed() { for (const p of [...painters]) { if (p.node.isConnected || !p.seen) p.paint(); else painters.delete(p); } for (const fn of watchers) fn(); }
/** Everything that waits on this device for this account: [{ pid, key, clips }]. */
export const waitingClips = () => [...waiting].filter(([, list]) => list.length).map(([g, clips]) => ({ pid: g.slice(0, g.indexOf('|')), key: g.slice(g.indexOf('|') + 1), clips }));
/** A mark that changes whenever what waits does. */
export const clipsMark = () => [...waiting].map(([g, list]) => g + ':' + list.map((c) => c.id + (c.auto || c.typed ? 't' : c.draft ? 'd' : '')).join()).join('|');

let idb;
function stash() {
  idb ||= new Promise((ok) => {
    try {
      const open = indexedDB.open('csf-audio', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('clips', { keyPath: 'k' });
      open.onsuccess = () => ok(open.result);
      open.onerror = open.onblocked = () => ok(null);
    } catch { ok(null); }
  });
  return idb;
}
async function stashRun(mode, run) {
  const db = await stash();
  if (!db) return null;
  return new Promise((ok) => {
    try { const tx = db.transaction('clips', mode); const out = run(tx.objectStore('clips')); tx.oncomplete = () => ok(out?.result ?? null); tx.onerror = tx.onabort = () => ok(null); } catch { ok(null); }
  });
}
// Each audio that waits belongs to the account that recorded it: nobody else who uses this browser sees or hears it.
const account = () => (S.mode === 'web' ? U.me?.id || '' : 'owner');
const put = (g, c) => stashRun('readwrite', (s) => s.put({ k: `${g}|${c.id}`, u: account(), g, id: c.id, blob: c.blob, mime: c.mime, secs: c.secs, src: c.src, auto: c.auto, draft: c.draft || '', typed: !!c.typed, at: c.at }));
const del = (g, id) => stashRun('readwrite', (s) => s.delete(`${g}|${id}`));

let restored;
/** Brings back what was recorded and never saved (after a reload). Safe to call any number of times. */
export function restoreClips() {
  restored ||= stashRun('readonly', (s) => s.getAll()).then((rows) => {
    const who = account();
    rows?.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));   // in the order they were told, not that of their ids
    for (const r of rows || []) {
      // Nothing that waits is ever thrown away for being old: only a row that holds no sound at all.
      if (!(r.blob instanceof Blob) || !r.blob.size || !r.g) { if (r.k) stashRun('readwrite', (s) => s.delete(r.k)); continue; }
      if ((r.u || '') !== who) continue;   // someone else's: it waits for them, unseen
      const list = waiting.get(r.g) || [];
      if (!list.some((c) => c.id === r.id)) list.push({ id: r.id, blob: r.blob, mime: r.mime, secs: r.secs, src: r.src, auto: looped(r.auto) ? '' : r.auto || '', draft: looped(r.draft) ? '' : r.draft || '', typed: !!r.typed, at: r.at, parts: [] });
      waiting.set(r.g, list);
    }
    if (rows?.length) changed();
  });
  return restored;
}
/** Looks again at what waits on this device (another tab may have recorded something since this one opened). */
export const recountClips = () => { restored = null; return restoreClips(); };
function addClip(pid, key, clip) {
  const g = group(pid, key);
  const list = waiting.get(g) || [];
  const at = list.findIndex((c) => c.id === clip.id);
  if (at >= 0) list[at] = clip; else list.push(clip);
  waiting.set(g, list);
  put(g, clip);
  changed();
}
function removeClip(pid, key, id) {
  const g = group(pid, key);
  waiting.set(g, clipsOf(pid, key).filter((c) => c.id !== id));
  del(g, id);
  changed();
}
/** The audios waiting under one key go on waiting under another (an answer of the assistant was sent). */
export function moveClips(pid, from, to) {
  const list = clipsOf(pid, from);
  if (!list.length) return;
  for (const c of list) { del(group(pid, from), c.id); put(group(pid, to), c); }
  waiting.set(group(pid, to), [...clipsOf(pid, to), ...list]);
  waiting.delete(group(pid, from));
  changed();
}
/**
 * Forgets audios of a form; `prefix` covers every key that starts with it. After saving, `saved` is what saveClips
 * returned: only those audios go, so one that did not end up in the saved document keeps waiting. Without `saved`
 * (the form was thrown away) all of them go.
 */
export function dropClips(pid, prefix, saved = null) {
  const ids = saved && new Set(saved.map((a) => a.id));
  for (const [g, list] of [...waiting]) {
    if (!g.startsWith(`${pid}|${prefix}`)) continue;
    const stay = ids ? list.filter((c) => !ids.has(c.id)) : [];
    for (const c of list) if (!stay.includes(c)) del(g, c.id);
    if (stay.length) waiting.set(g, stay); else waiting.delete(g);
  }
  changed();
}
// Signing out wipes this account's waiting audios from the device (and waits until they are really gone). When it
// is someone else who has come in, theirs are simply not shown: see restoreClips.
onForget((why) => {
  const who = account();
  waiting.clear(); restored = null; changed();
  if (why !== 'out') return null;
  return stashRun('readwrite', (s) => {
    const all = s.openCursor();
    all.onsuccess = () => { const at = all.result; if (!at) return; if ((at.value.u || '') === who) at.delete(); at.continue(); };
  });
});

export function audioErrorCopy(e) {
  if (e?.code === 'too_big' || /límite/.test(e?.message || '')) return 'Se ha llegado al límite de audios e imágenes de hoy. El audio sigue aquí: guárdalo mañana.';
  if (e?.code === 'denied') return 'El audio no se ha guardado: tu cuenta ya no tiene permiso para esto.';
  return 'El audio no se ha podido guardar. Comprueba tu conexión y vuelve a intentarlo: no se ha perdido.';
}
/**
 * Stores the audios of a form and resolves how each is written in the document that keeps them. Trying again after
 * an error goes on where it stopped. `slot` says what the audio told: 'text', 'qa:<id>', 'f:<field>' or 'q'.
 */
export async function saveClips(pid, key, slot, only = null) {
  const out = [];
  for (const c of clipsOf(pid, key)) {
    if (only && !only.includes(c.id)) continue;
    // A recording rescued after the page was closed half way has not been looked at yet.
    c.mime ||= await sniffBlob(c.blob);
    // Never left out in silence: the form is not saved until the person takes it away.
    if (!c.mime) throw { copy: 'Uno de los audios no se puede guardar: no ha quedado en un formato reconocible. Quítalo con su ✕ y guarda lo demás.' };
    try { c.parts = await S.assets.uploadAudio(c.blob, c.mime, c.parts || []); } catch (e) { throw { copy: audioErrorCopy(e) }; }
    out.push({ id: c.id, parts: c.parts, mime: c.mime, secs: Math.round(c.secs * 10) / 10, slot, src: c.src, at: c.at, ...(c.auto ? { auto: c.auto } : c.typed ? { typed: true } : {}) });
  }
  return out;
}

// ---------- The screen stays on ----------
// A phone that locks its screen pauses the recording and can stop the download or the transcription. While any of
// them runs the screen is asked to stay on; the request is lost whenever the page is hidden, so it is made again on
// coming back. Where the browser cannot do it (older iPhones), the person is told before they start.
export const canStayAwake = () => !!navigator.wakeLock?.request;
let awakeWanted = 0, awakeLock = null;
async function askAwake() {
  if (!awakeWanted || awakeLock || document.hidden || !canStayAwake()) return;
  try { const l = await navigator.wakeLock.request('screen'); if (!awakeWanted) { l.release().catch(() => {}); return; } awakeLock = l; l.addEventListener?.('release', () => { if (awakeLock === l) awakeLock = null; }); } catch { /* battery saver, or not allowed: the recording still pauses safely */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) askAwake(); });
/** Keeps the screen on until the function it returns is called. */
function stayAwake() {
  awakeWanted++; askAwake();
  let done = false;
  return () => { if (done) return; done = true; awakeWanted--; if (!awakeWanted && awakeLock) { awakeLock.release().catch(() => {}); awakeLock = null; } };
}

// ---------- Listening ----------
let playing = null;   // only one audio sounds at a time
const sounds = new WeakMap();   // an audio fetched from the notebook once is not fetched again
/**
 * A player for one audio: a clip still on this device (`blob`) or one kept in the notebook (`parts`). The sound is
 * only fetched when «play» is pressed. An audio this browser cannot play in its own format is converted to WAV.
 */
export function player(clip, label = 'Audio') {
  const el = new Audio();
  el.preload = 'metadata';
  let url = '', loading = false, total = clip.secs || 0;
  const btn = h('button', { type: 'button', class: 'icon-btn play', 'aria-label': `Escuchar: ${label}` }, icon('play_arrow', 'fill'));
  const bar = h('input', { type: 'range', class: 'seek', min: '0', max: String(Math.max(1, Math.round(total))), step: '1', value: '0', 'aria-label': `Posición: ${label}` });
  const time = h('span', { class: 'time' }, clock(total));
  const note = h('span', { class: 't-small err-text', role: 'alert', hidden: true });
  const node = h('div', { class: 'player' }, btn, bar, time, note);
  const say = (t) => { note.textContent = t; note.hidden = !t; };
  const paint = () => {
    const on = !el.paused && !el.ended;
    btn.replaceChildren(loading ? h('span', { class: 'spin', 'aria-hidden': 'true' }) : icon(on ? 'pause' : 'play_arrow', 'fill'));
    btn.setAttribute('aria-label', `${on ? 'Pausar' : 'Escuchar'}: ${label}`);
    bar.value = String(Math.round(el.currentTime || 0));
    bar.setAttribute('aria-valuetext', `${spoken(el.currentTime || 0)} de ${spoken(total)}`);
    time.textContent = on || el.currentTime ? `${clock(el.currentTime)} / ${clock(total)}` : clock(total);
  };
  let turn = 0;   // each press of «play» is a turn; stopping ends it, so a sound that arrives late stays silent
  const stop = () => { turn++; el.pause(); if (playing === stop) playing = null; paint(); };
  async function source() {
    if (clip.blob) return clip.blob;
    if (!sounds.has(clip)) sounds.set(clip, await S.assets.getAudio(clip.parts, clip.mime));
    return sounds.get(clip);
  }
  async function load(asWav, mine) {
    loading = true; paint(); say('');
    try {
      let blob = await source();
      if (asWav) { const v = await voz(); const d = await v.decodeAudio(blob); total ||= d.secs; blob = v.wavBlob(d.pcm); }
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob);
      el.src = url;
      // Stopped meanwhile, or its screen is gone: it is ready for next time, and does not sound now.
      if (mine !== turn || !node.isConnected) { if (playing === stop) playing = null; return; }
      await el.play();
    } catch (e) {
      if (mine !== turn) return;
      if (!asWav && (el.error || e?.name === 'NotSupportedError')) return load(true, mine);
      say(e?.code === 'format' || el.error ? 'Este dispositivo no sabe reproducir este audio. Prueba en otro.' : e?.code === 'not_found' || e?.code === 'not_audio' ? 'El audio no está en el cuaderno.' : 'No se ha podido cargar el audio. Vuelve a intentarlo.');
      if (url) { URL.revokeObjectURL(url); url = ''; el.removeAttribute('src'); }
    } finally { loading = false; paint(); }
  }
  btn.onclick = () => {
    if (loading) return;
    if (!el.paused) { stop(); return; }
    playing?.();
    playing = stop;
    const mine = ++turn;
    if (url) el.play().catch(() => load(true, mine)); else load(false, mine);
  };
  bar.oninput = () => { if (url) el.currentTime = Number(bar.value); paint(); };
  el.ontimeupdate = paint; el.onplay = paint; el.onpause = paint;
  el.onended = () => { el.currentTime = 0; if (playing === stop) playing = null; paint(); };
  // A recording made by the browser often does not say how long it is: the length measured when it was made is used.
  el.onloadedmetadata = () => { if (Number.isFinite(el.duration) && el.duration > 0) { total = el.duration; bar.max = String(Math.max(1, Math.round(total))); paint(); } };
  node.stop = () => { stop(); if (url) { URL.revokeObjectURL(url); url = ''; } };
  paint();
  return node;
}
/**
 * Audios kept in the notebook, each with its player. `said(c)` may add a line about one of them.
 * With `host` ({ coll, doc }: the document that keeps them) an audio nobody has put into words says «Sin transcribir»
 * and has its button, and one transcribed afterwards shows that text.
 */
export function storedClips(list, { label = 'Audio', said, host = null } = {}) {
  if (!list?.length) return null;
  const v = host ? voiceOf(host.doc) : { pending: [], late: [] };
  return h('ul', { class: 'clips' }, list.map((c, i) => {
    const name = list.length > 1 ? `${label} ${i + 1}` : label;
    const mute = v.pending.some((x) => x.id === c.id), late = v.late.find((t) => t.clip === c.id);
    return h('li', { class: 'clip' },
      h('div', { class: 'clip-head' }, icon('graphic_eq'), h('b', null, name), said?.(c) || null,
        mute ? h('span', { class: 'pill warn' }, 'Sin transcribir') : null,
        mute && S.canWrite ? h('button', { type: 'button', class: 'btn small tonal', 'data-fk': 'tr-' + c.id, onclick: () => actions.transcribeClip(host.coll, host.doc.id, c.id) }, S.mode === 'owner' ? 'Escribir lo que dice' : 'Transcribir') : null),
      player(c, name.toLowerCase()),
      late ? h('span', { class: 't-small muted' }, 'Transcrito después: ', h('span', { class: 'quote' }, late.text)) : null);
  }));
}
/** Stops whatever is sounding (a dialog closes, a form is saved). */
export const hush = () => playing?.();

// ---------- The button next to a text box, and the audios told for it ----------
/**
 * Puts a microphone button beside a text box and lists under it the audios told for it.
 *   key    names the form's box («sym-text», «ficha-family»): its audios wait under it until the form is saved
 *   label  what the box is for, to name the button and the screen
 *   loose  true for a box that is not an entry of its own (a field of the ficha, an answer, a question): an audio
 *          that cannot be transcribed there is kept in the history as a note instead
 * Resolves nothing by itself: the form calls saveClips() when it saves and dropClips() afterwards.
 */
export function withVoice(box, { pid, key, label, loose = false, about = '' }) {
  if (!canVoice()) return box;
  const mic = h('button', { type: 'button', class: 'icon-btn mic', id: `${box.id}-mic`, 'aria-label': `Contarlo con un audio: ${label}`, title: 'Contarlo con un audio',
    onclick: () => openVoice({ pid, key, label, loose, about, box: () => $(box.id) || box }) }, icon('mic'));
  const list = h('ul', { class: 'clips', id: `${box.id}-clips`, 'aria-label': `Audios: ${label}` });
  const p = { node: list, seen: false, paint: () => {
    p.seen = p.seen || list.isConnected;
    const items = clipsOf(pid, key);
    list.hidden = !items.length;
    list.replaceChildren(...items.map((c, i) => clipRow(c, i, items.length, { pid, key, label, loose, about, box: () => $(box.id) || box })));
  } };
  painters.add(p);
  p.paint();
  restoreClips();
  return h('div', { class: 'voiced' }, h('div', { class: 'voiced-line' }, box, mic), list);
}

function clipRow(c, i, n, ctx) {
  const name = n > 1 ? `Audio ${i + 1}` : 'Audio';
  return h('li', { class: 'clip' },
    h('div', { class: 'clip-head' },
      icon('graphic_eq'),
      h('b', null, name),
      c.auto ? h('span', { class: 'pill ok' }, 'Transcrito') : c.typed ? h('span', { class: 'pill' }, 'Escrito a mano') : c.draft ? h('span', { class: 'pill warn' }, 'Texto sin revisar') : h('span', { class: 'pill warn' }, 'Sin transcribir'),
      !c.auto && !c.typed ? h('button', { type: 'button', class: 'btn small tonal', onclick: () => openVoice({ ...ctx, clip: c }) }, c.draft ? 'Revisar el texto' : S.mode === 'owner' ? 'Escribir lo que dice' : 'Transcribir') : null,
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Quitar ${name.toLowerCase()}${c.auto || c.typed ? ' (el texto se queda)' : ''}`, title: 'Quitar el audio', onclick: () => {
        removeClip(ctx.pid, ctx.key, c.id);
        // One tap must not be the end of something said: it can be put back, and the words are true to what there was.
        snackbar(c.auto || c.typed ? 'Audio quitado. El texto sigue donde estaba.' : 'Audio quitado. No se había pasado a texto: si no lo deshaces, se pierde.', { label: 'Deshacer', focus: `#${ctx.box()?.id}`, run: () => { if (!clipsOf(ctx.pid, ctx.key).some((x) => x.id === c.id)) addClip(ctx.pid, ctx.key, c); } });
        ctx.box()?.focus();
      } }, icon('close'))),
    player(c, name));
}

/** Adds text to a box as if it had been typed: drafts, the date read from it and the emergency warnings all follow. */
export function typeInto(box, text) {
  if (!box || !text) return;
  box.value = box.value.trim() ? `${box.value.replace(/\s+$/, '')}\n${text}` : text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
}

// ---------- Recording ----------
const REC_TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'];
const MIC_COPY = {
  denied: 'El navegador no tiene permiso para usar el micrófono. Dáselo en los ajustes del sitio (el candado junto a la dirección) y vuelve a intentarlo. También puedes subir un audio ya grabado.',
  nomic: 'No se encuentra ningún micrófono en este dispositivo. Puedes subir un audio ya grabado, por ejemplo uno de WhatsApp.',
  busy: 'Otra aplicación está usando el micrófono (¿una llamada?). Ciérrala y vuelve a intentarlo.',
  norec: 'Este navegador no puede grabar audio aquí. Puedes subir un audio ya grabado.',
  mic: 'No se ha podido empezar a grabar. Vuelve a intentarlo o sube un audio ya grabado.',
  // Inside the Claude notebook the microphone is not ours to ask for: there is no site setting to point at.
  owner: 'Desde el cuaderno de Claude no se puede usar el micrófono. Sube un audio ya grabado, o grábalo desde la página de la familia.',
};
function micCode(e) {
  const n = e?.name || '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'denied';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'nomic';
  if (n === 'NotReadableError' || n === 'AbortError') return 'busy';
  return 'mic';
}

const MIC = { audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } };

/**
 * Starts recording. Resolves a handle; `onEnd(blobs, secs, why)` is called once, however it ends. Throws { code }.
 * Each stretch between two pauses is a recording of its own, whole and with its own start: pausing and going on inside
 * one file leaves it damaged on some phones (the voice slowed down or cut up), and nothing can be made out of it after.
 */
const lasts = new WeakMap();
async function record({ onTick, onEnd, onPause, onPiece }) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw { code: 'norec' };
  let stream = null, ctx = null, meter = null, level = null, rec = null;
  const type = REC_TYPES.find((t) => MediaRecorder.isTypeSupported?.(t));
  const takes = [];            // the stretches already finished (how long each lasts, in `lasts`)
  let chunks = [], closing = Promise.resolve();
  let state = 'paused';        // recording · paused · opening (the microphone, to go on) · over
  let secs = 0, takeAt = 0, kept = 0, last = performance.now(), told = false, muteTimer = 0;
  const kind = (r) => (r?.mimeType || type || '').split(';')[0];
  const dropMic = () => { clearTimeout(muteTimer); stream?.getTracks().forEach((t) => { t.onended = t.onmute = t.onunmute = null; t.stop(); }); stream = null; ctx?.close().catch(() => {}); ctx = null; meter = null; level = null; };

  let going = 0;
  let turn = 0;   // each time the microphone is asked for: one that arrives late, for nobody, is let go at once
  async function openMic() {
    const mine = ++turn;
    let got;
    try { got = await navigator.mediaDevices.getUserMedia(MIC); } catch (e) { throw { code: micCode(e) }; }
    if (mine !== turn) { got.getTracks().forEach((t) => t.stop()); throw { code: 'late' }; }
    stream = got;
    // The level shown while recording: it tells the person the microphone is really hearing them.
    try {
      const c = ctx = new (window.AudioContext || window.webkitAudioContext)();
      const an = c.createAnalyser(); an.fftSize = 512;
      c.createMediaStreamSource(stream).connect(an);
      c.resume?.().catch(() => {});
      const buf = new Uint8Array(an.fftSize);
      meter = () => { if (c.state !== 'running') { level = null; return; } an.getByteTimeDomainData(buf); let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128)); level = Math.min(1, peak / 90); };
    } catch { /* no meter: the recording goes on without it */ }
    for (const t of stream.getTracks()) {
      // The microphone taken away (a call comes in, it is unplugged): what was recorded until then is kept.
      t.onended = () => (state === 'recording' ? end('cut') : dropMic());   // (in a pause nothing is lost: «Seguir» asks for it again)
      // The phone keeps the microphone but sends nothing (another app has it): it pauses, instead of recording silence.
      t.onmute = () => { clearTimeout(muteTimer); muteTimer = setTimeout(() => { if (t.muted) interrupted(); }, 1500); };
      t.onunmute = () => clearTimeout(muteTimer);
    }
  }
  function startTake() {
    const mine = [];
    let r;
    try { r = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32000 }); } catch { throw { code: 'norec' }; }
    r.ondataavailable = (e) => { if (e.data?.size) mine.push(e.data); };
    r.onerror = () => end('cut');
    chunks = mine; rec = r; takeAt = kept = secs; last = performance.now();
    r.start(1000);   // a piece every second: an interruption loses at most the last one
    state = 'recording';
  }
  /** Ends the stretch under way and keeps it; what comes after waits for its last piece. */
  function endTake() {
    const r = rec, mine = chunks, at = takeAt, to = secs;
    rec = null;
    if (!r) return;
    closing = closing.then(() => new Promise((ok) => {
      const n = () => {
        clearTimeout(late);
        if (mine.length) {
          const blob = new Blob(mine, { type: kind(r) });
          takes.push(blob); lasts.set(blob, to - at);
          if (!told) onPiece?.({ take: at, blob, secs: to - at });   // whole, with its last words, before saying it is safe
        }
        ok();
      };
      const late = setTimeout(n, 3000);   // a browser that never says it has finished: what there is, is kept
      if (r.state === 'inactive') { n(); return; }
      r.onstop = n;
      try { r.stop(); } catch { n(); }
    }));
  }
  const piece = () => ({ take: takeAt, blob: new Blob(chunks, { type: kind(rec) }), secs: secs - takeAt });
  function interrupted() {
    if (state !== 'recording') return;
    state = 'paused';
    if (chunks.length) onPiece?.(piece());
    endTake(); dropMic();
    onPause?.(secs);
  }
  const free = () => { clearInterval(timer); dropMic(); document.removeEventListener('visibilitychange', hidden); };
  function end(why) {
    if (state === 'over') return;
    state = 'over'; turn++;
    endTake();
    closing.then(() => { free(); if (!told) { told = true; onEnd(takes, secs, why); } });
  }
  // Leaving the screen pauses instead of recording a pocket; what was said stays.
  const hidden = () => { if (document.hidden) interrupted(); };

  await openMic();
  try { startTake(); } catch (e) { dropMic(); throw e; }
  document.addEventListener('visibilitychange', hidden);
  const timer = setInterval(() => {
    const now = performance.now();
    if (state === 'recording') { secs += (now - last) / 1000; meter?.(); }
    last = now;
    onTick(secs, state === 'recording' ? level : 0, state !== 'recording');
    // What has been said so far is put somewhere safe every few seconds: a reload or a crash loses only the last ones.
    if (state === 'recording' && secs - kept >= 3 && chunks.length) { kept = secs; onPiece?.(piece()); }
    if (secs >= REC_MAX) end('max');
  }, 100);
  return {
    pause() { if (state === 'opening') { state = 'paused'; turn++; } if (state !== 'recording') return; state = 'paused'; if (chunks.length) onPiece?.(piece()); endTake(); },
    /** Goes on in a new stretch. The microphone is asked for again when the phone took it away. Throws { code }. */
    get opening() { return state === 'opening'; },
    async resume() {
      if (state !== 'paused') return;
      state = 'opening';
      const mine = ++going;   // (asked again meanwhile: only the last one counts)
      try {
        await closing;
        if (mine !== going || state !== 'opening') return;
        const t = stream?.getAudioTracks()[0];
        if (!t || t.readyState !== 'live' || t.muted) { dropMic(); await openMic(); }
        if (mine !== going) return;
        if (document.hidden) { state = 'paused'; dropMic(); onPause?.(secs); return; }   // the phone was locked meanwhile
        if (state !== 'opening') { dropMic(); return; }   // paused, finished or thrown away meanwhile
        startTake();
      } catch (e) { if (e?.code === 'late') return; if (state === 'opening') state = 'paused'; throw e; }
    },
    get paused() { return state === 'paused'; },
    stop: () => end('stop'),
    // Thrown away: nothing of it is kept anywhere.
    discard: () => { told = true; state = 'over'; turn++; endTake(); free(); },
  };
}

// ---------- The screen: record or pick, transcribe, check ----------
const PICK = 'audio/*,.ogg,.oga,.opus,.m4a,.mp3,.wav,.webm,.aac,.mp4';
const FAIL_COPY = {
  download: 'No se ha podido descargar el modelo de voz. Comprueba tu conexión (mejor con wifi) y vuelve a intentarlo.',
  offline: 'No se ha podido cargar la parte de la aplicación que transcribe. Comprueba tu conexión y vuelve a intentarlo.',
  here: 'En el cuaderno de Claude los audios no se pasan a texto solos: eso se hace en la página de la familia, en el dispositivo de cada persona. Aquí puedes escucharlo y escribir tú lo que dice.',
  memory: 'A este dispositivo le falta memoria para transcribir este audio. Cierra otras pestañas y vuelve a intentarlo, o hazlo desde otro dispositivo.',
  engine: 'No se ha podido transcribir en este dispositivo. Vuelve a intentarlo, o hazlo desde otro.',
  empty: 'No se ha entendido ninguna palabra en el audio. Escúchalo: si se oye bien, escribe tú lo que dice.',
  garbled: 'En este audio casi todo se oye mal y no se ha podido pasar a texto. Escúchalo: si no se entiende, grábalo otra vez con el móvil cerca y sin ruido. Si se oye bien, escribe tú lo que falta.',
  format: 'Este dispositivo no sabe abrir este audio, así que no puede transcribirlo. Se puede guardar tal cual y transcribirlo desde otro dispositivo.',
};
// The engine is fetched when it is first needed; without connection that is said as such.
const engine = () => voz().catch(() => { throw { code: 'offline' }; });

/**
 * Opens the audio screen for one text box. With `clip`, it goes straight to transcribing an audio that already
 * exists; with `late` (an audio kept in the notebook without its text) the checked text is saved by `late.save`.
 * A clip carries the machine's text as `draft` until the person has checked it; only then is it its `auto`.
 */
export function openVoice({ pid, key, label, loose = false, about = '', box, clip: first = null, late = null }) {
  // The Claude notebook cannot fetch the voice model: there an audio is kept, heard and written by hand.
  const owner = S.mode === 'owner';
  // An audio that is already in the notebook is worked on as a copy: what the store holds is never touched.
  let given = late && first ? { ...first, auto: looped(first.auto) ? '' : first.auto } : first, clip = given, rec = null, ctl = null, closed = false, stage = '';
  let byHand = false;        // the review is the person writing what the audio says, not checking the machine
  let revKey = '';           // where the text under review is kept meanwhile
  let begun = 0, toggled = 0;   // when this recording started; when it last went on after a pause
  let thrown = false;        // the person said to throw it away
  let joining = false;       // the stretches of a recording are being put together
  let batch = [];            // several audios picked at once: put into words one after another, checked together
  const sounds = new Map();  // audio → its decoded sound, kept only until it has been transcribed
  const partial = new Map();   // the pieces of a recording put aside while it is being made: start of the stretch → id
  let awake = null;          // releases the screen, while something here needs it on
  const sleep = () => { awake?.(); awake = null; };
  const todo = () => (batch.length ? batch : clip ? [clip] : []);
  const stageEl = h('div', { class: 'voice-stage stack', id: 'voz' });
  const status = h('p', { class: 'sr', role: 'status', 'aria-live': 'polite' });
  const picker = h('input', { type: 'file', id: 'voz-file', accept: PICK, multiple: true, hidden: true, onchange: (e) => { const files = [...(e.target.files || [])]; e.target.value = ''; if (files.length) picked(files); } });
  const tell = (t) => { status.textContent = ''; setTimeout(() => { status.textContent = t; }, 50); };
  const room = () => { const b = box?.(); const max = Number(b?.getAttribute('maxlength')) || 8000; return Math.max(0, max - (b?.value.trim().length || 0) - 1); };
  const dropPartial = () => { for (const id of partial.values()) del(group(pid, key), id); partial.clear(); };

  const api = openDialog({
    title: late ? (owner ? 'Escribir lo que dice el audio' : 'Transcribir el audio') : 'Contarlo con un audio', key: 'voz',
    // A recording under way, or an audio not yet handed to the form, is something to lose.
    dirty: () => !closed && (!!rec || joining || (!!clip && clip !== given) || (stage === 'review' && !!$('voz-review')?.value.trim())),
    guardText: late || given ? '¿Descartar el texto?' : '¿Descartar este audio?',
    // Thrown away before it was handed to the form: the audio goes too, and whatever of it had been put aside.
    // One that was already there stays.
    onDiscard: () => { thrown = true; dropPartial(); if (revKey) drafts.clear(pid, revKey); if (!late) for (const c of todo()) if (c !== given) removeClip(pid, key, c.id); },
    build: () => ({ body: [h('p', { class: 'muted t-small', id: 'voz-for' }, late ? 'El texto se guarda junto al audio, con la fecha de hoy.' : `Para: ${label}`), stageEl, status, picker, errorBox('voz-error')] }),
  });
  api.el.addEventListener('close', () => { closed = true; rec?.discard(); rec = null; ctl?.abort(); hush(); sleep(); });
  const foot = (...buttons) => { const f = api.el.querySelector('.dlg-foot'); f.replaceChildren(...buttons.filter(Boolean)); f.hidden = !f.childNodes.length; };
  const show = (name, ...nodes) => { stage = name; stageEl.dataset.stage = name; stageEl.replaceChildren(...nodes.flat().filter(Boolean)); showError('voz-error', ''); };
  const focus = (sel) => stageEl.querySelector(sel)?.focus() || api.el.querySelector(`.dlg-foot ${sel}`)?.focus();
  const b = (cls, id, ico, text, run) => h('button', { type: 'button', class: 'btn ' + cls, id, onclick: run }, ico ? icon(ico) : null, h('span', { class: 'lbl' }, text));
  const note = (message, id = 'voz-msg') => (message ? h('div', { class: 'notice warn', role: 'alert', id }, icon('info'), h('div', null, message)) : null);
  const private$ = () => h('p', { class: 'voice-note t-small muted' }, icon('lock'), h('span', null, owner
    ? 'El audio se guarda en el cuaderno, junto al texto, y no se borra.'
    : 'Se convierte en texto en este mismo dispositivo. El audio se guarda en el cuaderno, junto al texto, y no se borra.'));

  // ----- 1. Record or pick -----
  function choose(message = '') {
    const record$ = b(owner ? 'tonal big' : 'filled big', 'voz-rec', 'mic', 'Grabar ahora', start);
    const upload$ = b(owner ? 'filled big' : 'tonal big', 'voz-up', 'upload_file', 'Subir audios', () => picker.click());
    show('choose',
      note(message),
      h('div', { class: 'voice-pick' }, owner ? [upload$, record$] : [record$, upload$]),
      h('p', { class: 't-small muted', id: 'voz-how' }, owner
        ? 'Sube audios que ya tengas (los de WhatsApp sirven). En el cuaderno de Claude un audio se guarda y se escucha, pero no se pasa a texto solo: lo escribes tú, o se transcribe después desde la página de la familia.'
        : `Graba hasta ${REC_MAX / 60} minutos, o sube audios que ya tengas, uno o varios: los de WhatsApp sirven, y también .m4a, .mp3 o .wav.`),
      // Where the screen cannot be kept on from here, it is said before recording, not found out afterwards.
      owner || canStayAwake() ? null : h('p', { class: 'voice-note t-small', id: 'voz-awake' }, icon('info'), h('span', null, 'Mientras grabas, no dejes que se apague la pantalla: toca de vez en cuando, o la grabación se pausa.')),
      private$());
    foot(b('', 'voz-cancel', '', 'Cancelar', () => api.requestClose()));
    focus(owner ? '#voz-up' : '#voz-rec');
  }

  // ----- 2. Recording -----
  async function start() {
    show('asking', h('div', { class: 'voice-wait', role: 'status' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), h('p', null, 'Permite el micrófono cuando el navegador lo pida.')));
    foot(b('', 'voz-cancel', '', 'Cancelar', () => api.requestClose()));
    let handle;
    try {
      handle = await record({ onTick: tick, onEnd: recorded, onPause: left, onPiece: keepPiece });
    } catch (e) { if (!closed) choose(owner && e.code !== 'busy' ? MIC_COPY.owner : MIC_COPY[e.code] || MIC_COPY.mic); return; }
    if (closed) { handle.discard(); return; }
    rec = handle; begun = Date.now(); hush$ = 0; toggled = 0;
    engine().catch(() => {});   // what puts the stretches together, ready before it is needed
    sleep(); awake = stayAwake();
    const time = h('div', { class: 'voice-time', id: 'voz-time', role: 'timer', 'aria-label': 'Tiempo grabado' }, '0:00');
    const state = h('div', { class: 'voice-state', id: 'voz-state' }, h('span', { class: 'dot', 'aria-hidden': 'true' }), h('span', null, 'Grabando'));
    const bars = h('div', { class: 'voice-level', id: 'voz-level', 'aria-hidden': 'true' }, Array.from({ length: 24 }, () => h('i')));
    show('rec', state, time, bars, h('p', { class: 't-small muted', id: 'voz-max' }, `Se para sola a los ${REC_MAX / 60} minutos.`),
      h('div', { class: 'notice warn', id: 'voz-left', role: 'alert', hidden: true }, icon('pause'), h('div', { id: 'voz-left-text' })),
      h('div', { class: 'notice warn', id: 'voz-ask', role: 'alertdialog', 'aria-labelledby': 'voz-ask-text', hidden: true }, icon('delete'), h('div', { id: 'voz-ask-text' })));
    recFoot();
    tell('Grabando.');
    focus('#voz-stop');
  }
  const throwAway = () => { rec?.discard(); rec = null; dropPartial(); sleep(); tell('Grabación descartada.'); choose(); };
  function recFoot() {
    foot(
      // More than a few seconds of someone talking is not thrown away by one tap next to «Pausar»: it is asked once.
      b('', 'voz-discard', 'delete', 'Descartar', () => { if (seconds >= 5) askDiscard(); else throwAway(); }),
      b('tonal', 'voz-pause', 'pause', 'Pausar', () => { if (!rec) return; if ($('voz-pause').getAttribute('aria-disabled') === 'true') return; if (rec.paused) goOn(); else if (Date.now() - toggled > 400) { rec.pause(); paintPause(); } }),   // (a double tap on «Seguir» does not pause it again)
      b('filled', 'voz-stop', 'stop', 'Terminar', () => rec?.stop()));
    paintPause(true);
  }
  /** «Seguir»: the button says so once the microphone is really on again. */
  async function goOn() {
    const mine = rec, p = $('voz-pause');
    if (!mine || p?.getAttribute('aria-disabled') === 'true') return;
    $('voz-left').hidden = true;
    p?.setAttribute('aria-disabled', 'true');
    try { await mine.resume(); } catch (e) {
      if (rec !== mine || closed) return;
      $('voz-left-text').textContent = `${MIC_COPY[e?.code] || MIC_COPY.mic} Lo que ya habías dicho está a salvo: pulsa «Seguir» para probar otra vez o «Terminar» para usarlo.`;
      $('voz-left').hidden = false;
    }
    $('voz-pause')?.removeAttribute('aria-disabled');
    toggled = Date.now();
    if (rec === mine) paintPause();
  }
  function askDiscard() {
    if (!rec) return;
    const was = rec.paused && $('voz-pause')?.getAttribute('aria-disabled') !== 'true';
    rec.pause();
    $('voz-ask-text').textContent = `¿Descartar la grabación? Llevas ${clock(seconds)} y no se podrá recuperar.`;
    $('voz-ask').hidden = false; $('voz-left').hidden = true;
    foot(
      b('filled', 'voz-ask-no', 'mic', 'No, seguir grabando', () => { $('voz-ask').hidden = true; recFoot(); if (!was) goOn(); focus('#voz-stop'); }),
      b('', 'voz-ask-yes', 'delete', 'Sí, descartar', throwAway));
    focus('#voz-ask-no');
  }
  let seconds = 0;
  const levels = [];
  let hush$ = 0;   // tenths of a second without hearing anything
  function tick(secs, level, paused) {
    const t = $('voz-time');
    if (!t || stage !== 'rec') return;
    seconds = secs;
    t.textContent = clock(secs);
    const left = REC_MAX - secs, max = $('voz-max');
    hush$ = paused || level == null || level > 0.03 ? 0 : hush$ + 1;
    const line = left <= 30 ? `Quedan ${Math.ceil(left)} segundos.` : hush$ >= 120 ? 'No se oye nada. Acerca el móvil y habla más alto.' : `Se para sola a los ${REC_MAX / 60} minutos.`;
    if (max.textContent !== line) { max.textContent = line; max.classList.toggle('err-text', left <= 30 || hush$ >= 120); }   // (not said aloud: the recording would hear it)
    levels.push(paused ? 0 : level || 0);
    if (levels.length > 24) levels.shift();
    const bars = $('voz-level').children;
    for (let i = 0; i < bars.length; i++) bars[i].style.setProperty('--v', String(levels[levels.length - bars.length + i] ?? 0));
    $('voz-state').classList.toggle('paused', paused);
    $('voz-state').lastChild.textContent = rec?.opening ? 'Abriendo el micrófono…' : paused ? 'En pausa' : 'Grabando';
  }
  function paintPause(quiet = false) {
    const p = $('voz-pause');
    if (!p || !rec) return;
    p.replaceChildren(icon(rec.paused ? 'mic' : 'pause'), h('span', { class: 'lbl' }, rec.paused ? 'Seguir' : 'Pausar'));
    if (!quiet) tell(rec.paused ? 'En pausa.' : 'Grabando.');
  }
  // What has been said so far, put somewhere safe every few seconds: a reload in the middle brings it back.
  function keepPiece({ take, blob, secs }) {
    if (late || closed) return;
    if (!partial.has(take)) partial.set(take, newId());
    put(group(pid, key), { id: partial.get(take), blob, mime: '', secs, src: 'rec', auto: '', at: new Date(begun + take * 1000).toISOString() });   // (the stretches keep their order)
  }
  // Leaving the screen, or the phone locking it: the recording pauses, and the person is told at what second.
  function left(secs) {
    if (stage !== 'rec' || !rec) return;
    $('voz-left-text').textContent = `La grabación se paró en ${clock(secs)}, al apagarse la pantalla, salir de esta ventana o usar otra aplicación el micrófono. Lo que habías dicho hasta ahí está a salvo. Pulsa «Seguir» para continuar.`;
    $('voz-left').hidden = false; $('voz-ask').hidden = true;
    recFoot();
    tell(`La grabación se paró en ${spoken(secs)}. Pulsa Seguir para continuar.`);
  }
  // The notebook stopped being shared in the middle: what has been said is kept, and the page hands it back.
  let ended = null;
  api.el.handOver = async () => { if (!rec) return; const kept = new Promise((r) => { ended = r; }); rec.stop(); await Promise.race([kept, new Promise((r) => setTimeout(r, 3000))]); };
  async function recorded(...a) { try { await keepRecording(...a); } finally { ended?.(); ended = null; } }
  async function keepRecording(takes, secs, why) {
    rec = null; sleep();
    if (closed) { if (thrown) dropPartial(); return; }   // (closed from outside: what was put aside waits in the form)
    let blob = takes[0] || new Blob([]), sound = null;
    if (takes.length > 1) {
      show('opening', h('div', { class: 'voice-wait', role: 'status' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), h('p', null, 'Preparando la grabación…')));
      foot();
      joining = true;
      try { const j = await (await engine()).joined(takes); blob = j.blob; sound = j.pcm; } catch { if (!closed) await keepTakes(takes, secs, why); return; } finally { joining = false; }
      if (closed) { if (thrown) dropPartial(); return; }
      api.el.querySelector('.guard').hidden = true;   // (asked while it was being prepared: now there is something to decide about)
    }
    if (secs < 1 || !blob.size) { dropPartial(); choose('No se ha grabado nada. Mantén la grabación al menos un segundo.'); return; }
    const mime = await sniffBlob(blob);
    if (!mime) { dropPartial(); choose('La grabación no ha salido en un formato que se pueda guardar. Prueba con otro navegador o sube un audio ya grabado.'); return; }
    clip = { id: newId(), blob, mime, secs, src: 'rec', auto: '', at: new Date().toISOString(), parts: [] };
    if (sound) sounds.set(clip, sound);
    if (!late) addClip(pid, key, clip);   // safe from here on, whatever happens next
    dropPartial();                          // the whole recording is kept now: its piece is not needed
    tell(why === 'max' ? 'Se ha llegado al máximo. Grabación terminada.' : why === 'cut' ? 'La grabación se ha interrumpido. Lo grabado se ha guardado.' : 'Grabación terminada.');
    ready(why === 'max' ? `Se ha llegado al máximo de ${REC_MAX / 60} minutos. Si te queda algo por contar, graba otro audio después.` : why === 'cut' ? 'La grabación se ha interrumpido (¿una llamada?). Lo que habías grabado está aquí.' : '');
  }

  /** The stretches could not be put together here: each stays as an audio of its own, one after another. */
  async function keepTakes(takes, secs, why) {
    const good = [];
    for (const blob of takes) {   // all of them, even past what fits: nothing said is left out
      const mime = await sniffBlob(blob);
      if (mime) good.push({ id: newId(), blob, mime, secs: lasts.get(blob) ?? secs / takes.length, src: 'rec', auto: '', at: new Date(begun + good.length * 1000).toISOString(), parts: [] });
    }
    if (closed) { if (thrown) dropPartial(); return; }
    if (!good.length) { choose('La grabación no ha salido en un formato que se pueda guardar. Prueba con otro navegador o sube un audio ya grabado.'); return; }
    if (!late) for (const c of good) addClip(pid, key, c);
    dropPartial();
    batch = good; clip = good[0];
    ready(`La grabación se ha guardado en ${good.length} audios, uno por cada vez que seguiste.${why === 'cut' ? ' Se interrumpió antes de terminar.' : ''}`);
  }

  // ----- 2b. Audios that already exist: one or several -----
  /** Looks at one file. Resolves { clip, pcm } for an audio that can be kept, or { why } saying why not. */
  async function look(file) {
    if (file.size > AUDIO_MAX) return { why: `«${file.name}» ocupa demasiado (${Math.round(file.size / 1048576)} MB): caben audios de hasta ${Math.floor(AUDIO_MAX / 1048576)} MB, unos ${FILE_MAX / 60} minutos de una nota de voz.` };
    const mime = await sniffBlob(file);
    if (!mime) return { why: `«${file.name}» no es un audio que se pueda guardar aquí. Sirven las notas de voz de WhatsApp (.ogg, .opus) y los audios .m4a, .mp3, .wav, .webm o .aac.` };
    let sound = null, secs = 0;
    try { const d = await (await engine()).decodeAudio(file); sound = d.pcm; secs = d.secs; } catch { /* kept all the same: it can be heard, and transcribed elsewhere */ }
    if (secs > FILE_MAX) return { why: `«${file.name}» dura ${clock(secs)}: caben audios de hasta ${FILE_MAX / 60} minutos. Córtalo en trozos más cortos.` };
    return { clip: { id: newId(), blob: file.slice(0, file.size, mime), mime, secs, src: 'file', auto: '', at: new Date().toISOString(), parts: [] }, pcm: sound };
  }
  async function picked(files) {
    const fits = Math.max(0, MAX_CLIPS - clipsOf(pid, key).length);
    const some = files.slice(0, fits), over = files.length - some.length;
    show('opening', h('div', { class: 'voice-wait', role: 'status' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), h('p', null, some.length > 1 ? `Abriendo ${some.length} audios…` : 'Abriendo el audio…')));
    foot(b('', 'voz-cancel', '', 'Cancelar', () => api.requestClose()));
    const good = [], bad = [], can = new Set();
    for (const file of some) {
      const r = await look(file);
      if (closed) return;
      if (!r.clip) { bad.push(r.why); continue; }
      addClip(pid, key, r.clip);   // each is safe as soon as it has been looked at
      // Only the first keeps its decoded sound (the others are decoded when their turn comes: a phone has little memory).
      if (r.pcm) { can.add(r.clip); if (!good.length) sounds.set(r.clip, r.pcm); }
      good.push(r.clip);
    }
    if (over) bad.push(`Aquí caben ${MAX_CLIPS} audios: ${over === 1 ? 'el último no se ha añadido' : `los ${over} últimos no se han añadido`}.`);
    if (!good.length) { choose(bad.join(' ')); return; }
    batch = good; clip = good[0];
    if (good.length > 1 && owner) bad.unshift(`Se han añadido ${good.length} audios. Este es el primero; los demás quedan en la lista, cada uno con su botón para escribir lo que dice.`);
    if (!good.some((c) => can.has(c)) && !owner) { failed('format', bad.join(' ')); return; }
    ready(bad.join(' '));
  }

  // ----- 3. Before transcribing: the one-off download is announced, never started by surprise -----
  async function ready(message = '') {
    // A text the machine wrote and nobody has checked yet: that is what there is to do with this audio.
    if (clip.draft && !late) { review(todo().filter((c) => c.draft).map((c) => c.draft).join('\n'), message); return; }
    if (owner) { failed('here', message); return; }
    let v;
    try { v = await engine(); } catch { if (!closed) failed('offline', message); return; }
    if (closed) return;
    if (v.engineKnown() || window.__VOZ_ENGINE?.known) { transcribe(message); return; }
    show('first',
      note(message),
      heard(),
      h('div', { class: 'notice', id: 'voz-first' }, icon('download'),
        h('div', null, h('b', null, `La primera vez hay que descargar el modelo de voz: unos ${v.approxMB()} MB.`),
          h('p', null, 'Mejor con wifi. Se queda guardado en este dispositivo y desde entonces los audios se transcriben sin descargar nada. El audio no sale de aquí para convertirse en texto.'))));
    foot(skipButton(), b('filled', 'voz-go', 'download', 'Descargar y transcribir', () => transcribe()));
    focus('#voz-go');
  }
  // The audio (or the audios) this screen is about, to be heard while reading what the machine wrote.
  const heard = () => {
    const list = owner ? (clip ? [clip] : []) : todo();
    if (list.length < 2) return clip ? h('div', { class: 'clip solo' }, h('div', { class: 'clip-head' }, icon('graphic_eq'), h('b', null, late ? 'El audio' : clip.src === 'file' ? 'Audio subido' : 'Tu grabación')), player(clip, 'el audio')) : null;
    return h('ul', { class: 'clips', id: 'voz-batch', 'aria-label': 'Audios subidos' }, list.map((c, i) => h('li', { class: 'clip' },
      h('div', { class: 'clip-head' }, icon('graphic_eq'), h('b', null, `Audio ${i + 1}`), c.draft || c.auto ? null : stage === 'review' || stage === 'fail' ? h('span', { class: 'pill warn' }, 'Sin transcribir') : null),
      player(c, `audio ${i + 1}`))));
  };
  const keepAsIs = () => b('', 'voz-skip', '', 'Guardar sin transcribir', () => { done(); snackbar('Audio añadido sin transcribir. Guarda la anotación para conservarlo.'); });
  // What can be done with an audio that has no text: an entry keeps it as it is; a loose box sends it to the history.
  const skipButton = () => (!loose && !late ? keepAsIs() : b('', 'voz-hand', 'edit_note', 'Escribirlo a mano', () => review('')));

  // ----- 4. Transcribing: every audio of this visit, one after another -----
  async function transcribe(message = '') {
    const mine = ctl = new AbortController();
    const line = h('p', { id: 'voz-line', role: 'status' }, 'Preparando…');
    const bar = h('div', { class: 'progress', id: 'voz-bar', role: 'progressbar', 'aria-label': 'Progreso', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('span'));
    stage = 'work';
    show('work', note(message), heard(), line, bar,
      h('p', { class: 't-small muted' }, 'Puede tardar más o menos lo que dura el audio. No cierres esta pantalla ni dejes que se apague.'));
    foot(b('tonal', 'voz-halt', 'stop', 'Parar', () => mine.abort()));
    focus('#voz-halt');
    const set = (text, part) => {
      if (line.textContent !== text) line.textContent = text;
      if (part == null) { bar.classList.add('wait'); bar.removeAttribute('aria-valuenow'); } else { bar.classList.remove('wait'); bar.setAttribute('aria-valuenow', String(Math.round(part * 100))); bar.firstChild.style.width = `${Math.round(part * 100)}%`; }
    };
    set('Preparando…', null);
    sleep(); awake = stayAwake();
    const list = todo().filter((c) => !c.draft && !c.auto && !c.typed);
    const many = list.length > 1;
    const fails = [];
    let stopped = false;
    half = '';
    try {
      const v = await engine();
      const MB = 1e6;   // the megabytes a phone plan counts
      for (let i = 0; i < list.length && !stopped; i++) {
        const c = list[i];
        const nth = many ? `Audio ${i + 1} de ${list.length}: ` : '';
        const whole = (part) => (many ? (i + (part ?? 0)) / list.length : part);
        try {
          let pcm = sounds.get(c);
          if (!pcm) {
            let blob;
            try { blob = c.blob || await S.assets.getAudio(c.parts, c.mime); } catch { throw { code: 'fetch' }; }
            try { pcm = (await v.decodeAudio(blob)).pcm; } catch { throw { code: 'format' }; }
          }
          const text = await v.transcribe(pcm, { signal: mine.signal, onStep: ({ phase, done, total }) => {
            // The whole download is counted, weights and runtime: until every file has said its size, the announced total stands.
            const all = total < v.approxMB() * MB / 2 ? v.approxMB() * MB : total;
            if (phase === 'load') set(total ? `Descargando el modelo de voz: ${Math.round(done / MB)} de ${Math.round(all / MB)} MB` : 'Preparando el modelo de voz…', total ? Math.min(1, done / all) : null);
            else set(total > 1 ? `${nth}transcribiendo, parte ${Math.min(done + 1, total)} de ${total}`.replace(/^t/, 'T') : `${nth}transcribiendo…`.replace(/^t/, 'T'), total > 1 ? whole(done / total) : many ? whole(0.5) : null);
          } });
          sounds.delete(c);
          if (closed) return;
          // The machine's text is only a draft until the person has checked it: a reload brings back this same check.
          c.draft = text;
          if (!late && clipsOf(pid, key).includes(c)) put(group(pid, key), c);
        } catch (e) {
          if (closed) return;
          if (e?.code === 'cancelled' || mine.signal.aborted) { stopped = true; break; }
          // One that cannot be done does not stop the others: it stays «sin transcribir», with its button.
          fails.push(e?.code || 'engine');
          // What was made out of it is not left behind: among several, it goes with the others, its gaps marked.
          if (e?.code === 'garbled' && e.text) { if (many) { c.draft = e.text; if (!late && clipsOf(pid, key).includes(c)) put(group(pid, key), c); } else half = e.text; }
          // (but a model that cannot be had at all fails for every one of them: no point in going on)
          if (['download', 'offline', 'memory'].includes(e?.code)) break;
        }
      }
    } catch (e) { if (closed) return; fails.push(e?.code || 'engine'); } finally { if (ctl === mine) ctl = null; sleep(); }
    if (closed) return;
    const done$ = todo().filter((c) => c.draft);
    if (!done$.length) { failed(stopped ? 'stopped' : fails[0] || 'engine', message); return; }
    const left$ = todo().filter((c) => !c.draft && !c.auto && !c.typed).length;
    const about = !many ? '' : left$ ? `${done$.length} de ${todo().length} audios pasados a texto. ${left$ === 1 ? 'El otro queda' : `Los otros ${left$} quedan`} en la lista como «Sin transcribir», con su botón: ${stopped ? 'paraste antes de llegar' : 'no se ha podido ahora'}.` : `Los ${done$.length} audios están pasados a texto, uno detrás de otro. Revísalo todo junto.`;
    review(done$.map((c) => c.draft).join('\n'), [message, about].filter(Boolean).join(' '));
  }
  let half = '';   // what was made out of an audio that mostly was not
  function failed(code, message = '') {
    const stopped = code === 'stopped', here = code === 'here';
    stage = 'fail';
    const copy = code === 'fetch' ? 'No se ha podido traer el audio del cuaderno. Comprueba tu conexión y vuelve a intentarlo.' : FAIL_COPY[code] || FAIL_COPY.engine;
    show('fail', note(message), heard(),
      h('div', { class: 'notice ' + (stopped || here ? '' : 'err'), id: 'voz-fail', role: here ? 'status' : 'alert', 'data-code': code }, icon(stopped || here ? 'info' : 'error'),
        h('div', null, stopped ? 'Has parado la transcripción. El audio sigue aquí.' : copy,
          here && !loose && !late ? h('p', null, 'O guárdalo sin transcribir: se podrá pasar a texto después desde la página de la familia.') : null,
          loose && !late ? h('p', null, `Si lo prefieres, guárdalo en el historial sin transcribir: se podrá transcribir después desde ${here ? 'la página de la familia' : 'cualquier dispositivo'}.`) : null)));
    const noRetry = code === 'format' || here;
    foot(
      loose && !late ? b('', 'voz-keep', 'history', 'Guardarlo en el historial', keepLoose) : null,
      !loose && !late ? keepAsIs() : null,
      code === 'garbled' && half ? b('tonal', 'voz-half', 'edit_note', 'Ver lo que se ha entendido', () => { clip.draft = half; review(half); }) : b(noRetry ? 'filled' : 'tonal', 'voz-hand', 'edit_note', 'Escribirlo a mano', () => review('')),
      noRetry ? null : b('filled', 'voz-retry', 'refresh', 'Reintentar', () => transcribe()));
    tell(stopped ? 'Transcripción parada.' : here ? 'Escucha el audio y escribe lo que dice.' : 'No se ha podido transcribir.');
    focus(noRetry ? '#voz-hand' : '#voz-retry');
  }
  // A loose box cannot hold an audio without text: it becomes a note in the history, to transcribe later.
  const noteId = newId();   // one note, however many times saving it is tried
  async function keepLoose() {
    const btn = $('voz-keep');
    if (isBusy(btn)) return;
    setBusy(btn, true, 'Guardando…');
    try {
      const ids = todo().map((c) => c.id);
      const audio = (await saveClips(pid, key, 'text', ids));
      await actions.saveVoiceNote(pid, audio, about || label, noteId);
      given = clip; batch = [];   // saved: closing does not throw it away
      for (const id of ids) removeClip(pid, key, id);
      closed = true; api.close();
    } catch (e) { setBusy(btn, false); showError('voz-error', e?.copy || 'No se ha podido guardar. Vuelve a intentarlo.'); }
  }

  // ----- 5. Checking the text -----
  function review(text, message = '') {
    const hand = !text;
    byHand = hand;
    stage = 'review';
    const target = box?.();
    // The text under review, corrections included, is kept until it is used or discarded: a reload (or a save that
    // fails) does not lose what the person fixed by hand.
    revKey = 'rev-' + key + '-' + (late ? '' : todo().map((c) => c.id).join('+'));
    const kept = drafts.get(pid, revKey);
    if (kept && kept.trim()) text = kept; else if (text) drafts.set(pid, revKey, text);
    const area = h('textarea', { id: 'voz-review', rows: '6', maxlength: '8000', oninput: (e) => drafts.set(pid, revKey, e.target.value), 'aria-describedby': hand ? 'voz-hint' : 'voz-check voz-hint', value: text, placeholder: hand ? 'Escucha el audio y escribe aquí lo que dice.' : '',
      // What is told about the past is read as the past here too: no emergency number for an old illness.
      'data-history': target?.dataset.history != null ? '' : null });
    const tips = h('div', { class: 'voice-tips stack tight', id: 'voz-tips' });
    show('review', note(message), heard(),
      // Where a machine goes wrong matters most: said before the text, not after it.
      !hand && text.includes(GAP) ? h('div', { class: 'notice warn', id: 'voz-gap' }, icon('warning'), h('div', null, `Hay algún trozo que no se ha entendido: está marcado como «${GAP}». Escucha el audio y escríbelo, o bórralo.`)) : null,
      hand ? null : h('p', { class: 'voice-check', id: 'voz-check' }, icon('edit_note'), h('span', null, h('b', null, 'Lo ha escrito una máquina y se equivoca.'), ' Comprueba sobre todo los nombres de los medicamentos, las dosis y las fechas.')),
      tips,
      h('div', { class: 'field', id: 'voz-review-f' }, h('label', { for: 'voz-review' }, hand ? 'Lo que dice el audio' : 'Revisa el texto'), area,
        h('span', { class: 'err-msg', id: 'voz-review-err', role: 'alert', hidden: true }),
        h('span', { class: 'hint', id: 'voz-hint' }, hand ? 'Escríbelo con tus palabras: el audio se guarda igualmente.' : 'Corrige lo que no sea lo que dijiste. El audio se guarda igualmente, para poder oírlo otra vez.')));
    if (!hand) paintTips(area, tips);
    foot(
      b('', 'voz-cancel', '', 'Cancelar', () => api.requestClose()),
      b('filled', 'voz-use', 'check', late ? 'Guardar el texto' : 'Usar este texto', accept));
    tell(hand ? 'Escribe lo que dice el audio.' : 'Transcripción lista. Revisa el texto.');
    area.focus();
    area.setSelectionRange(0, 0);
  }
  // A medicine the machine seems to have misheard is asked about, one tap to change it: the text is never changed alone.
  async function paintTips(area, tips) {
    let found = [];
    try { found = (await import('./medicinas.js')).misheard(area.value); } catch { /* a nicety: without it the text is checked by eye */ }
    if (closed || !area.isConnected) return;
    tips.replaceChildren(...found.map((t) => {
      const row = h('div', { class: 'voice-tip', role: 'group', 'aria-label': `Posible medicamento: ${t.name}` },
        h('span', null, 'Pone «', h('i', null, t.heard), '». ', h('b', null, `¿Quisiste decir ${t.name}?`)),
        h('span', { class: 'row' },
          h('button', { type: 'button', class: 'btn small tonal', onclick: () => {
            const at = area.value.toLocaleLowerCase('es').indexOf(t.heard.toLocaleLowerCase('es'));
            if (at >= 0) { area.value = area.value.slice(0, at) + t.name + area.value.slice(at + t.heard.length); area.dispatchEvent(new Event('input', { bubbles: true })); }
            row.remove(); tell(`Cambiado por ${t.name}.`); area.focus();
          }, 'aria-label': `Sí, cambiar por ${t.name}` }, 'Sí'),
          h('button', { type: 'button', class: 'btn small', 'aria-label': `No, dejar «${t.heard}» como está`, onclick: () => { row.remove(); area.focus(); } }, 'No')));
      return row;
    }));
    if (found.length) tell(found.length === 1 ? `Revisa el texto. Hay unas palabras que pueden ser un medicamento: ${found[0].name}.` : 'Revisa el texto. Hay palabras que pueden ser nombres de medicamentos.');
  }
  async function accept() {
    const btn = $('voz-use'), area = $('voz-review');
    if (isBusy(btn)) return;
    const text = area.value.trim();
    const bad = (m) => { $('voz-review-err').textContent = m; $('voz-review-err').hidden = !m; area.setAttribute('aria-invalid', m ? 'true' : 'false'); if (m) area.focus(); return !!m; };
    if (bad(text ? '' : 'Escribe lo que dice el audio, o descártalo.')) return;
    if (late) {
      // Where the text goes may have a limit (a field of the ficha): said here, never cut afterwards.
      const lateOver = late.room ? text.length - late.room() : 0;
      // Nobody is made to shorten what they told: pressing again keeps it whole with its audio, where Claude and the report read it.
      if (lateOver > 0 && !late.whole) {
        late.whole = true;
        btn.querySelector('.lbl').textContent = 'Guardarlo entero';
        bad(`No cabe entero en «${label}»: sobran ${lateOver} caracteres. Puedes acortarlo aquí, o pulsar «Guardarlo entero»: se queda junto al audio, y Claude y el informe lo leen igual.`);
        return;
      }
      bad('');
      setBusy(btn, true, 'Guardando…');
      try { await late.save({ text, auto: clip.draft || '' }); closed = true; drafts.clear(pid, revKey); sleep(); api.close(); } catch (e) { setBusy(btn, false); showError('voz-error', e?.copy || 'No se ha podido guardar. Vuelve a intentarlo.'); }
      return;
    }
    const over = text.length - room();
    if (bad(over > 0 ? `No cabe entero en «${label}»: sobran ${over} caracteres. Acórtalo aquí.` : '')) return;
    // Checked: from now on this is the audio's text (what the machine wrote, as it wrote it, stays with the audio).
    for (const c of todo()) {
      // One the machine could not put into words stays «sin transcribir», with its button: only when the person chose
      // to write by hand what the audio says is it «escrito a mano».
      if (!c.draft && !byHand) continue;
      c.auto = c.draft || ''; c.draft = ''; c.typed = !c.auto;
      if (clipsOf(pid, key).includes(c)) put(group(pid, key), c);
    }
    done(text);
  }
  function done(text = '') {
    const target = box?.();
    closed = true;
    if (revKey) drafts.clear(pid, revKey);
    api.close();
    // Put into words days after it was recorded: the text counts «ayer» from the day it was said.
    const said = clip?.at ? new Date(clip.at) : null;
    if (text && target?.id && said && !Number.isNaN(+said) && !target.value.trim()) drafts.setDay(pid, target.id, `${said.getFullYear()}-${String(said.getMonth() + 1).padStart(2, '0')}-${String(said.getDate()).padStart(2, '0')}`);
    if (text) typeInto(target, text);
    changed();
    setTimeout(() => target?.focus({ preventScroll: true }), 30);
  }

  // ----- Start -----
  if (clip) ready(); else if (clipsOf(pid, key).length >= MAX_CLIPS) { show('full', h('div', { class: 'notice' }, icon('info'), h('div', null, `Aquí caben ${MAX_CLIPS} audios. ${loose ? 'Quita alguno, o cuenta lo demás por escrito.' : 'Guarda esta anotación y sigue en otra.'}`))); foot(b('filled', 'voz-cancel', '', 'Entendido', () => api.close())); } else choose();
  return api;
}
