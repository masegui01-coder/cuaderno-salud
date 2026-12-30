// Speech to text, on the person's own device. No audio ever leaves it: Whisper runs in the browser (transformers.js,
// served by this same site, inside a Worker), and only its weights are downloaded, once, from the model host.
//
// The rest of the app sees a small interface:
//   decodeAudio(blob)            → { pcm: Float32Array at 16 kHz mono, secs }
//   transcribe(pcm, { onStep })  → text (Spanish), or throws { code }      onStep({ phase: 'load' | 'run', done, total })
//                                  (a stretch nobody could make out is GAP in the text, never invented words)
//   sniff(bytes)                 → the audio type a file really is, by its first bytes
// Tests put their own engine in window.__VOZ_ENGINE: { load(onLoad, signal), run(pcm, signal) }.

// ---------- The model: everything about it is here ----------
export const ENGINE = {
  host: 'https://huggingface.co',            // where the weights come from (the only thing fetched from another site)
  model: 'onnx-community/whisper-base',      // multilingual Whisper «base»: the smallest that writes Spanish well enough
  language: 'spanish',                       // always Spanish: nothing is guessed from the first seconds
  // Always WebAssembly with the small (8-bit) files: the same on every phone, and a third of the size of the GPU ones.
  dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
  // The runtime that travels with the app: its file, its real size, and what it weighs on the wire (compressed).
  runtime: { file: 'ort-wasm-simd-threaded.asyncify.wasm', bytes: 26861777, wire: 7e6 },
  // Megabytes of the one-off download, as told to the person before it starts. Measured: 79.7 MB of weights plus
  // about 7 MB of runtime. Once it starts, the bar counts what really arrives.
  approxMB: 90,
};
export const RATE = 16000;
export const MAX_SECS = 300;          // a recording stops by itself at five minutes
export const MAX_FILE_SECS = 600;     // an audio that is uploaded: ten minutes
const WINDOW = 28;                    // seconds per piece: Whisper hears 30 at most
const SEEK = 8;                       // how far back from the end of a piece a quiet moment is looked for

// What kind of audio a file is, by its first bytes: kept with the code that stores audio, and offered here too.
import { sniff, sniffBlob } from './backend.js';
import { loopOf, unlooped, GAP } from './repite.js';
export { sniff, sniffBlob };

// ---------- Decoding to what Whisper hears: 16 kHz, one channel ----------
const VENDOR = new URL('../vendor/voz/', import.meta.url).href;

function webDecode(buf) {
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Offline) return Promise.reject(new Error('no web audio'));
  let ctx;
  try { ctx = new Offline(1, 1, RATE); } catch { ctx = new Offline(1, 1, 44100); }   // an old Safari will not go below 22 kHz
  return new Promise((ok, bad) => { const p = ctx.decodeAudioData(buf, ok, bad); p?.then?.(ok, bad); });
}

let oggReady;
function loadOgg() {
  oggReady ||= new Promise((ok, bad) => {
    const s = document.createElement('script');
    s.src = VENDOR + 'ogg-opus-decoder.min.js';
    s.onload = () => (window['ogg-opus-decoder']?.OggOpusDecoder ? ok(window['ogg-opus-decoder']) : bad(new Error('ogg')));
    s.onerror = () => bad(new Error('ogg'));
    document.head.append(s);
  });
  oggReady.catch(() => { oggReady = null; });
  return oggReady;
}
// WhatsApp's voice notes are Ogg Opus, which Safari could not open until recently: they are decoded here instead.
async function oggDecode(bytes) {
  const { OggOpusDecoder } = await loadOgg();
  const dec = new OggOpusDecoder();
  await dec.ready;
  try {
    const out = await dec.decodeFile(bytes);
    if (!out.samplesDecoded) throw new Error('empty');
    return { sampleRate: out.sampleRate, numberOfChannels: out.channelData.length, length: out.samplesDecoded, getChannelData: (i) => out.channelData[i] };
  } finally { dec.free(); }
}

/** One channel at 16 kHz, whatever came in. Going down in rate, each new sample is the mean of the ones it replaces. */
export function toMono16k(audio) {
  const n = audio.length, ch = audio.numberOfChannels;
  let mono = audio.getChannelData(0);
  if (ch > 1) {
    mono = new Float32Array(n);
    for (let c = 0; c < ch; c++) { const d = audio.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / ch; }
  }
  if (audio.sampleRate === RATE) return mono;
  const k = audio.sampleRate / RATE;
  const out = new Float32Array(Math.floor(n / k));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * k), b = Math.max(a + 1, Math.min(n, Math.floor((i + 1) * k)));
    let sum = 0;
    for (let j = a; j < b; j++) sum += mono[j];
    out[i] = sum / (b - a);
  }
  return out;
}

/** Opens an audio of any kind the browser (or the Ogg decoder that travels with the app) understands. Throws { code: 'format' }. */
export async function decodeAudio(blob) {
  const buf = await blob.arrayBuffer();
  let audio;
  try { audio = await webDecode(buf.slice(0)); } catch {
    if (sniff(new Uint8Array(buf.slice(0, 16))) !== 'audio/ogg') throw { code: 'format' };
    try { audio = await oggDecode(new Uint8Array(buf)); } catch { throw { code: 'format' }; }
  }
  if (!audio?.length) throw { code: 'format' };
  const pcm = toMono16k(audio);
  return { pcm, secs: pcm.length / RATE };
}

/** Several stretches recorded one after another, as one sound with a breath between them. Throws { code: 'format' }. */
export async function joined(blobs) {
  const parts = [];
  for (const b of blobs) { const { pcm } = await decodeAudio(b); if (parts.length) parts.push(new Float32Array(RATE * 0.4)); parts.push(pcm); }
  const pcm = new Float32Array(parts.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of parts) { pcm.set(x, at); at += x.length; }
  return { pcm, secs: pcm.length / RATE, blob: voiceBlob(pcm) };
}

/** The same in half the space (G.711 µ-law, eight bits a sample: how the telephone carries a voice), to be kept. */
export function voiceBlob(pcm, rate = RATE) {
  const n = pcm.length, v = new DataView(new ArrayBuffer(58 + n + (n % 2)));
  const put = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  put(0, 'RIFF'); v.setUint32(4, v.byteLength - 8, true); put(8, 'WAVEfmt '); v.setUint32(16, 18, true); v.setUint16(20, 7, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); v.setUint16(36, 0, true);
  put(38, 'fact'); v.setUint32(42, 4, true); v.setUint32(46, n, true); put(50, 'data'); v.setUint32(54, n, true);
  for (let i = 0; i < n; i++) {
    const x = Math.max(-1, Math.min(1, pcm[i])) * 32767, sign = x < 0 ? 0x80 : 0, m = Math.min(32635, Math.abs(x)) + 132 | 0;
    const e = 24 - Math.clz32(m);
    v.setUint8(58 + i, ~(sign | (e << 4) | ((m >> (e + 3)) & 15)) & 255);
  }
  return new Blob([v], { type: 'audio/wav' });
}

/** A WAV file from decoded sound: what any browser can play when it cannot play the original. */
export function wavBlob(pcm, rate = RATE) {
  const v = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const put = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  put(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); put(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); put(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  return new Blob([v], { type: 'audio/wav' });
}

// ---------- Long audio goes in pieces, cut where nobody is speaking ----------
/** Where to cut `pcm` so that every piece is at most WINDOW seconds: at the quietest moment of the last seconds of each. */
export function cuts(pcm, rate = RATE, window = WINDOW, back = SEEK) {
  const out = [0];
  const win = Math.floor(window * rate), seek = Math.floor(back * rate), frame = Math.floor(rate * 0.1);
  while (pcm.length - out[out.length - 1] > win) {
    const from = out[out.length - 1] + win - seek, to = out[out.length - 1] + win;
    let best = to, low = Infinity;
    for (let i = from; i + frame <= to; i += frame) {
      let e = 0;
      for (let j = i; j < i + frame; j += 4) e += pcm[j] * pcm[j];
      if (e < low) { low = e; best = i + (frame >> 1); }
    }
    out.push(best);
  }
  out.push(pcm.length);
  return out;
}

// ---------- Silence is not given to Whisper: over nothing it makes words up ----------
const loud = (pcm, a, b) => { let e = 0; for (let j = a; j < b; j++) e += pcm[j] * pcm[j]; return Math.sqrt(e / Math.max(1, b - a)); };
/** The same sound with its long silences (over a second and a half) made short, or an empty one if nothing sounds at all. */
export function pressed(pcm, rate = RATE) {
  const f = Math.floor(rate * 0.03), n = Math.floor(pcm.length / f);
  if (n < 10) return pcm;
  const level = new Float32Array(n);
  for (let i = 0; i < n; i++) level[i] = loud(pcm, i * f, (i + 1) * f);
  const sorted = Float32Array.from(level).sort(), low = sorted[Math.floor(n * 0.1)];
  if (sorted[Math.max(0, n - 7)] < 0.0006) return new Float32Array(0);   // (not even a fifth of a second of anything)
  // How loud the voice usually is: the middle of what stands out from the room, so that neither one word in a minute
  // of quiet nor a bang next to someone who talks low is measured wrong.
  const over = sorted.findIndex((x) => x > Math.max(0.0006, low * 3)), voice = sorted[over < 0 || n - over < 7 ? Math.floor(n * 0.98) : Math.floor((over + n) / 2)];
  // Quiet is far under that voice, or a little over the noise of the room (never near the voice itself).
  const quiet = Math.max(voice * 0.04, Math.min(low * 1.8, voice * 0.3));
  const margin = 10, long = 50, out = [];   // frames: 0.3 s on each side of what is said; 1.5 s
  let from = 0, i = 0;
  while (i < n) {
    if (level[i] > quiet) { i++; continue; }
    let j = i;
    while (j < n && level[j] <= quiet) j++;
    if (j - i >= long) { out.push(pcm.subarray(from * f, (i + margin) * f)); from = j - margin; }
    i = j;
  }
  if (!out.length) return pcm;
  out.push(pcm.subarray(from * f));
  const all = new Float32Array(out.reduce((s, x) => s + x.length, 0));
  let at = 0;
  for (const x of out) { all.set(x, at); at += x.length; }
  return all;
}

/** Whisper writes these when there is only noise or silence: they are not something the person said. */
const NOISE = /^\s*(?:\[[^\]]*\]|\([^)]*\)|♪+|\*[^*]*\*|subt[ií]tulos? (?:realizados? )?por[^.]*\.?|gracias por ver(?: el v[ií]deo)?\.?|¡?suscr[ií]bete!?\.?)\s*$/i;
export const tidy = (text) => String(text || '').replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
const said = (text) => { const t = tidy(text); return NOISE.test(t) ? '' : t; };

// ---------- The engine: a Worker with the model in it ----------
let worker = null, loaded = null, calls = new Map(), seq = 0, onLoad = null;
let endLoad = null;   // settles the load that is under way, so that stopping it is noticed at once

/** Megabytes the person is told about before the first download. */
export const approxMB = () => ENGINE.approxMB;

/** Stops everything: the Worker goes, the load under way ends as cancelled, and so does whatever was being heard. */
function stopWorker() {
  worker?.terminate();
  worker = null; loaded = null;
  const end = endLoad; endLoad = null;
  end?.({ code: 'cancelled' });
  for (const c of calls.values()) c.bad({ code: 'cancelled' });
  calls = new Map();
}

// Why the engine could not start, told apart as far as its message allows.
function codeOf(message) {
  const m = String(message || '');
  if (/failed to fetch|networkerror|load failed|network|fetch|content security|csp|blocked|401|403|404|5\d\d|could not locate file/i.test(m)) return 'download';
  if (/memory|allocation|out of bounds|rangeerror|aborted\(|oom/i.test(m)) return 'memory';
  return 'engine';
}

/** Starts one Worker and loads the model in it. Whatever ends this load cleans up after itself, and only itself. */
function startWorker() {
  return new Promise((ready, fail) => {
    let w, stall;
    try { w = new Worker(new URL('./voz-worker.js', import.meta.url), { type: 'module' }); } catch (e) { fail({ code: 'engine', message: e?.message }); return; }
    worker = w;
    const bad = (why) => {
      clearTimeout(stall);
      if (endLoad === bad) endLoad = null;
      w.terminate();
      if (worker === w) worker = null;
      fail(why);
    };
    endLoad = bad;
    // Nothing arriving for three minutes means the download has stalled.
    const alive = () => { clearTimeout(stall); stall = setTimeout(() => bad({ code: 'download', message: 'stalled' }), 180000); };
    alive();
    w.onerror = (e) => bad({ code: codeOf(e?.message), message: e?.message || 'worker' });
    w.onmessage = ({ data }) => {
      if (data.type === 'progress') { alive(); onLoad?.(data.done, data.total); }
      else if (data.type === 'ready') { clearTimeout(stall); if (endLoad === bad) endLoad = null; ready(); }
      else if (data.type === 'failed') bad({ code: codeOf(data.message), message: data.message });
      else if (data.type === 'text') { calls.get(data.id)?.ok({ text: data.text, cut: data.cut }); calls.delete(data.id); }
      else if (data.type === 'error') { calls.get(data.id)?.bad({ code: codeOf(data.message) === 'memory' ? 'memory' : 'engine', message: data.message }); calls.delete(data.id); }
    };
    w.postMessage({ type: 'load', host: ENGINE.host, model: ENGINE.model, dtype: ENGINE.dtype, runtime: ENGINE.runtime, vendor: VENDOR });
  });
}

const real = {
  /** Gets the model ready (downloading it the first time). A load that fails is forgotten, so the next try starts clean. */
  load(report) {
    onLoad = report;
    if (!loaded) {
      const mine = loaded = startWorker();
      mine.catch(() => { if (loaded === mine) loaded = null; });
    }
    return loaded;
  },
  run(pcm) {
    return new Promise((ok, bad) => {
      if (!worker) { bad({ code: 'engine', message: 'no worker' }); return; }
      const id = ++seq;
      calls.set(id, { ok, bad });
      worker.postMessage({ type: 'run', id, pcm, language: ENGINE.language }, [pcm.buffer]);
    });
  },
  stop: stopWorker,
};
const engine = () => window.__VOZ_ENGINE || real;

const READY = 'csf.voz';
/** True once this device has downloaded the model: the first-download notice is not shown again. */
export const engineKnown = () => { try { return localStorage.getItem(READY) === ENGINE.model; } catch { return false; } };

/**
 * Turns decoded sound into Spanish text. Throws { code }: cancelled · download (the model could not be fetched) ·
 * memory · engine · empty (nothing intelligible was said) · garbled (someone speaks, but most of it cannot be made out).
 */
export async function transcribe(pcm, { onStep, signal } = {}) {
  const eng = engine();
  const gone = () => { if (signal?.aborted) throw { code: 'cancelled' }; };
  // Stopping is immediate: the Worker goes, and this function stops waiting even if the engine never answers.
  let quit;
  const stopped = new Promise((_, bad) => { quit = () => bad({ code: 'cancelled' }); });
  stopped.catch(() => {});
  const abort = () => { quit(); eng.stop?.(); };
  signal?.addEventListener('abort', abort);
  // One piece. If what comes back goes round in circles (or never ended), it is not what was said: the piece is heard
  // again in two halves, and a short one that still makes no sense is left as a gap for the person to fill in.
  let lost = 0;   // seconds nobody could make out
  const hear = async (piece, depth = 0) => {
    const secs = piece.length / RATE;
    const keep = secs > 7 && (!depth || secs > 10) ? piece.slice() : null;   // (the engine takes the sound away with it)
    const out = await Promise.race([eng.run(piece, signal), stopped]);
    gone();
    const text = said(typeof out === 'string' ? out : out?.text);
    // (a loose letter or an «eh» for several seconds of sound: that is what it writes over a noise; «sí» and «no» are answers)
    if (!loopOf(text) && !out?.cut) return text && !(secs > 4 && /^[^\p{L}\p{N}]*(?:\p{L}|eh|ah|oh|m+|h+m+)[^\p{L}\p{N}]*$/iu.test(text)) ? [text] : [];
    if (!keep) {
      // What it wrote before going round in circles was heard: it stays, with a mark where it was lost.
      const kept = loopOf(text) ? unlooped(text) : `${text} ${GAP}`, words = kept.replaceAll(GAP, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
      lost += Math.max(0, secs - words / 2.2);   // (some two words a second is how people talk)
      return words > 2 ? [tidy(kept)] : [GAP];
    }
    const half = cuts(keep, RATE, secs / 2 + 1.5, 3)[1];
    return [...await hear(keep.slice(0, half), depth + 1), ...await hear(keep.slice(half), depth + 1)];
  };
  try {
    gone();
    onStep?.({ phase: 'load', done: 0, total: 0 });
    await Promise.race([eng.load((done, total) => onStep?.({ phase: 'load', done, total }), signal), stopped]);
    gone();
    try { localStorage.setItem(READY, ENGINE.model); } catch { /* private mode */ }
    pcm = pressed(pcm);
    if (!pcm.length) throw { code: 'empty' };
    const at = cuts(pcm);
    const texts = [];
    for (let i = 0; i + 1 < at.length; i++) {
      onStep?.({ phase: 'run', done: i, total: at.length - 1 });
      texts.push(...await hear(pcm.slice(at[i], at[i + 1])));
    }
    onStep?.({ phase: 'run', done: at.length - 1, total: at.length - 1 });
    const all = tidy(texts.join(' ').replaceAll(GAP, '\u0001').replace(/\u0001(?:[\s.,;]*\u0001)+/g, '\u0001').replaceAll('\u0001', GAP));
    if (!all.replaceAll(GAP, '').trim()) throw { code: lost ? 'garbled' : 'empty' };
    // (three loose words beside a gap are not an account of anything)
    if (lost > pcm.length / RATE / 2 || (lost > 4 && all.replaceAll(GAP, '').trim().split(/\s+/).length < 4)) throw { code: 'garbled', text: all };
    return all;
  } catch (e) {
    if (signal?.aborted) throw { code: 'cancelled' };
    throw e?.code ? e : { code: 'engine', message: e?.message };
  } finally { signal?.removeEventListener('abort', abort); }
}
