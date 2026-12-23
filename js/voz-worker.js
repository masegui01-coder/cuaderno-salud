// The speech model, off the page's own thread so nothing freezes while it listens. Started and told what to load by
// voz.js; it only ever receives sound that is already decoded, and answers with text.

import { loopOf } from './repite.js';

let asr = null;

/**
 * Follows what is being written, and ends it as soon as it goes round in circles instead of filling the page with the
 * same words. (Whisper's own `generate` ignores stopping criteria; it does pass a streamer on, and what that throws ends it.)
 */
const LOOP = new Error('loop');
function watcher() {
  const ids = [];
  return {
    text: '',
    put(batch) {
      for (const id of batch[0]) ids.push(id);
      if (ids.length % 12) return;
      this.text = asr.tokenizer.decode(ids, { skip_special_tokens: true });
      if (loopOf(this.text)) throw LOOP;
    },
    end() {},
  };
}

/** Fetches the runtime from this same site, telling how much has arrived (in real bytes, before any compression). */
async function fetchRuntime(url, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('fetch runtime ' + res.status);
  const reader = res.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); size += value.length;
    onBytes(size);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return all.buffer;
}

async function load({ host, model, dtype, runtime, vendor }) {
  const { pipeline, env } = await import(vendor + 'transformers.min.js');
  env.allowLocalModels = false;
  env.remoteHost = host.replace(/\/?$/, '/');
  // The bar counts everything that is downloaded: the weights (each file as the host announces it) and the runtime,
  // which counts for what it weighs on the wire.
  const files = new Map();   // file → [loaded, total]
  let engine = 0;
  const tell = () => {
    let done = engine * runtime.wire, total = runtime.wire;
    for (const [a, b] of files.values()) { done += a; total += b; }
    postMessage({ type: 'progress', done, total });
  };
  // The runtime (WebAssembly) travels with the app; one thread, because this site is not cross-origin isolated.
  env.backends.onnx.wasm.wasmPaths = vendor;
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.wasmBinary = await fetchRuntime(vendor + runtime.file, (n) => { engine = Math.min(1, n / runtime.bytes); tell(); });
  engine = 1;
  asr = await pipeline('automatic-speech-recognition', model, {
    device: 'wasm', dtype,
    progress_callback: (p) => {
      if (p.status !== 'progress' || !p.total) return;
      files.set(p.file, [p.loaded, p.total]);
      tell();
    },
  });
}

onmessage = async ({ data }) => {
  if (data.type === 'load') {
    try { await load(data); postMessage({ type: 'ready' }); } catch (e) { postMessage({ type: 'failed', message: String(e?.message || e) }); }
  } else if (data.type === 'run') {
    try {
      // Nobody says more than some nine pieces of word a second: past that, it is no longer writing what it hears.
      const most = Math.min(440, Math.round(30 + data.pcm.length / 16000 * 9)), watch = watcher();
      let out;
      try {
        out = await asr(data.pcm, { language: data.language, task: 'transcribe', return_timestamps: false, max_new_tokens: most, streamer: watch });
      } catch (e) { if (e !== LOOP) throw e; postMessage({ type: 'text', id: data.id, text: watch.text, cut: true }); return; }
      const text = Array.isArray(out) ? out.map((x) => x.text).join(' ') : out.text;
      postMessage({ type: 'text', id: data.id, text, cut: asr.tokenizer.encode(text).length >= most - 4 });
    } catch (e) { postMessage({ type: 'error', id: data.id, message: String(e?.message || e) }); }
  }
};
