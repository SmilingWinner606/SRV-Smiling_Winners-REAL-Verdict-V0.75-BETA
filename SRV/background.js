// SRV background script: does every network request (host permissions get around CORS,
// e.g. Rolimons), caches results in the extension's storage, answers the content script.
// Chromium browsers run it as a service worker; Firefox as a background page, which loads
// srv-config.js, srv-core.js and srv-why.js itself (listed in its manifest, see publish.ps1).

// Extension API: Firefox's `browser` (promise-based), else Chromium's `chrome`
const ext = globalThis.browser && globalThis.browser.runtime ? globalThis.browser : globalThis.chrome;
if (typeof importScripts === "function") importScripts("srv-config.js", "srv-core.js", "srv-why.js");

const MAX_PARALLEL = 4;
let active = 0;
const waiting = [];

function slot() {
  if (active < MAX_PARALLEL) { active++; return Promise.resolve(); }
  return new Promise(r => waiting.push(r));
}
function release() {
  const next = waiting.shift();
  if (next) next(); else active--;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// opts.allow404: hand back the body of a 404 too (Rolimons answers
// {"success":false,"message":"Player not found"} with a 404 for players it never scanned).
async function fetchJson(url, opts) {
  return (await fetchOk(url, opts)).json();
}

async function fetchText(url) {
  return (await fetchOk(url)).text();
}

// opts.patient (badge requests): more tries and longer waits on rate limits, using Roblox's
// Retry-After when it sends one.
async function fetchOk(url, opts) {
  const patient = !!(opts && opts.patient);
  const tries = patient ? 7 : 4;
  for (let attempt = 0; attempt < tries; attempt++) {
    await slot();
    let res;
    try {
      // opts.login: send the browser's Roblox sign-in (badge APIs refuse signed-out requests)
      res = await fetch(url, { credentials: opts && opts.login ? "include" : "omit" });
    } finally {
      release();
    }
    if (res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get("retry-after")) * 1000;
      const backoff = Math.min(patient ? 30000 : 12000, (patient ? 3000 : 1500) * Math.pow(2, attempt));
      await sleep(retryAfter > 0 ? Math.min(retryAfter, 60000) : backoff);
      continue;
    }
    if (res.status === 404 && opts && opts.allow404) return res;
    // opts.allow: statuses that are answers, not errors (403 = private inventory, 400 = banned
    // or deleted account); the body becomes { refusedStatus }
    if (opts && opts.allow && opts.allow.includes(res.status)) {
      const status = res.status;
      return { json: async () => ({ refusedStatus: status }), text: async () => "" };
    }
    if (!res.ok) {
      // Say which request failed and what Roblox said, e.g.
      // "HTTP 400 from friends.roblox.com/v1/users/1/followers: The limit is invalid."
      let said = "";
      try { const body = await res.json(); said = body && body.errors && body.errors[0] && body.errors[0].message || ""; } catch (e) {}
      const u = new URL(url);
      const err = new Error(`HTTP ${res.status} from ${u.host}${u.pathname}${said ? ": " + said : ""}`);
      err.status = res.status;
      throw err;
    }
    return res;
  }
  throw new Error("rate limited");
}

// ---- cache ----
const inflight = new Map();

async function cached(key, hours, fn, force) {
  const k = "c:" + key;
  if (!force) {
    const got = (await ext.storage.local.get(k))[k];
    if (got && Date.now() - got.t < hours * 3600e3) return got.v;
  }
  if (inflight.has(k)) return inflight.get(k);
  const p = (async () => {
    const v = await fn();
    await ext.storage.local.set({ [k]: { t: Date.now(), v } });
    return v;
  })();
  inflight.set(k, p);
  try { return await p; } finally { inflight.delete(k); }
}

async function prune() {
  const all = await ext.storage.local.get(null);
  const old = Object.keys(all).filter(k => k.startsWith("c:") && Date.now() - all[k].t > 3 * 86400e3);
  if (old.length) await ext.storage.local.remove(old);
}
ext.runtime.onStartup.addListener(prune);
ext.runtime.onInstalled.addListener(prune);

// ---- Update notice ----
// Asks GitHub for the latest release when the browser starts, and again once the last answer is a few
// hours old. Only remembers the answer: the popup shows a link when it's newer than this copy.
// (An extension can't replace its own files, so updating stays a download.)
const versionParts = v => String(v || "").replace(/^v/i, "").split(".").map(n => parseInt(n, 10) || 0);
function isNewer(a, b) {
  const x = versionParts(a), y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}
let updateCheck = null;
async function latestRelease(force) {
  const U = SRV_CONFIG.updates;
  if (!U || !U.repo) return null;
  const { srvUpdate: saved } = await ext.storage.local.get("srvUpdate");
  if (!force && saved && Date.now() - saved.checkedAt < U.checkHours * 3600e3) return saved;
  if (updateCheck) return updateCheck;
  updateCheck = (async () => {
    try {
      const res = await fetch(`https://api.github.com/repos/${U.repo}/releases/latest`,
        { headers: { Accept: "application/vnd.github+json" }, cache: "no-store" });
      // 404 = no release published yet; anything else unexpected: try again next time
      const rel = res.ok ? await res.json() : null;
      if (!res.ok && res.status !== 404) return saved || null;
      const info = { checkedAt: Date.now(), version: rel ? String(rel.tag_name || "").replace(/^v/i, "") : null,
        url: rel ? rel.html_url : null };
      await ext.storage.local.set({ srvUpdate: info });
      return info;
    } catch (e) {
      return saved || null;   // offline: keep what we knew
    } finally { updateCheck = null; }
  })();
  return updateCheck;
}
async function updateNotice() {
  const mine = ext.runtime.getManifest().version;
  const info = await latestRelease(false);
  return info && info.version && isNewer(info.version, mine) ? { version: info.version, url: info.url, mine } : null;
}
ext.runtime.onStartup.addListener(() => { latestRelease(true); });
ext.runtime.onInstalled.addListener(() => { latestRelease(true); });

// ---- DevForum usernames -> Roblox user ids (DevForum names are Roblox names) ----
// Lookups made within 80 ms go out as one request of up to 100 names.
let nameQueue = new Map();   // lower-case name -> [resolve, reject][]
let nameTimer = null;

function lookupName(name) {
  return new Promise((resolve, reject) => {
    const key = name.toLowerCase();
    if (!nameQueue.has(key)) nameQueue.set(key, []);
    nameQueue.get(key).push([resolve, reject]);
    if (!nameTimer) nameTimer = setTimeout(flushNames, 80);
  });
}

async function flushNames() {
  nameTimer = null;
  const batch = nameQueue;
  nameQueue = new Map();
  const names = [...batch.keys()];
  for (let i = 0; i < names.length; i += 100) {
    const chunk = names.slice(i, i + 100);
    try {
      let res;
      for (let attempt = 0; attempt < 4; attempt++) {
        res = await fetch("https://users.roblox.com/v1/usernames/users", {
          method: "POST", credentials: "omit",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ usernames: chunk, excludeBannedUsers: false }),
        });
        if (res.status !== 429 && res.status < 500) break;
        await sleep(1500 * Math.pow(2, attempt));
      }
      if (!res.ok) throw new Error("HTTP " + res.status);
      const found = new Map(((await res.json()).data || []).map(u => [String(u.requestedUsername).toLowerCase(), u.id]));
      for (const n of chunk) for (const [ok] of batch.get(n)) ok(found.get(n) || null);
    } catch (e) {
      for (const n of chunk) for (const [, fail] of batch.get(n)) fail(e);
    }
  }
}

function resolveName(name) {
  return cached("name:" + name.toLowerCase(), 72, () => lookupName(name));
}

// At most 3 users are scored at once, so a forum page full of posters doesn't set off
// Roblox's rate limits all at the same moment (the ones on screen go first).
const MAX_SCORING = 3;
let scoring = 0;
const scoreQueue = [];
async function scoreSlot(fn) {
  if (scoring >= MAX_SCORING) await new Promise(r => scoreQueue.push(r));
  else scoring++;
  try { return await fn(); }
  finally { const next = scoreQueue.shift(); if (next) next(); else scoring--; }
}

async function srvFor(userId, force) {
  const C = self.SRV_CONFIG;
  // force: recompute the score and refetch the per-user data; shared group data stays cached
  const env = {
    config: C,
    fetchJson,
    fetchText,
    cached: (key, hours, fn) => cached(key, hours, fn, force && key.endsWith(":" + userId)),
  };
  // Bump the number when the scoring changes, so saved scores from the old rules are skipped
  // (result3: UGC over 500 R$ no longer counts; result4: badge gap check; result5: rank-1 staff roles)
  const result = await cached("result5:" + userId, C.cacheHours.result, () => scoreSlot(() => SRVCore.compute(userId, env)), force);
  // Explanations are written fresh on every request, so wording edits apply to saved scores too
  return { ...result, why: SRVWhy.explain(result.metrics, result.verified, result.raw) };
}

// ---- Slow checks run from popup buttons: "pg" (badge gaps) and "probe" (followers) ----
// run: false only returns an earlier result (saved 24 h); run: true does the check, saving its
// progress after every request so a rate limit can't lose it (the next run carries on).
const CHECKS = {
  pg: {
    resultKey: id => "c:badges2:" + id, stateKey: id => "c:pgstate:" + id, hours: C => C.cacheHours.badges,
    delay: (C) => C.pg.requestDelayMs,
    run: async (env, C, id, st) => {
      const user = await fetchJson(`https://users.roblox.com/v1/users/${id}`);
      return SRVCore.badgeGaps(env, C, id, Date.parse(user.created), st);
    },
    saved: st => (st.asc ? st.asc.items.length : 0) + (st.desc ? st.desc.items.length : 0),
    denied: "Badges are private, or you're not signed in to Roblox in this browser.",
  },
  probe: {
    resultKey: id => "c:probe:" + id, stateKey: id => "c:probestate:" + id, hours: C => C.cacheHours.probe,
    // A finished probe's follower list and judgements are kept, so "Do a deeper dive anyway?"
    // starts from them instead of reading the whole follower list again
    doneKey: id => "c:probedone:" + id,
    // follower-list pages go faster than the inventory checks, which Roblox rate limits sooner
    delay: (C, step) => step === "check" ? C.followerProbe.checkDelayMs : C.followerProbe.listDelayMs,
    run: (env, C, id, st, opts) => {
      if (opts.deep) st.wantDeep = true;   // remembered, so a resume after a rate limit still goes deep
      return SRVCore.probeFollowers(env, C, id, st, { deep: !!st.wantDeep });
    },
    saved: st => Object.keys(st.judged || {}).length,
    denied: "Roblox only lists followers to signed-in users: sign in to Roblox in this browser.",
  },
};
const checkProgress = new Map();   // "kind:userId" -> latest progress, for the popup's bar

// opts.deep (probe only): carry on from the last finished probe into the deeper dive
async function runCheck(kind, userId, run, opts) {
  const C = self.SRV_CONFIG, K = CHECKS[kind];
  opts = opts || {};
  if (!run) {
    const k = K.resultKey(userId);
    const got = (await ext.storage.local.get(k))[k];
    return got && Date.now() - got.t < K.hours(C) * 3600e3 ? { ...got.v, at: got.t } : null;
  }
  const fresh = v => v && Date.now() - v.t < 24 * 3600e3;
  const stateKey = K.stateKey(userId);
  const saved = (await ext.storage.local.get(stateKey))[stateKey];
  let st = fresh(saved) ? saved.v : null;
  if (!st && opts.deep && K.doneKey) {
    const done = (await ext.storage.local.get(K.doneKey(userId)))[K.doneKey(userId)];
    if (fresh(done)) st = done.v;
  }
  st = st || {};
  const env = {
    config: C, fetchJson, fetchText,
    cached: (key, hours, fn) => cached(key, hours, fn, true),
    pause: step => sleep(K.delay(C, step) || 0),                       // space requests out
    onProgress: p => checkProgress.set(kind + ":" + userId, p),
    saveState: s => ext.storage.local.set({ [stateKey]: { t: Date.now(), v: s } }),
  };
  try {
    const v = await K.run(env, C, userId, st, opts);
    await ext.storage.local.remove(stateKey);   // finished: no progress to keep
    if (K.doneKey) { delete st.wantDeep; await ext.storage.local.set({ [K.doneKey(userId)]: { t: Date.now(), v: st } }); }
    return { ...v, at: Date.now() };
  } catch (e) {
    e.saved = K.saved(st);                         // tell the popup how much is kept
    throw e;
  } finally {
    checkProgress.delete(kind + ":" + userId);
  }
}

// ---- Friends of flagged users ----
// Friendship goes both ways, so only the flagged users' own friend lists are read (a few
// requests, saved 6 h); any profile is then checked against them. Needs the Roblox sign-in.
async function friendIdsOf(userId) {
  return cached("ffriends:" + userId, 6, async () => {
    const ids = [];
    try {
      let cursor = "";
      for (let page = 0; page < 40; page++) {   // up to 2,000 friends
        const res = await fetchJson(`https://friends.roblox.com/v1/users/${userId}/friends/find?limit=50` +
          (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), { login: true, patient: true });
        ids.push(...(res.PageItems || res.data || []).map(f => f.id));
        cursor = res.NextCursor || res.nextPageCursor || "";
        if (!cursor) break;
        await sleep(300);
      }
    } catch (e) {
      if (e.status !== 400 && e.status !== 404) throw e;
      // Older endpoint, everything in one answer
      const res = await fetchJson(`https://friends.roblox.com/v1/users/${userId}/friends`, { login: true, patient: true });
      ids.push(...(res.data || []).map(f => f.id));
    }
    return ids;
  });
}

async function flaggedFriends(flaggedIds) {
  const out = {}, failed = [];
  for (const id of flaggedIds) {
    try { out[id] = await friendIdsOf(id); } catch (e) { failed.push(id); }
  }
  return { friends: out, failed };
}

ext.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg && msg.type === "flaggedfriends") {
    flaggedFriends((msg.ids || []).map(Number).filter(Boolean))
      .then(r => reply({ ok: true, ...r }))
      .catch(e => reply({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (msg && msg.type === "srv") {
    srvFor(Number(msg.userId), !!msg.force)
      .then(result => reply({ ok: true, result, config: { bands: SRV_CONFIG.bands, deservesVerifiedAt: SRV_CONFIG.deservesVerifiedAt, bonaFideAt: SRV_CONFIG.bonaFideAt, pg: SRV_CONFIG.pg, followerProbe: SRV_CONFIG.followerProbe } }))
      .catch(e => reply({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  // Slow checks: { type: "check", kind: "pg" | "probe", userId, run }
  if (msg && msg.type === "check" && CHECKS[msg.kind]) {
    runCheck(msg.kind, Number(msg.userId), !!msg.run, { deep: !!msg.deep })
      .then(result => reply({ ok: true, result }))
      .catch(e => {
        const m = String(e && e.message || e);
        const rateLimited = /rate limited/.test(m);
        reply({ ok: false, rateLimited, saved: e && e.saved || 0,
          error: e && (e.status === 401 || e.status === 403) ? `${CHECKS[msg.kind].denied} (${m})`
            : rateLimited ? "Roblox is rate limiting these requests." : m });
      });
    return true;
  }
  if (msg && msg.type === "checkprogress") {
    reply({ ok: true, progress: checkProgress.get(msg.kind + ":" + Number(msg.userId)) || null });
    return false;
  }
  if (msg && msg.type === "update") {
    updateNotice().then(update => reply({ ok: true, update })).catch(() => reply({ ok: true, update: null }));
    return true;
  }
  if (msg && msg.type === "resolve") {
    resolveName(String(msg.username))
      .then(userId => reply({ ok: true, userId }))
      .catch(e => reply({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
});
