// SRV core: gathers a user's public data and turns it into a 0-100 score.
// Runs in the extension's service worker. It never touches the page, and it can run
// anywhere that has a fetchJson(url) and a cached(key, hours, fn) helper.

(function () {
  const log10 = Math.log10;

  function logPoints(x, floor, perDecade, max) {
    if (!(x > floor)) return 0;
    return Math.min(max, perDecade * log10(x / floor));
  }

  function fmt(n) {
    if (n == null || isNaN(n)) return "?";
    const a = Math.abs(n);
    if (a >= 1e9) return (n / 1e9).toFixed(2).replace(/\.?0+$/, "") + "B";
    if (a >= 1e6) return (n / 1e6).toFixed(2).replace(/\.?0+$/, "") + "M";
    if (a >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
    return String(Math.round(n));
  }

  function pct(share) {
    const p = share * 100;
    return (p >= 10 ? p.toFixed(0) : p.toFixed(1).replace(/\.0$/, "")) + "%";
  }

  // ---------------- data gathering ----------------

  async function pagedList(env, baseUrl, maxPages) {
    const out = [];
    let cursor = "";
    for (let page = 0; page < maxPages; page++) {
      const url = baseUrl + (cursor ? "&cursor=" + encodeURIComponent(cursor) : "");
      const res = await env.fetchJson(url);
      if (res && Array.isArray(res.data)) out.push(...res.data);
      cursor = res && res.nextPageCursor;
      if (!cursor) break;
    }
    return out;
  }

  function gamesOf(env, C, kind, id) {
    const pages = Math.ceil(C.games.maxGamesPerOwner / 50);
    const base = kind === "user"
      ? `https://games.roblox.com/v2/users/${id}/games?accessFilter=2&limit=50&sortOrder=Desc`
      : `https://games.roblox.com/v2/groups/${id}/games?accessFilter=2&limit=50&sortOrder=Desc`;
    return env.cached(`games:${kind}:${id}`, C.cacheHours.games, async () => {
      const list = await pagedList(env, base, pages);
      return list.map(g => ({ id: g.id, name: g.name, visits: g.placeVisits || 0 }));
    });
  }

  function ugcOf(env, C, kind, id) {
    const creatorType = kind === "user" ? 1 : 2;
    const base = `https://catalog.roblox.com/v2/search/items/details?Category=1&CreatorType=${creatorType}&CreatorTargetId=${id}&Limit=120&SortType=0`;
    // "ugc4": totals saved before the resale-price and 500 R$ cap fixes are ignored
    return env.cached(`ugc4:${kind}:${id}`, C.cacheHours.ugc, async () => {
      const items = await pagedList(env, base, C.ugc.maxPagesPerCreator);
      let robux = 0, count = 0, limitedSold = 0;
      let best = null;
      const projected = [];   // priced over the cap: listed, never counted
      for (const it of items) {
        // Only the creator's own sale price counts. lowestPrice / lowestResalePrice are what
        // resellers ask, which the creator never earns: a free limited with one copy listed
        // at 20K would otherwise count 100 x 20K = 2M R$.
        const price = it.price > 0 ? it.price : 0;
        if (!price) continue;
        if (price > C.ugc.maxCountedPrice) {
          projected.push({ name: it.name, id: it.id, bundle: it.itemType === "Bundle", price });
          continue;
        }
        let sales;
        if (it.totalQuantity > 0) {
          sales = Math.max(0, it.totalQuantity - (it.unitsAvailableForConsumption || 0));
          limitedSold += sales;
        } else {
          sales = (it.favoriteCount || 0) * C.ugc.favToSales;
        }
        const gross = sales * price;
        robux += gross;
        count++;
        if (!best || gross > best.gross) best = { name: it.name, gross };
      }
      projected.sort((a, b) => b.price - a.price);
      return { robux, count, limitedSold, projected: projected.slice(0, 10), projectedCount: projected.length, best, capped: items.length >= 120 * C.ugc.maxPagesPerCreator };
    });
  }

  function rolesOf(env, C, groupId) {
    // "roles2": role lists saved before role ids were kept are ignored
    return env.cached(`roles2:${groupId}`, C.cacheHours.groupRoles, async () => {
      const res = await env.fetchJson(`https://groups.roblox.com/v1/groups/${groupId}/roles`);
      return (res.roles || []).map(r => ({ id: r.id, rank: r.rank, name: r.name, count: r.memberCount || 0, isBase: !!r.isBase }));
    });
  }

  // Latest value point from the charts on rolimons.com/player/<id> (kept there even after
  // an inventory goes private). Returns { value, ts } or null.
  function parseRolimonsHistory(html) {
    let best = null;
    for (const name of ["chart_data", "old_chart_data"]) {
      const m = html.match(new RegExp("var " + name + "\\s*=\\s*(\\{.*?\\});\\s*\\n"));
      if (!m) continue;
      let chart;
      try { chart = JSON.parse(m[1]); } catch (e) { continue; }
      const times = chart.nominal_scan_time || [];
      for (let i = times.length - 1; i >= 0; i--) {
        const v = Math.max((chart.value || [])[i] || 0, (chart.rap || [])[i] || 0);
        if (v > 0) {
          if (!best || times[i] > best.ts) best = { value: v, ts: times[i] };
          break;
        }
      }
    }
    return best;
  }

  function rolimonsHistory(env, C, userId) {
    return env.cached(`rolihistory:${userId}`, C.cacheHours.rolimons, async () =>
      parseRolimonsHistory(await env.fetchText(`https://www.rolimons.com/player/${userId}`)));
  }

  // ---- Possible PG account: long gaps between badge earned dates ----
  // Reads the badge list oldest-first (and, for huge collections, newest-first too), then the
  // earned dates 100 at a time. Both APIs need the browser's Roblox sign-in ({ login: true }).
  // Badge requests are spaced out (env.pause) and wait out rate limits patiently, and every
  // step is reported through env.onProgress for the popup's progress bar.
  async function badgeFetch(env, url) {
    if (env.pause) await env.pause();
    return env.fetchJson(url, { login: true, patient: true });
  }

  function progress(env, p) {
    if (env.onProgress) env.onProgress(p);
  }

  // Everything read so far lives in `st` (saved by env.saveState after every request), so a
  // check stopped by a rate limit picks up where it left off next time instead of starting over.
  // stopAt: ids already read from the other end; reaching one means the whole history is in
  async function readList(env, st, key, userId, order, maxPages, stopAt) {
    const L = st[key] || (st[key] = { items: [], cursor: "", done: false, pages: 0 });
    while (!L.done && L.pages < maxPages) {
      const res = await badgeFetch(env, `https://badges.roblox.com/v1/users/${userId}/badges?limit=100&sortOrder=${order}` +
        (L.cursor ? "&cursor=" + encodeURIComponent(L.cursor) : ""));
      const page = (res.data || []).map(b => ({ id: b.id, name: b.displayName || b.name }));
      L.items.push(...page);
      L.pages++;
      L.cursor = res.nextPageCursor || "";
      if (!res.nextPageCursor || (stopAt && page.some(b => stopAt.has(b.id)))) L.done = true;
      if (env.saveState) await env.saveState(st);
      progress(env, { phase: "list", read: (st.asc ? st.asc.items.length : 0) + (st.desc ? st.desc.items.length : 0) });
    }
    return L;
  }

  // Earned dates for these badge ids, 100 per request, skipping ids already known
  async function dateIds(env, st, userId, ids, plan) {
    const need = ids.filter(id => st.dates[id] === undefined);
    for (let i = 0; i < need.length; i += 100) {
      const chunk = need.slice(i, i + 100);
      const res = await badgeFetch(env, `https://badges.roblox.com/v1/users/${userId}/badges/awarded-dates?badgeIds=${chunk.join(",")}`);
      for (const d of (res.data || [])) st.dates[d.badgeId] = Date.parse(d.awardedDate) || 0;
      for (const id of chunk) if (st.dates[id] === undefined) st.dates[id] = 0;   // no date given: don't ask again
      st.dateRequests = (st.dateRequests || 0) + 1;
      if (env.saveState) await env.saveState(st);
      progress(env, { phase: "dates", step: plan, done: st.dateRequests });
    }
  }

  // createdMs: when the account was made (for the "no badges in the first N years" rule).
  // st: saved progress from an earlier, interrupted check ({} to start fresh).
  //
  // Fewer date requests: the badge list itself has no dates (every page of it must be read),
  // but instead of dating all badges it first dates only the first and last badge of every
  // page (one request covers 50 pages). A page only gets dated in full when its own first and
  // last badges are a long gap apart; the gap between pages is already measured by the samples.
  function badgeGaps(env, C, userId, createdMs, st) {
    st = st || {};
    st.dates = st.dates || {};
    return env.cached(`badges2:${userId}`, C.cacheHours.badges, async () => {
      const P = C.pg;
      const YEAR = 365.25 * 864e5;
      const half = Math.max(1, Math.ceil(P.maxBadges / 200));   // pages per side
      progress(env, { phase: "list", read: 0 });
      const asc = await readList(env, st, "asc", userId, "Asc", half);

      // The history, oldest first. Huge collections: newest-first pages are added after; with
      // no overlap the middle is missing, so nothing is measured across that break.
      let list = asc.items, breakAt = -1, capped = false;
      if (!asc.done) {
        const seen = new Set(asc.items.map(b => b.id));
        const desc = await readList(env, st, "desc", userId, "Desc", half, seen);
        const overlap = desc.items.some(b => seen.has(b.id));
        capped = !overlap && !desc.done;
        if (!overlap) breakAt = asc.items.length;
        list = asc.items.concat(desc.items.filter(b => !seen.has(b.id)).reverse());
      }

      // Pages of 100 in that order (never spanning the break)
      const pages = [];
      const segStarts = breakAt > 0 ? [0, breakAt] : [0];
      segStarts.forEach((start, s) => {
        const end = s + 1 < segStarts.length ? segStarts[s + 1] : list.length;
        for (let i = start; i < end; i += 100) pages.push({ seg: s, from: i, to: Math.min(end, i + 100) - 1 });
      });

      // Step 1: date the first and last badge of every page
      const sampleIds = [...new Set(pages.flatMap(p => [list[p.from].id, list[p.to].id]))];
      await dateIds(env, st, userId, sampleIds, "samples");
      const t = i => st.dates[list[i].id] || 0;

      // The list should come oldest-first. If the samples say otherwise, date everything.
      let ordered = true, last = 0;
      for (const p of pages) for (const i of [p.from, p.to]) {
        const v = t(i);
        if (!v) continue;
        if (v + 864e5 < last) ordered = false;   // a day of slack for badges earned together
        last = v;
      }

      // Step 2: date in full only the pages whose own span is a long gap
      const fullPages = ordered
        ? pages.filter(p => t(p.from) && t(p.to) && (t(p.to) - t(p.from)) / YEAR >= P.minGapYears)
        : pages;
      await dateIds(env, st, userId, fullPages.flatMap(p => list.slice(p.from, p.to + 1).map(b => b.id)), "pages");

      // Gaps between neighboring dated badges, in history order
      const dated = [];
      pages.forEach(p => { for (let i = p.from; i <= p.to; i++) if (t(i)) dated.push({ ...list[i], t: t(i), seg: p.seg }); });
      if (!ordered) dated.sort((a, b) => a.seg - b.seg || a.t - b.t);
      const gaps = [];
      for (let i = 1; i < dated.length; i++) {
        const a = dated[i - 1], b = dated[i];
        if (a.seg !== b.seg) continue;
        const years = (b.t - a.t) / YEAR;
        if (years >= P.minGapYears) gaps.push({ older: { id: a.id, name: a.name, t: a.t }, newer: { id: b.id, name: b.name, t: b.t }, years });
      }

      // No badge at all in the account's first N years: the first one (if any) came much later
      // (Zero badges usually means they're hidden, not a PG account: the popup says so instead.)
      let noEarly = null;
      if (createdMs && P.noEarlyBadgeYears && dated.length) {
        const first = dated.reduce((m, b) => (!m || b.t < m.t ? b : m), null);
        const waited = ((first ? first.t : Date.now()) - createdMs) / YEAR;
        if (waited >= P.noEarlyBadgeYears) {
          noEarly = { created: createdMs, first: first && { id: first.id, name: first.name, t: first.t }, years: waited };
        }
      }
      return { checked: list.length, capped, gaps, noEarly, dateRequests: st.dateRequests || 0 };
    });
  }

  // ---- Probe followers: do they look like real players, or empty bot accounts? ----
  // A follower "owns nothing" when their public inventory has littleItems or fewer
  // accessories / clothing / gear. Private inventories can't be judged: they're skipped and
  // counted separately. Progress lives in `st` (saved after every request) so a rate limit
  // doesn't lose it, and the random order is saved with it.
  function shuffled(ids) {
    const a = ids.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  // Roblox lists followers 100 at a time, newest-first (or oldest-first), with signed page
  // markers: there's no jumping to the middle, so reaching every fifth means reading through.
  // Page sizes to try, biggest first: if Roblox refuses one (HTTP 400) the next is used.
  // 18 is what Roblox's own followers page asks for.
  const FOLLOWER_PAGE_SIZES = [100, 50, 18];

  async function readSide(env, st, key, userId, order, maxPages, report, stopAt) {
    const L = st[key] || (st[key] = { ids: [], cursor: "", done: false, pages: 0, size: 0 });
    while (!L.done && L.ids.length < maxPages * 100) {   // budget in followers (pages of 100)
      if (env.pause) await env.pause("list");
      let res;
      try {
        res = await env.fetchJson(`https://friends.roblox.com/v1/users/${userId}/followers?limit=${FOLLOWER_PAGE_SIZES[L.size || 0]}&sortOrder=${order}` +
          (L.cursor ? "&cursor=" + encodeURIComponent(L.cursor) : ""), { login: true, patient: true });
      } catch (e) {
        if (e.status !== 400) throw e;
        if ((L.size || 0) + 1 < FOLLOWER_PAGE_SIZES.length) { L.size = (L.size || 0) + 1; continue; }   // try a smaller page
        if (order === "Asc") { L.done = true; L.refused = String(e.message || e); break; }        // no oldest-first: skip it
        throw e;
      }
      const page = (res.data || []).map(f => f.id);
      L.ids.push(...page);
      L.pages++;
      L.cursor = res.nextPageCursor || "";
      if (!res.nextPageCursor || (stopAt && page.some(id => stopAt.has(id)))) L.done = true;
      if (env.saveState) await env.saveState(st);
      report();
    }
    return L;
  }

  // The follower list, newest -> oldest. Up to maxFollowerPages pages it's the whole list;
  // past that, the newest half and the oldest half of that budget (the middle is skipped).
  async function readFollowerList(env, st, userId, F, total) {
    const budget = F.maxFollowerPages;
    const reachable = Math.min(total, budget * 100);
    const report = () => progress(env, { phase: "followers",
      read: (st.newest ? st.newest.ids.length : 0) + (st.oldest ? st.oldest.ids.length : 0), total: reachable });
    report();
    if (Math.ceil(total / 100) <= budget) {
      const all = await readSide(env, st, "newest", userId, "Desc", budget, report);
      return { list: all.ids, skipped: 0 };
    }
    const newest = await readSide(env, st, "newest", userId, "Desc", Math.ceil(budget / 2), report);
    const seen = new Set(newest.ids);
    const oldest = await readSide(env, st, "oldest", userId, "Asc", Math.floor(budget / 2), report, seen);
    if (oldest.refused) {
      // No oldest-first list: spend the whole budget on the newest followers instead
      await readSide(env, st, "newest", userId, "Desc", budget, report);
      return { list: newest.ids, skipped: Math.max(0, total - newest.ids.length), oldestRefused: oldest.refused };
    }
    const list = newest.ids.concat(oldest.ids.filter(id => !seen.has(id)).reverse());
    return { list, skipped: Math.max(0, total - list.length), oldestRefused: oldest.refused || null };
  }

  // "little" | "ok" | "private" (inventory hidden) | "gone" (banned or deleted: Roblox answers 400/404)
  async function judgeFollower(env, id, F) {
    if (env.pause) await env.pause("check");   // inventory checks are spaced out more than list pages
    const res = await env.fetchJson(`https://inventory.roblox.com/v2/users/${id}/inventory?assetTypes=${F.itemTypes}&limit=10`,
      { patient: true, allow: [400, 403, 404] });
    if (res && (res.refusedStatus === 400 || res.refusedStatus === 404)) return "gone";
    if (!res || !Array.isArray(res.data)) return "private";
    return res.data.length <= F.littleItems ? "little" : "ok";
  }

  // Judge followers from `order` until `want` of them could be judged (private ones don't count)
  async function poll(env, st, order, want, F, report) {
    st.judged = st.judged || {};
    // Counts the first `want` judged followers in this poll's random order (followers judged
    // by an earlier poll are reused, but never counted past `want`)
    const tally = () => {
      let little = 0, ok = 0, priv = 0, gone = 0;
      for (const id of order) {
        if (little + ok >= want) break;
        const v = st.judged[id];
        if (v === "little") little++; else if (v === "ok") ok++; else if (v === "private") priv++; else if (v === "gone") gone++;
      }
      return { little, ok, priv, gone, judged: little + ok };
    };
    let t = tally();
    for (const id of order) {
      if (t.judged >= want) break;
      if (st.judged[id]) continue;
      st.judged[id] = await judgeFollower(env, id, F);
      if (env.saveState) await env.saveState(st);
      t = tally();
      report(t);
    }
    return t;
  }

  // The same number of followers from each fifth of the list (newest fifth first)
  async function pollFifths(env, st, total, F, phase) {
    const per = Math.ceil(total / 5);
    const fifths = [];
    const sum = () => fifths.reduce((s, f) => ({ little: s.little + f.little, ok: s.ok + f.ok, priv: s.priv + f.priv, gone: s.gone + f.gone, judged: s.judged + f.judged }),
      { little: 0, ok: 0, priv: 0, gone: 0, judged: 0 });
    for (let k = 0; k < 5; k++) {
      const base = sum();
      const t = await poll(env, st, st.fifthOrders[k], per, F, cur => progress(env, {
        phase, fifth: k + 1, judged: base.judged + cur.judged, want: per * 5, little: base.little + cur.little, asked: !!st.wantDeep }));
      fifths.push(t);
    }
    return { ...sum(), fifths: fifths.map(f => ({ little: f.little, judged: f.judged })) };
  }

  // opts.deep: do the deeper dive even if the quick poll came up clean ("Do a deeper dive anyway?")
  function probeFollowers(env, C, userId, st, opts) {
    st = st || {};
    opts = opts || {};
    const F = C.followerProbe;
    return env.cached(`probe:${userId}`, C.cacheHours.probe, async () => {
      if (!st.fifthOrders) {
        const count = (await env.fetchJson(`https://friends.roblox.com/v1/users/${userId}/followers/count`)).count || 0;
        if (!count) return { followers: 0, quick: null, deep: null };
        const { list, skipped, oldestRefused } = await readFollowerList(env, st, userId, F, count);
        if (!list.length) return { followers: 0, quick: null, deep: null };
        // Split newest -> oldest into fifths, each in its own random order. Only the first 300
        // of each are kept (plenty to find 40 with public inventories), and the full list is
        // dropped, so the saved progress stays small.
        st.fifthOrders = [0, 1, 2, 3, 4].map(k =>
          shuffled(list.slice(Math.floor(k * list.length / 5), Math.floor((k + 1) * list.length / 5))).slice(0, 300));
        st.info = { followers: count, listed: list.length, skipped, oldestRefused };
        delete st.newest; delete st.oldest;
        if (env.saveState) await env.saveState(st);
      }
      const info = st.info;

      // Quick poll: one random follower from each fifth
      const quick = await pollFifths(env, st, F.quickSample, F, "quick");
      if (quick.little < F.quickTrigger && !opts.deep) return { ...info, quick, deep: null };

      // Possible botting: 40 random followers from each fifth (200)
      const deep = await pollFifths(env, st, F.deepSample, F, "deep");
      deep.flagged = deep.judged > 0 && deep.little / deep.judged > F.warnFraction;
      return { ...info, quick, deep, forced: quick.little < F.quickTrigger };
    });
  }

  // Is this a staff role kept at rank 1 (see staffRoleNames in the config)?
  function staffAtRankOne(C, role) {
    if (!role || role.isBase || role.rank > 1 || !C.roles.staffRoleNames) return false;
    return new RegExp(`\\b(?:${C.roles.staffRoleNames})s?\\b`, "i").test(role.name || "");
  }

  // Share of a group's notoriety that a non-owner high rank gets. `role` is theirs.
  // Counted roles: ranks 2-254, plus their own role if it's a staff role kept at rank 1.
  function adminShare(C, roles, role) {
    const rank = role.rank;
    const real = roles.filter(r => !r.isBase && r.rank < 255 && (r.rank > 1 || (r.id === role.id && staffAtRankOne(C, r))));
    let peopleAtOrAbove = 0;
    const higherRanks = new Set();
    for (const r of real) {
      if (r.rank >= rank) peopleAtOrAbove += r.count;
      if (r.rank > rank) higherRanks.add(r.rank);
    }
    peopleAtOrAbove = Math.max(1, peopleAtOrAbove);
    if (peopleAtOrAbove > C.roles.maxPeopleAtOrAbove) {
      return { share: 0, people: peopleAtOrAbove, tier: higherRanks.size, why: "too many at this rank" };
    }
    const tier = higherRanks.size;
    const share = (C.roles.adminShare / peopleAtOrAbove) * Math.pow(C.roles.tierFalloff, tier);
    return { share, people: peopleAtOrAbove, tier };
  }

  async function compute(userId, env) {
    const C = env.config;
    const notes = [];
    const fj = env.fetchJson;

    const user = await fj(`https://users.roblox.com/v1/users/${userId}`);
    if (!user || !user.id) throw new Error("User not found");

    const soft = (p, what) => p.catch(e => { notes.push(`${what} unavailable (${e.message || e})`); return null; });

    const [followersRes, groupsRes, rolis] = await Promise.all([
      soft(fj(`https://friends.roblox.com/v1/users/${userId}/followers/count`), "Follower count"),
      soft(fj(`https://groups.roblox.com/v1/users/${userId}/groups/roles?includeLocked=false`), "Groups"),
      soft(env.cached(`rolimons:${userId}`, C.cacheHours.rolimons,
        () => fj(`https://api.rolimons.com/players/v1/playerinfo/${userId}`, { allow404: true })), "Rolimons value"),
    ]);

    // Private inventories (or no live number): fall back on the value history on the
    // player's Rolimons page.
    const liveValue = rolis ? Math.max(rolis.value || 0, rolis.rap || 0) : 0;
    let history = null;
    // (Not for public inventories that are simply worth 0 now: they sold out.)
    if (!(liveValue > 0) && (!rolis || rolis.privacy_enabled || rolis.value == null) && !(rolis && rolis.success === false)) {
      history = await soft(rolimonsHistory(env, C, userId), "Rolimons value history");
    }

    // ---- who's notoriety counts, and how much ----
    const owners = [{ kind: "user", id: userId, name: user.name, share: 1, role: "self" }];
    let ownedVerifiedGroup = null;
    let staff = false;
    const groups = (groupsRes && groupsRes.data) || [];
    const candidates = [];
    for (const g of groups) {
      const grp = g.group, role = g.role || {};
      if (grp.id === C.robloxStaffGroupId && role.rank > 1) staff = true;
      const isOwner = grp.owner && grp.owner.userId === userId;
      if (isOwner && grp.hasVerifiedBadge && !ownedVerifiedGroup) ownedVerifiedGroup = grp.name;
      if ((grp.memberCount || 0) < C.roles.minGroupMembers) continue;
      if (isOwner) {
        owners.push({ kind: "group", id: grp.id, name: grp.name, members: grp.memberCount, share: C.roles.ownerShare, role: "owner", verified: grp.hasVerifiedBadge });
      } else if (role.rank > 1 || staffAtRankOne(C, role)) {
        candidates.push({ grp, role });
      }
    }
    candidates.sort((a, b) => b.grp.memberCount - a.grp.memberCount);
    await Promise.all(candidates.slice(0, C.roles.maxGroupsToCheck).map(async ({ grp, role }) => {
      try {
        const roles = await rolesOf(env, C, grp.id);
        const a = adminShare(C, roles, role);
        if (a.share > 0) {
          owners.push({ kind: "group", id: grp.id, name: grp.name, members: grp.memberCount, share: a.share,
            role: `${role.name} (rank ${role.rank}, ${a.people} at/above${a.tier ? ", tier " + (a.tier + 1) : ""})`, verified: grp.hasVerifiedBadge });
        }
      } catch (e) {
        notes.push(`Roles of ${grp.name} unavailable`);
      }
    }));

    // ---- games + UGC for every owner ----
    const gameRows = [];   // {owner, id, name, visits}
    const ugcRows = [];    // {owner, robux, ...}
    await Promise.all(owners.map(async o => {
      const [games, ugc] = await Promise.all([
        gamesOf(env, C, o.kind, o.id).catch(() => { notes.push(`Games of ${o.name} unavailable`); return []; }),
        ugcOf(env, C, o.kind, o.id).catch(() => { o.ugcFailed = true; return null; }),
      ]);
      for (const g of games) if (g.visits >= C.games.minVisitsToLookUp) gameRows.push({ owner: o, ...g });
      if (ugc) ugcRows.push({ owner: o, ...ugc });
    }));
    // UGC priced over the cap, for the "Possibly projected?" list (not counted anywhere)
    const projected = [];
    let projectedCount = 0;
    for (const u of ugcRows) {
      projectedCount += u.projectedCount || 0;
      for (const p of (u.projected || [])) projected.push({ ...p, via: u.owner.kind === "user" ? "own" : u.owner.name });
    }
    projected.sort((a, b) => b.price - a.price);
    if (owners.some(o => o.ugcFailed)) notes.push("Some UGC data unavailable (catalog rate limit?) - click the badge later to retry");

    // live players + favorites for games big enough to matter
    const details = new Map();
    const ids = gameRows.map(g => g.id);
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      try {
        const res = await fj(`https://games.roblox.com/v1/games?universeIds=${chunk.join(",")}`);
        for (const d of (res.data || [])) details.set(d.id, d);
      } catch (e) {
        notes.push("Live player counts unavailable");
      }
    }

    // ---- weighted totals ----
    let wVisits = 0, wCcu = 0, wFav = 0, rawVisits = 0;
    const contrib = [];
    for (const g of gameRows) {
      const d = details.get(g.id) || {};
      const visits = Math.max(g.visits, d.visits || 0);
      const ccu = d.playing || 0;
      const fav = d.favoritedCount || 0;
      const s = g.owner.share;
      wVisits += visits * s; wCcu += ccu * s; wFav += fav * s; rawVisits += visits;
      contrib.push({ name: g.name, via: g.owner, visits, ccu, weighted: visits * s });
    }
    contrib.sort((a, b) => b.weighted - a.weighted);

    let wMembers = 0;
    for (const o of owners) if (o.kind === "group") wMembers += (o.members || 0) * o.share;

    let wUgc = 0; let bestUgc = null;
    for (const u of ugcRows) {
      wUgc += u.robux * u.owner.share;
      if (u.best && (!bestUgc || u.best.gross * u.owner.share > bestUgc.w)) bestUgc = { ...u.best, via: u.owner, w: u.best.gross * u.owner.share };
    }

    // ---- points ----
    const factors = [{ label: "Starting points", detail: "every account", points: C.basePoints || 0 }];

    // Followers (bot-aware: extra above `mid` needs backing from the rest of the account)
    const F = C.followers;
    const followers = followersRes ? followersRes.count : null;
    let followerBase = 0, followerExtra = 0;
    if (followers != null) {
      const slope = (F.midPoints - F.lowPoints) / (F.mid - F.low);
      if (followers <= F.low) followerBase = F.lowPoints;
      else if (followers <= F.mid) followerBase = F.lowPoints + (followers - F.low) * slope;
      else {
        followerBase = F.midPoints;
        const scale = F.aboveMaxExtra / (slope * F.aboveRateFactor);
        followerExtra = F.aboveMaxExtra * (1 - Math.exp(-(followers - F.mid) / scale));
      }
    }

    // Age
    const A = C.age;
    const years = (Date.now() - new Date(user.created).getTime()) / (365.25 * 864e5);
    let agePts = years < 0.5 ? A.under6MonthsPoints : years < 1 ? A.under1YearPoints : Math.min(A.maxPoints, (years - 1) * A.pointsPerYearAfter1);

    // Value
    const V = C.value;
    let valuePts = 0, valueDetail;
    const privateInv = rolis && rolis.privacy_enabled;
    const valueAge = history ? (Date.now() / 1000 - history.ts) / (365.25 * 86400) : Infinity;
    if (liveValue > 0) {
      valuePts = logPoints(liveValue, V.floor, V.pointsPerDecade, V.maxPoints);
      valueDetail = `${fmt(liveValue)} R$ value`;
    } else if (history && valueAge <= V.historyMaxAgeYears) {
      // Private now (or no live number): use the last value Rolimons recorded
      valuePts = logPoints(history.value, V.floor, V.pointsPerDecade, V.maxPoints);
      const when = new Date(history.ts * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
      valueDetail = `${fmt(history.value)} R$, last seen ${when}${privateInv ? " (now private)" : ""}`;
    }
    else if (rolis && rolis.success === false) { valueDetail = "not on Rolimons"; }
    else if (!rolis) { valueDetail = "Rolimons unavailable"; }
    else if (privateInv) {
      valuePts = V.privateInventoryPoints;
      valueDetail = history ? `inventory private, last value ${fmt(history.value)} is ${valueAge.toFixed(1)} years old` : "inventory private, no Rolimons history";
    }
    else { valueDetail = "0 R$ value"; }

    const G = C.games;
    const visitsPts = logPoints(wVisits, G.visitsFloor, G.visitsPointsPerDecade, G.visitsMaxPoints);
    const ccuPts = logPoints(wCcu, G.ccuFloor, G.ccuPointsPerDecade, G.ccuMaxPoints);
    const favPts = logPoints(wFav, G.favFloor, G.favPointsPerDecade, G.favMaxPoints);
    const GM = C.groupMembers;
    const memberPts = logPoints(wMembers, GM.floor, GM.pointsPerDecade, GM.maxPoints);
    const verifiedGroupPts = ownedVerifiedGroup ? GM.ownedVerifiedGroupPoints : 0;
    const U = C.ugc;
    const ugcPts = logPoints(wUgc, U.floorRobux, U.pointsPerDecade, U.maxPoints);

    const support = Math.max(0, valuePts) + visitsPts + ccuPts + favPts + memberPts + verifiedGroupPts + ugcPts;
    const supportFactor = Math.min(1, support / F.botSupportNeeded);
    const followerPts = followerBase + followerExtra * supportFactor;

    factors.push({ label: "Followers", detail: followers == null ? "unavailable" : fmt(followers) + (followerExtra > 0 && supportFactor < 1 ? ` (bot check: ${Math.round(supportFactor * 100)}% credit above ${fmt(F.mid)})` : ""), points: followerPts });
    factors.push({ label: "Account age", detail: years.toFixed(1) + " years", points: agePts });
    factors.push({ label: "Account value", detail: valueDetail, points: valuePts });
    factors.push({ label: "Game visits", detail: `${fmt(wVisits)} weighted (${fmt(rawVisits)} raw)`, points: visitsPts });
    factors.push({ label: "Players now", detail: `${fmt(wCcu)} weighted`, points: ccuPts });
    factors.push({ label: "Game favorites", detail: `${fmt(wFav)} weighted`, points: favPts });
    factors.push({ label: "Group members", detail: `${fmt(wMembers)} weighted`, points: memberPts });
    if (ownedVerifiedGroup) factors.push({ label: "Owns verified group", detail: ownedVerifiedGroup, points: verifiedGroupPts });
    factors.push({ label: "UGC sales (est.)", detail: `${fmt(wUgc)} R$ weighted`, points: ugcPts });

    const raw = factors.reduce((s, f) => s + f.points, 0);
    const score = Math.max(0, Math.min(100, Math.round(raw)));

    if (staff) notes.push("Roblox staff - staff often have no games or following, so this can read low");

    const sources = owners.filter(o => o.kind === "group").sort((a, b) => b.share * b.members - a.share * a.members).slice(0, 6)
      .map(o => `${o.name} - ${o.role === "owner" ? "owner" : o.role}, ${fmt(o.members)} members, counts ${pct(o.share)}`);
    const topGames = contrib.slice(0, 5).map(c => `${c.name} - ${fmt(c.visits)} visits, ${fmt(c.ccu)} playing (${c.via.kind === "user" ? "own" : c.via.name}, ${pct(c.via.share)})`);
    if (bestUgc && bestUgc.w > 0) topGames.push(`Top UGC: ${bestUgc.name} ~${fmt(bestUgc.gross)} R$ (${bestUgc.via.kind === "user" ? "own" : bestUgc.via.name})`);

    // Raw numbers for the "Why the verdict?" explanations (srv-why.js)
    const shared = contrib.filter(c => c.via.share < 0.25).sort((a, b) => b.visits - a.visits)[0];
    const metrics = {
      followers, followerSupport: supportFactor, years,
      value: {
        live: liveValue, private: !!privateInv, notOnRolimons: !!(rolis && rolis.success === false), unavailable: !rolis,
        history: history && valueAge <= V.historyMaxAgeYears && !(liveValue > 0) ? history : null,
        staleHistory: history && valueAge > V.historyMaxAgeYears ? history : null,
      },
      wVisits, rawVisits, wCcu, wFav, wMembers, wUgc, ownedVerifiedGroup, staff,
      ownsGroups: owners.some(o => o.kind === "group" && o.role === "owner"),
      biggestShared: shared ? { name: shared.name, visits: shared.visits, share: shared.via.share, group: shared.via.name } : null,
      topGame: contrib[0] ? { name: contrib[0].name, visits: contrib[0].visits } : null,
    };

    return {
      userId, name: user.name, displayName: user.displayName, verified: !!user.hasVerifiedBadge,
      score, raw: Math.round(raw * 10) / 10, metrics,
      factors: factors.map(f => ({ ...f, points: Math.round(f.points * 10) / 10 })),
      groups: sources, games: topGames, notes, computedAt: Date.now(),
      projected: { items: projected.slice(0, 8), count: projectedCount, cap: C.ugc.maxCountedPrice },
    };
  }

  // badgeGaps runs only when the popup's "PG check" button is clicked (it can take a while)
  self.SRVCore = { compute, fmt, parseRolimonsHistory, badgeGaps, probeFollowers };
})();
