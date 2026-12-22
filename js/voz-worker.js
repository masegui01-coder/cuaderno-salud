// The speech model, off the page's own thread so nothing freezes while it listens. Started and told what to load by
// voz.js; it only ever receives sound that is already decoded, and answers with text.

let asr = null;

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
      const out = await asr(data.pcm, { language: data.language, task: 'transcribe', return_timestamps: false });
      postMessage({ type: 'text', id: data.id, text: Array.isArray(out) ? out.map((x) => x.text).join(' ') : out.text });
    } catch (e) { postMessage({ type: 'error', id: data.id, message: String(e?.message || e) }); }
  }
};
