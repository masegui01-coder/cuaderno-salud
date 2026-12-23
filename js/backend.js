// Where the notebook lives: one Supabase project, reached in one of two ways.
//  · web:   the family's page, with supabase-js and each person's own sign-in (the database's rules decide what they see).
//  · owner: the Claude notebook, through the Supabase connector's execute_sql, as the project's owner.
// Either way store.js gets the same small interface: collection(name).onSnapshot, collection(name).doc().set, doc(path).update.

import { SUPABASE_URL } from './config.js';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAMP = /^[0-9T:.+\- Z]{10,40}$/;

export const newId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(15));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_');
};

export const projectRef = () => {
  try { return new URL(SUPABASE_URL).hostname.split('.')[0]; } catch { return ''; }
};

/**
 * The db interface over a source: { rows(since), insert(coll, id, data), merge(id, patch), subscribe?(onChange) }.
 * Every row is { id, coll, data, updated_at }. One reader serves all collections; it asks only for what changed.
 */
export function makeDb(source, { pollMs = 20000 } = {}) {
  const rows = new Map();          // id → row
  const listeners = new Map();     // coll → Set of { next, fail }
  let since = '';
  let gen = 0;                     // changes when everything is read again
  let started = false, pulling = null, again = false, timer = 0, soonTimer = 0, bad = false;
  // A burst of writes (a valoración and its tests) brings one read afterwards, not one per write.
  const soon = () => { clearTimeout(soonTimer); soonTimer = setTimeout(pull, 400); };

  function emit(colls) {
    for (const coll of colls) {
      const docs = [];
      for (const r of rows.values()) if (r.coll === coll) docs.push({ id: r.id, data: () => r.data });
      for (const l of listeners.get(coll) || []) l.next({ docs, metadata: { fromCache: false } });
    }
  }
  function fail(e) { for (const set of listeners.values()) for (const l of set) l.fail?.(e); }

  async function pull() {
    if (pulling) { again = true; return pulling; }
    pulling = (async () => {
      const first = !since, mine = gen;
      // A change written a moment before another can become visible after it: each read looks a little way back.
      const from = since && since !== '0' && !Number.isNaN(Date.parse(since)) ? new Date(Date.parse(since) - 15000).toISOString() : since;
      const got = await source.rows(from);
      if (mine !== gen) return;
      const touched = new Set(first ? listeners.keys() : []);
      for (const r of got) {
        if (!r || !ID.test(r.id) || typeof r.coll !== 'string') continue;
        const own = r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : {};
        // When and by whom it was written come from the database, never from what the writer put in the data.
        const data = { ...own, _at: STAMP.test(String(r.created_at || '')) ? new Date(r.created_at).toISOString() : '', _by: UUID.test(String(r.created_by || '')) ? r.created_by : '' };
        const old = rows.get(r.id);
        const stamp = String(r.updated_at || '');
        if (old && old.updated_at === stamp) continue;
        rows.set(r.id, { id: r.id, coll: r.coll, data, updated_at: stamp });
        touched.add(r.coll);
        if (stamp > since) since = stamp;
      }
      if (first && !since) since = '0';   // an empty project: from now on, only changes
      emit(touched);
    })().then(() => { bad = false; }, (e) => { bad = true; fail(e); }).finally(() => {
      pulling = null;
      if (again) { again = false; pull(); }
    });
    return pulling;
  }

  /** Starts over: the notebooks this account sees have changed, so what was read before no longer tells what there is. */
  async function restart() {
    gen++; rows.clear(); since = '';
    // (a read that had begun before is no longer listened to; one that was waiting for it starts from nothing, as it should)
    while (pulling) await pulling.catch(() => {});
    if (!since) await pull();
  }

  function start() {
    if (started) return;
    started = true;
    pull();
    source.subscribe?.(() => pull());
    const tick = () => { if (!document.hidden) pull(); timer = setTimeout(tick, pollMs); };
    timer = setTimeout(tick, pollMs);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) pull(); });
  }

  return {
    collection(coll) {
      return {
        doc(fixed) {
          const id = typeof fixed === 'string' && ID.test(fixed) ? fixed : newId();
          return { id, set: async (data) => { await source.insert(coll, id, clean(data)); soon(); } };
        },
        onSnapshot(next, onError) {
          if (!listeners.has(coll)) listeners.set(coll, new Set());
          const l = { next, fail: onError };
          listeners.get(coll).add(l);
          if (started && since) emit([coll]);
          start();
          return () => listeners.get(coll)?.delete(l);
        },
      };
    },
    doc(path) {
      const [, id] = path.split('/');
      return { update: async (patch) => { await source.merge(id, clean(patch)); soon(); } };
    },
    // A read that starts now (one already under way may have begun before the latest change).
    // Resolves when that read has arrived, and throws when it could not be made.
    refresh: async () => { if (pulling) await pulling.catch(() => {}); await pull(); if (bad) throw { code: 'unavailable' }; },
    restart,
    stop: () => clearTimeout(timer),
  };
}

/**
 * Text Postgres cannot store (a NUL character, half of an emoji) would make a note unsaveable for good:
 * it is cleaned before saving. Server-side fields (_at, _by) are never sent back.
 */
export function clean(v) {
  if (typeof v === 'string') {
    const s = v.replace(/\u0000/g, '');
    return typeof s.toWellFormed === 'function' ? s.toWellFormed() : s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
  }
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (k !== '_at' && k !== '_by') out[clean(k)] = clean(x);
    return out;
  }
  return v;
}

/** True when two documents hold the same, whatever the order of their keys. */
export function same(a, b) {
  const flat = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, key) => { o[key] = x[key]; return o; }, {}) : x));
  return flat(a) === flat(b);
}

// ---------- Pictures ----------
const toB64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
const fromB64 = (b64, mime) => {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
};

const IMAGES = ['image/jpeg', 'image/png'];
export const AUDIO_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/aac'];
// An audio is stored in parts small enough to travel, one by one, inside a connector query (2 MB) and back.
export const AUDIO_PART = 720 * 1024;
export const AUDIO_PARTS = 16;
export const AUDIO_MAX = AUDIO_PART * AUDIO_PARTS;   // about 11 MB: ten minutes of a phone's voice note with room to spare

// What kind of audio a file is.
/** The stored type of an audio, read from its first bytes (never from its name), or '' if it is not one we keep. */
export function sniff(b) {
  const at = (i, ...xs) => xs.every((x, k) => b[i + k] === x);
  if (b.length < 12) return '';
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return 'audio/webm';
  if (at(0, 0x4f, 0x67, 0x67, 0x53) && b[4] === 0 && (b[5] & 2) === 2) return 'audio/ogg';
  if (at(4, 0x66, 0x74, 0x79, 0x70) && b[0] === 0 && b[1] === 0) return 'audio/mp4';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x41, 0x56, 0x45)) return 'audio/wav';
  if (at(0, 0x49, 0x44, 0x33) || (b[0] === 0xff && [0xfb, 0xfa, 0xf3, 0xf2, 0xe3, 0xe2].includes(b[1]))) return 'audio/mpeg';
  if (b[0] === 0xff && [0xf1, 0xf0, 0xf9, 0xf8].includes(b[1])) return 'audio/aac';
  return '';
}
export const sniffBlob = async (blob) => sniff(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));

/**
 * Pictures and audio live in the database itself, so the Claude notebook can read them through the connector.
 * The two never mix: `get` only hands back images (what Claude reads), `getAudio` only audio.
 */
export function makeAssets(source) {
  const one = async (id) => {
    if (!ID.test(id)) throw { code: 'not_found' };
    const b = await source.getBlob(id);
    if (!b?.b64) throw { code: 'not_found' };
    return b;
  };
  return {
    async upload(blob, { type } = {}) {
      const mime = type === 'image/png' ? 'image/png' : 'image/jpeg';
      const id = newId();
      await source.putBlob(id, mime, await toB64(blob));
      return { id, url: URL.createObjectURL(blob) };
    },
    async get(id) {
      const b = await one(id);
      if (!IMAGES.includes(b.mime || 'image/jpeg')) throw { code: 'not_image' };
      return fromB64(b.b64, b.mime || 'image/jpeg');
    },
    /**
     * Saves an audio in order, part by part. `done` holds the ids already saved, so a second attempt goes on where
     * the first one stopped. Resolves the ids of all its parts, the first one first.
     */
    async uploadAudio(blob, mime, done = [], onPart) {
      if (!AUDIO_TYPES.includes(mime)) throw { code: 'unsupported_type' };
      if (blob.size > AUDIO_MAX) throw { code: 'too_large' };
      const count = Math.max(1, Math.ceil(blob.size / AUDIO_PART));
      let again = false;
      for (let i = done.length; i < count; i++) {
        onPart?.(i + 1, count);
        // A part that may have arrived although the reply was lost is sent again under the same id: it cannot be saved twice.
        const id = (done.trying ||= newId());
        try {
          await source.putBlob(id, mime, await toB64(blob.slice(i * AUDIO_PART, (i + 1) * AUDIO_PART)), i ? { partOf: done[0], seq: i } : null);
        } catch (e) {
          // An audio begun too long ago (or by another session) cannot be continued: it is sent again from its start.
          if (i && !again && /no continúa ningún audio|se guardan en orden/i.test(e?.message || '')) { again = true; done.length = 0; done.trying = null; i = -1; continue; }
          if (!/duplicate key|blobs_pkey/i.test(e?.message || '')) throw e;
        }
        done.trying = null;
        done.push(id);
      }
      return [...done];
    },
    async getAudio(ids, mime) {
      const parts = [];
      for (const id of ids) {
        const b = await one(id);
        if (!AUDIO_TYPES.includes(b.mime)) throw { code: 'not_audio' };
        parts.push(fromB64(b.b64, b.mime));
        mime ||= b.mime;
      }
      if (!parts.length) throw { code: 'not_found' };
      return new Blob(parts, { type: AUDIO_TYPES.includes(mime) ? mime : parts[0].type });
    },
  };
}

// ---------- Owner: the Supabase connector ----------
// A literal that no text can close early: dollar quoting with a tag the text does not contain.
export function lit(text) {
  const s = String(text);
  let tag;
  do tag = 'q' + Math.random().toString(36).slice(2, 8); while (s.includes(`$${tag}$`));
  return `$${tag}$${s}$${tag}$`;
}

/**
 * Every owner query is wrapped so that the database answers with ONE value: the rows as JSON, in base64url, between
 * two markers. Whatever the connector wraps around it (notes about untrusted data, tags, a JSON string, an object),
 * the rows themselves cannot break out of that value: base64url has no quotes, tags or brackets. So nothing a family
 * member writes can change what the notebook reads.
 */
const OPEN = 'CUADERNO:', CLOSE = ':FIN';
export const wrapQuery = (query) =>
  `with r as (${query}) select '${OPEN}' || translate(encode(convert_to(coalesce((select json_agg(r)::text from r), '[]'), 'UTF8'), 'base64'), E'+/\\n', '-_') || '${CLOSE}' as out`;

export function sqlRows(result) {
  const text = typeof result === 'string' ? result : JSON.stringify(result ?? null);
  const found = new Set([...text.matchAll(/CUADERNO:([A-Za-z0-9_=-]*):FIN/g)].map((m) => m[1]));
  if (found.size !== 1) throw { code: 'bad_reply' };
  let rows;
  try {
    const b64 = [...found][0].replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    rows = JSON.parse(new TextDecoder().decode(bytes));
  } catch { throw { code: 'bad_reply' }; }
  if (!Array.isArray(rows) || !rows.every((r) => r && typeof r === 'object' && !Array.isArray(r))) throw { code: 'bad_reply' };
  return rows;
}

const OWNER_PAGE = 250;          // rows at most per reply
const OWNER_BYTES = 1500000;     // and about this much data (one larger row still comes on its own)
const UTC = (col, us) => `to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS${us ? '.US' : ''}"Z"')`;

export function ownerSource(mcp, project) {
  const sql = async (query) => {
    let res;
    try { res = await mcp.callTool('Supabase', 'execute_sql', { project_id: project, query: wrapQuery(query) }); } catch (e) {
      const transport = /fetch|network|timed? ?out|ECONN|socket|offline|connection (terminated|closed|reset|refused)/i.test(e?.message || '');
      const code = e?.code === 'server_not_connected' ? 'not_connected' : transport ? 'unavailable' : e?.code === 'tool_error' ? 'sql' : e?.code || 'unavailable';
      throw { code, message: e?.message };
    }
    if (res?.isError) {
      const message = (res.content || []).map((c) => c.text).join(' ').slice(0, 600);
      throw { code: /demasiado grande/i.test(message) ? 'too_big' : /cuenta no está aprobada/i.test(message) ? 'no_account' : /fetch failed|network|timed? ?out|ECONN|socket hang up|connection (terminated|closed|reset|refused)/i.test(message) ? 'unavailable' : 'sql', message };
    }
    return sqlRows(res);
  };
  return {
    sql,
    // In pages, oldest change first, so a big notebook never arrives as one huge reply and nothing is cut off.
    async rows(since) {
      const out = [];
      let after = null;
      for (;;) {
        const where = [];
        if (since && STAMP.test(since) && since !== '0') where.push(`updated_at >= ${lit(since)}::timestamptz`);
        if (after) where.push(`(updated_at, id) > (${lit(after.updated_at)}::timestamptz, ${lit(after.id)})`);
        const page = await sql(`select id, coll, data, stamp as updated_at, created_at, created_by, total from (
            select id, coll, data, ${UTC('updated_at', true)} as stamp, ${UTC('created_at', true)} as created_at, created_by,
              sum(octet_length(data::text)) over (order by updated_at, id) as acc, row_number() over (order by updated_at, id) as rn, count(*) over () as total
            from (select * from public.items${where.length ? ' where ' + where.join(' and ') : ''} order by updated_at, id limit ${OWNER_PAGE}) s
          ) t where acc <= ${OWNER_BYTES} or rn = 1 order by rn`);
        out.push(...page);
        const last = page[page.length - 1];
        const total = Number(page[0]?.total || 0);
        const more = page.length < total || total === OWNER_PAGE;
        if (!more || !last || !STAMP.test(String(last.updated_at)) || !ID.test(String(last.id))) return out;
        after = last;
      }
    },
    // An id that is already there is an earlier try whose reply was lost: saved, if it holds exactly this.
    insert: async (coll, id, data) => {
      const made = await sql(`insert into public.items (id, coll, data) values (${lit(id)}, ${lit(coll)}, ${lit(JSON.stringify(data))}::jsonb) on conflict (id) do nothing returning id`);
      if (made.length) return;
      const cur = (await sql(`select coll, data from public.items where id = ${lit(id)}`))[0];
      if (!cur || cur.coll !== coll || !same(cur.data, data)) throw { code: 'exists' };
    },
    merge: (id, patch) => sql(`update public.items set data = data || ${lit(JSON.stringify(patch))}::jsonb where id = ${lit(id)} returning id`),
    putBlob: (id, mime, b64, part) => sql(part && ID.test(part.partOf) && Number.isInteger(part.seq)
      ? `insert into public.blobs (id, mime, b64, part_of, seq) values (${lit(id)}, ${lit(mime)}, ${lit(b64)}, ${lit(part.partOf)}, ${part.seq}) on conflict (id) do nothing returning id`
      : `insert into public.blobs (id, mime, b64) values (${lit(id)}, ${lit(mime)}, ${lit(b64)}) on conflict (id) do nothing returning id`),
    getBlob: async (id) => (await sql(`select mime, b64 from public.blobs where id = ${lit(id)}`))[0] || null,
    names: async () => (await sql(`select user_id, name from public.members where status = 'aprobado'`)).filter((m) => UUID.test(String(m.user_id))),
    // Who sees each notebook, and which account is the one that runs it: this page shows only what that account sees.
    people: async () => (await sql(`select s.pid, s.user_id, m.name, s.role, m.status = 'aprobado' as active, public.was_owner(s.pid, s.user_id) as was from public.shares_now s join public.members m on m.user_id = s.user_id`)).filter((r) => UUID.test(String(r.user_id))),
    manager: async () => String((await sql(`select user_id from public.members where manager and status = 'aprobado'`))[0]?.user_id || ''),
    setManager: (userId) => { if (!UUID.test(userId)) throw { code: 'bad_input' }; return sql(`select public.manager_set(${lit(userId)}::uuid)`); },
    share: (pid, userId, role) => { if (!UUID.test(userId) || !ID.test(pid)) throw { code: 'bad_input' }; return sql(`select public.share_set((select user_id from public.members where manager), ${lit(pid)}, ${lit(userId)}::uuid, ${lit(role)})`); },
    noOwner: async () => (await sql(`select i.data ->> 'name' as name from public.items i where coll = 'profiles' and not exists (select 1 from public.shares s where s.pid = i.id) order by created_at limit 50`)).map((r) => String(r.name || '')),
    // Everyone already decided, and the pending accounts oldest first: a flood of sign-ups never hides the real ones.
    members: async () => (await sql(`select user_id, email, name, status, manager, seed, old_name, relinked_at is not null as relinked, ${UTC('created_at')} as created_at from (
        (select * from public.members where status <> 'pendiente' order by created_at desc limit 300)
        union all (select * from public.members where status = 'pendiente' order by created_at asc limit 200)) m`))
      .filter((m) => UUID.test(String(m.user_id)))
      .map((m) => ({ user_id: m.user_id, email: String(m.email || ''), name: String(m.name || ''), status: String(m.status || 'pendiente'), manager: m.manager === true, seed: UUID.test(String(m.seed)) ? m.seed : '', old_name: String(m.old_name || ''), relinked: m.relinked === true, created_at: String(m.created_at || '') })),
    // A turn on a piece of work (a valoración, a reading) that no other open notebook is doing; it lapses after 3 minutes unless the notebook doing it renews it (every minute).
    claim: async (key, holder) => (await sql(`insert into public.claims (key, holder, at) values (${lit(key)}, ${lit(holder)}, now())
        on conflict (key) do update set holder = excluded.holder, at = now()
        where claims.at < now() - interval '3 minutes' or claims.holder = excluded.holder returning key`)).length === 1,
    release: (key, holder) => sql(`update public.claims set at = '-infinity' where key = ${lit(key)} and holder = ${lit(holder)} returning key`),
    decide: (userId, status) => {
      if (!UUID.test(userId) || !['aprobado', 'rechazado', 'pendiente'].includes(status)) throw { code: 'bad_input' };
      return sql(`update public.members set status = ${lit(status)}, decided_at = now() where user_id = ${lit(userId)}::uuid returning user_id`);
    },
  };
}

/** The code an account is approved with. It changes when Google takes over an account that already existed (members.seed). */
export const approvalCode = (m) => memberCode(m?.seed || m?.user_id || m?.id);
/** A short code anyone can read aloud: tells an account from another one with the same name. */
export const memberCode = (userId) => {
  const hex = String(userId || '').replace(/[^0-9a-f]/gi, '').slice(0, 8);
  if (hex.length < 8) return '';
  return String(parseInt(hex, 16) % 1000000).padStart(6, '0').replace(/^(\d{3})(\d{3})$/, '$1 $2');
};

// ---------- Family web: supabase-js ----------
const PAGE = 1000;
export function webSource(sb) {
  const check = ({ data, error }) => {
    if (error) throw { code: /demasiado grande/i.test(error.message || '') ? 'too_big' : /cuenta no está aprobada/i.test(error.message || '') ? 'no_account' : /demasiad[ao]s .* seguid/i.test(error.message || '') ? 'resource_exhausted' : /permission|row-level|policy/i.test(error.message || '') ? 'denied' : 'unavailable', message: error.message };
    return data;
  };
  return {
    async rows(since) {
      const out = [];
      for (let from = 0; ; from += PAGE) {
        let q = sb.from('items').select('id, coll, data, updated_at, created_at, created_by').order('updated_at').order('id').range(from, from + PAGE - 1);
        if (since && since !== '0') q = q.gte('updated_at', since);
        const page = check(await q) || [];
        out.push(...page.map((r) => ({ ...r, updated_at: new Date(r.updated_at).toISOString() })));
        if (page.length < PAGE) return out;
      }
    },
    async insert(coll, id, data) {
      const res = await sb.from('items').insert({ id, coll, data });
      // An id that is already there is an earlier try whose reply was lost: saved, if it holds exactly this.
      if (res.error && (res.error.code === '23505' || /duplicate key|items_pkey/i.test(res.error.message || ''))) {
        const cur = check(await sb.from('items').select('coll, data').eq('id', id).maybeSingle());
        if (cur && cur.coll === coll && same(cur.data, data)) return;
        throw { code: 'exists' };
      }
      check(res);
    },
    async merge(id, patch) {
      const cur = check(await sb.from('items').select('data').eq('id', id).maybeSingle());
      if (!cur) throw { code: 'denied' };
      const rows = check(await sb.from('items').update({ data: { ...cur.data, ...patch } }).eq('id', id).select('id'));
      if (!rows?.length) throw { code: 'denied' };
    },
    putBlob: async (id, mime, b64, part) => { check(await sb.from('blobs').insert(part ? { id, mime, b64, part_of: part.partOf, seq: part.seq } : { id, mime, b64 })); },
    getBlob: async (id) => check(await sb.from('blobs').select('mime, b64').eq('id', id).maybeSingle()),
    names: async () => (check(await sb.rpc('member_names')) || []).filter((m) => UUID.test(String(m.user_id))),
    people: async () => (check(await sb.rpc('notebook_people')) || []).filter((r) => UUID.test(String(r.user_id))),
    share: async (pid, userId, role) => { check(await sb.rpc('share_notebook', { p_pid: pid, p_user: userId, p_role: role })); },
    subscribe(onChange) {
      try { sb.channel('cuaderno').on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, () => onChange()).subscribe(); } catch { /* polling still runs */ }
    },
  };
}
