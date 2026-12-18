// SRV content script. Two places:
//  - Roblox profile pages: one badge after the name + badges.
//  - DevForum posts: a compact badge under each poster's profile picture, as wide as it.
// Hovering any badge shows the popup; clicking rescores. All data comes from the service
// worker (background.js).

(() => {
  // Extension API: Firefox's `browser` (promise-based), else Chromium's `chrome` (Chrome, Edge,
  // Opera, Brave, Vivaldi...). Checked for .runtime so a page element with id="browser" can't fool it.
  const ext = globalThis.browser && globalThis.browser.runtime ? globalThis.browser : globalThis.chrome;

  const ABOUT = "Roblox has gamified the \"Verified\" badge to the point where it means little at a glance. " +
    "SRV (Smiling_Winner's REAL Verdict, or Subjective REAL Verdict if you're a stiff) is a collection of a user's " +
    "publicly available game analytics, group positions, account longevity, and a relative floor of account followers " +
    "(taking bots into account) that tries to estimate at a " +
    "glance if a User's \"Verified\" status is truly earned or if it has been bought / given undeservedly through the group " +
    "game payout loophole or other means. Nuanced / Humble devs (such as OST composers) who often avoid the spotlight on " +
    "large game successes can sometimes trip a false read, as well as official ROBLOX staff as they often don't have a game " +
    "or real following. This rating should be used with discretion and isn't always indicative of a user's true " +
    "notoriety, but it's much closer than Roblox's Verified system.";

  const GREY = "#9aa0a6";
  const SUPPORT_URL = "https://www.roblox.com/games/6033508889/SUPPORTME#!/store";
  const EGG_COLOR = "#f2c14e";   // easter-egg badges and titles (gold)

  // easter-eggs.js: { id, score } entries; returns the text that replaces their score, or ""
  function easterEgg(uid) {
    const list = Array.isArray(globalThis.SRV_EASTER_EGGS) ? globalThis.SRV_EASTER_EGGS : [];
    const e = uid && list.find(x => x && Number(x.id) === Number(uid));
    return e && e.score ? String(e.score) : "";
  }
  const ON_FORUM = location.hostname === "devforum.roblox.com";
  const results = new Map();   // userId -> { state, data, config, error }
  const badges = new Set();    // every badge on the page: { host, el, compact, uid, error }
  let active = null;           // the badge whose popup is open
  let popup = null, popupRoot = null, hideTimer = null;

  // Which popup sections are open. Saved, so hiding one sticks across pages and restarts.
  const prefs = { showWhy: true, showBreakdown: false, showDescription: true };
  try {
    ext.storage.local.get("srvPrefs").then(got => {
      Object.assign(prefs, got && got.srvPrefs);
      if (popup && popup.isConnected) fillPopup();
    }).catch(() => {});
  } catch (e) { /* extension reloaded: keep the defaults */ }
  function savePrefs() {
    try { ext.storage.local.set({ srvPrefs: prefs }).catch(() => {}); } catch (e) {}
  }

  function bandFor(score, config) {
    return config.bands.find(b => score <= b.max) || config.bands[config.bands.length - 1];
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
  }

  // Roblox marks its theme on <body> ("dark-theme" / "light-theme"), the DevForum on <html>
  // ("color-mode-dark" / "color-mode-light")
  function siteIsLight() {
    const b = document.body.classList, h = document.documentElement.classList;
    return b.contains("light-theme") || b.contains("color-mode-light") || h.contains("color-mode-light");
  }

  // "Receiving end does not exist": nothing in the background is listening. Usually the background
  // part failed to start (for example the Firefox download loaded into a Chromium browser), so the
  // message says what to check. It may also just be starting up, so it's tried twice more first.
  const NO_BACKGROUND = /Receiving end does not exist|Could not establish connection/i;
  const NO_BACKGROUND_HELP = "SRV's background part isn't running, so nothing can be scored. Open your browser's " +
    "extensions page and look at SRV: if it shows Errors, or you loaded the -firefox download, remove SRV and load " +
    "the SRV folder from SRV-x.y.z.zip instead (Firefox: the -firefox zip). Then refresh this page.";
  async function send(msg) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await ext.runtime.sendMessage(msg);
      } catch (e) {
        const s = String(e && e.message || e);
        if (NO_BACKGROUND.test(s) && attempt < 2) { await new Promise(r => setTimeout(r, 1000)); continue; }
        return { ok: false, error: /context invalidated/i.test(s) ? "Extension was reloaded - refresh the page"
          : NO_BACKGROUND.test(s) ? NO_BACKGROUND_HELP : s };
      }
    }
  }

  // ---------- badges ----------

  // Easter eggs: rainbow text (.rb) that slides along; badges also get a rainbow border and tint (.egg).
  // Brighter colors on a dark theme, darker ones on a light theme; it stands still if the system asks
  // for less motion.
  const RAINBOW_CSS = `
    @keyframes srv-rainbow { from { background-position: 0 0; } to { background-position: 200% 0; } }
    .egg, .rb { --rainbow: linear-gradient(90deg, #ff5e5e, #ffa94d, #ffe14d, #6ee36e, #4dd2ff, #6f8bff, #c77dff, #ff5e5e); }
    .light .rb, .egg.light { --rainbow: linear-gradient(90deg, #d42020, #d46a00, #a88a00, #1f9a2e, #0081b8, #2f4fd6, #8a2fc9, #d42020); }
    .rb { background: var(--rainbow) 0 0 / 200% 100% repeat-x; -webkit-background-clip: text; background-clip: text;
          color: transparent; -webkit-text-fill-color: transparent; animation: srv-rainbow 3s linear infinite; }
    @media (prefers-reduced-motion: reduce) { .rb, .egg::before, .egg::after { animation: none !important; } }
  `;

  const BADGE_CSS = RAINBOW_CSS + `
    :host { display: inline-flex; align-items: center; flex-shrink: 0; margin-left: 6px; }
    :host(.compact) { display: block; margin: 5px 0 0; }
    .b { font: 700 13px/1 "Builder Sans", "Gotham SSm", system-ui, sans-serif; padding: 4px 7px; border-radius: 3px;
         border: 1.5px solid currentColor; background: color-mix(in srgb, currentColor 12%, transparent);
         cursor: pointer; white-space: nowrap; letter-spacing: .2px; user-select: none; }
    .b:hover { background: color-mix(in srgb, currentColor 24%, transparent); }
    /* DevForum: as wide as the profile picture, "SRV" over the percentage */
    :host(.compact) .b { box-sizing: border-box; width: 100%; padding: 3px 0 4px; display: flex; flex-direction: column;
         align-items: center; gap: 2px; letter-spacing: 0; }
    .l { font-size: 9px; font-weight: 700; opacity: .8; }
    .s { font-size: 12px; }
    /* Long text (easter eggs) wraps inside the narrow DevForum badge */
    .s.long { white-space: normal; text-align: center; font-size: 9px; line-height: 1.15; padding: 0 2px; }
    /* Easter egg: rainbow border ring (::before) and a faint rainbow tint inside it (::after), both sliding */
    .b.egg { position: relative; isolation: isolate; border-color: transparent; background: none; }
    .b.egg::before, .b.egg::after { content: ""; position: absolute; pointer-events: none;
         background: var(--rainbow) 0 0 / 200% 100% repeat-x; animation: srv-rainbow 3s linear infinite; }
    .b.egg::before { inset: -1.5px; padding: 1.5px; border-radius: 3px;
         /* -webkit- pair for Chromium before 120 (older Opera/Yandex builds); the standard pair wins where known */
         -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor;
         mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); mask-composite: exclude; }
    .b.egg::after { inset: 0; border-radius: 1.5px; z-index: -1; opacity: .14; }
    .b.egg:hover::after { opacity: .28; }
  `;

  function makeBadge(compact) {
    const host = document.createElement(compact ? "div" : "span");
    host.className = "srv-badge-host" + (compact ? " compact" : "");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${BADGE_CSS}</style><span class="b"></span>`;
    const b = { host, el: root.querySelector(".b"), compact, uid: null, error: null };
    b.el.addEventListener("mouseenter", () => showPopup(b));
    b.el.addEventListener("mouseleave", () => scheduleHide());
    b.el.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); if (b.uid) load(b.uid, true); });
    badges.add(b);
    return b;
  }

  function setBadge(b, text, color, warn, rainbow) {
    const light = siteIsLight();
    if (light) color = `color-mix(in srgb, ${color} 62%, black)`;  // readable on white
    b.el.style.color = color;
    b.el.classList.toggle("egg", !!rainbow);
    b.el.classList.toggle("light", light);
    // Rainbow text for easter eggs; the ⚠/☢ marks stay outside it so they keep their colors
    const rb = s => rainbow ? `<span class="rb">${s}</span>` : s;
    // Yellow ⚠ when a PG check or follower probe raised a warning; red ☢ for users on the
    // flagged-users.js list (shown from the start, it doesn't wait for the score)
    let mark = warn ? `<span class="w" style="color:${light ? "#9a6b00" : "#f2c94c"}" title="See the popup: possible PG account, botted followers, or friends with a flagged user">⚠</span>` : "";
    if (isFlagged(b.uid)) mark += `<span class="w" style="color:${light ? "#c40000" : "#ff3b3b"}" title="On the flagged users list">☢</span>`;
    if (b.compact) b.el.innerHTML = `<span class="l">${rb("SRV")}</span><span class="s${text.length > 6 ? " long" : ""}">${rb(esc(text))}${mark}</span>`;
    else b.el.innerHTML = `${rb(`SRV ${esc(text)}`)}${mark ? " " + mark : ""}`;
  }

  function renderBadge(b) {
    const r = b.uid && results.get(b.uid);
    if (b.error) return setBadge(b, "?", GREY);
    // Yellow ⚠ on the badge when a PG check or a follower probe raised a warning
    const pg = getCheck("pg", b.uid), probe = getCheck("probe", b.uid);
    const warn = (pg.state === "done" && pgFlagged(pg.result)) || (probe.state === "done" && probeFlagged(probe.result))
      || isFriendOfFlagged(b.uid);
    // Easter egg (easter-eggs.js): their text instead of the score, from the start, in a sliding rainbow
    const egg = easterEgg(b.uid);
    if (egg) return setBadge(b, egg, EGG_COLOR, warn, true);
    if (!r || r.state === "loading") return setBadge(b, "…", GREY);
    if (r.state === "error") return setBadge(b, "⚠", "#ff8a3d");
    const { data, config } = r;
    if (data.verified) setBadge(b, `${data.score}%`, bandFor(data.score, config).color, warn);
    else if (data.score >= config.deservesVerifiedAt) setBadge(b, b.compact ? `${data.score}%` : `${data.score}% - Deserves Verified`, "#2ecc71", warn);
    else setBadge(b, `${data.score}%`, GREY, warn);
  }

  function render(uid) {
    for (const b of badges) {
      if (!b.host.isConnected) { badges.delete(b); continue; }
      if (uid == null || b.uid === uid) renderBadge(b);
    }
    if (popup && popup.isConnected && active && (uid == null || active.uid === uid)) fillPopup();
  }

  async function load(uid, force) {
    if (!force && results.has(uid)) return;
    results.set(uid, { state: "loading" });
    render(uid);
    const reply = await send({ type: "srv", userId: uid, force });
    if (reply && reply.ok) {
      results.set(uid, { state: "done", data: reply.result, config: reply.config });
      const P = reply.config.pg, m = reply.result.metrics;
      if (P && m && m.years > P.minYears) peekCheck("pg", uid);
      peekCheck("probe", uid);
    } else results.set(uid, { state: "error", error: (reply && reply.error) || "no answer" });
    render(uid);
  }

  // ---------- Roblox profile pages ----------

  let profileBadge = null;

  function profileUserId() {
    const m = location.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?users\/(\d+)\/profile/i);
    return m ? Number(m[1]) : null;
  }

  function nameAnchor() {
    const name = document.getElementById("profile-header-title-container-name")
      || document.querySelector(".profile-header-title-container .profile-name, .header-title h1");
    return name && name.parentElement;
  }

  function scanProfile() {
    const uid = profileUserId();
    if (!uid) { if (profileBadge) { profileBadge.host.remove(); hidePopup(); } return; }
    const anchor = nameAnchor();
    if (!anchor) return;
    if (!profileBadge) profileBadge = makeBadge(false);
    const b = profileBadge;
    if (b.host.isConnected && b.uid === uid && b.host.parentElement === anchor && anchor.lastElementChild === b.host) return;
    anchor.appendChild(b.host); // after the name and every badge icon
    badges.add(b);
    if (b.uid !== uid) { b.uid = uid; if (active === b) hidePopup(); }
    renderBadge(b);
    load(uid, false);
  }

  // ---------- DevForum posts ----------

  const nameIds = new Map();   // lower-case DevForum name -> Promise<userId | null>

  function idForName(name) {
    const key = name.toLowerCase();
    if (!nameIds.has(key)) {
      nameIds.set(key, send({ type: "resolve", username: name }).then(r => {
        if (!r || !r.ok) { nameIds.delete(key); throw new Error((r && r.error) || "lookup failed"); }
        return r.userId;
      }));
    }
    return nameIds.get(key);
  }

  // Badges only start scoring once they scroll into view (a topic can have hundreds of posts)
  const seen = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      const b = [...badges].find(x => x.host === e.target);
      if (b && b.uid) load(b.uid, false);
      else if (b) b.wantsLoad = true;
    }
  }, { rootMargin: "300px 0px" });

  function scanForum() {
    for (const avatar of document.querySelectorAll(".topic-avatar")) {
      if (avatar.querySelector(".srv-badge-host")) continue;
      const link = avatar.querySelector("[data-user-card]");
      const img = avatar.querySelector("img.avatar");
      if (!link || !img) continue;
      const name = link.getAttribute("data-user-card");
      const b = makeBadge(true);
      b.host.style.width = (img.getBoundingClientRect().width || img.width || 48) + "px";
      (avatar.querySelector(".post-avatar") || avatar).appendChild(b.host);
      renderBadge(b);
      seen.observe(b.host);
      idForName(name).then(uid => {
        if (!uid) { b.error = `No Roblox account is named "${name}".`; renderBadge(b); return; }
        b.uid = uid;
        renderBadge(b);
        if (b.wantsLoad) load(uid, false);
      }).catch(e => { b.error = `Couldn't look up ${name}: ${e.message || e}`; renderBadge(b); });
    }
  }

  // ---------- hover popup ----------

  const POPUP_CSS = RAINBOW_CSS + `
    :host { all: initial; }
    /* Colors follow the site's theme: dark by default, .light on a light theme */
    .p {
      --bg: #191b1f; --text: #e8eaed; --border: #3a3d44; --shadow: rgba(0,0,0,.55);
      --soft: #b5b9c0; --why: #d4d7dc; --head: #cfd3da; --dim: #9aa0a6; --faint: #80868b;
      --link: #8ab4f8; --pos: #7bd88f; --neg: #ff6b6b; --rule: #fff; --warn: #f2c94c; --danger: #ff3b3b;
      --track: #000; --thumb: #5f6368;
    }
    .p.light {
      --bg: #fff; --text: #1f2329; --border: #d0d4da; --shadow: rgba(0,0,0,.18);
      --soft: #4a4f57; --why: #2b2f36; --head: #1f2329; --dim: #5f6368; --faint: #757a82;
      --link: #1a5fd0; --pos: #1e8e3e; --neg: #d22f2f; --rule: #1f2329; --warn: #9a6b00; --danger: #c40000;
      --track: #fff; --thumb: #a8acb3;
    }
    .p { position: fixed; z-index: 2147483000; width: min(780px, calc(100vw - 16px)); overflow-y: auto; box-sizing: border-box;
         background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: 3px; padding: 7px 10px;
         font: 12.5px/1.4 "Builder Sans", system-ui, sans-serif; box-shadow: 0 6px 20px var(--shadow); }
    /* Scroll bar: gray bar on black (dark) or on white (light) */
    .p { scrollbar-width: thin; scrollbar-color: var(--thumb) var(--track); }
    .p::-webkit-scrollbar { width: 8px; background: var(--track); }
    .p::-webkit-scrollbar-thumb { background: var(--thumb); border-radius: 3px; }
    .t { font-size: 15px; font-weight: 800; }
    .top { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
    .hint { color: var(--faint); font-size: 11px; white-space: nowrap; }
    .pg { color: var(--warn); font-weight: 700; margin-top: 2px; }
    .pg a { color: var(--warn); text-decoration: underline; }
    .pg .x { white-space: nowrap; }
    .pgok { color: var(--pos); font-weight: 700; margin-top: 2px; }
    .pgrow { display: flex; align-items: baseline; gap: 8px; margin-top: 4px; }
    .btn { flex-shrink: 0; padding: 2px 8px; border: 1px solid var(--link); border-radius: 3px; color: var(--link);
           font-weight: 600; font-size: 12px; cursor: pointer; user-select: none; }
    .btn:hover { background: color-mix(in srgb, var(--link) 15%, transparent); }
    .btn.busy { cursor: default; color: var(--faint); border-color: var(--faint); background: none; }
    .pgrow .x { font-size: 11.5px; }
    .bar { flex: 0 0 160px; height: 8px; align-self: center; border: 1px solid var(--faint); border-radius: 3px; overflow: hidden; }
    .bar .fill { height: 100%; background: var(--link); transition: width .4s ease; }
    .v { font-size: 13px; font-weight: 700; margin-top: 1px; }
    ul.why { list-style: none; padding: 0; margin: 3px 0 0; color: var(--why); }
    ul.why li { position: relative; padding: 2px 0 2px 16px; }
    ul.why .m { position: absolute; left: 0; top: 2px; font-size: 10px; }
    ul.why .bad .m { color: var(--neg); } ul.why .good .m { color: var(--pos); } ul.why .info .m { color: var(--link); }
    .bf { width: 18px; height: 18px; vertical-align: -4px; }
    .a { color: var(--soft); margin-top: 3px; font-size: 12px; }
    .tog { margin-top: 5px; color: var(--link); cursor: pointer; font-weight: 600; user-select: none; width: max-content; }
    .tog:hover { text-decoration: underline; }
    table { border-collapse: collapse; width: 100%; margin-top: 3px; }
    td { padding: 2px 0 1px; vertical-align: top; }
    tr { border-bottom: 2px solid var(--rule); }   /* row lines so each row is easy to follow */
    tr:last-child { border-bottom: none; }
    td.n { text-align: right; font-weight: 700; white-space: nowrap; padding-left: 8px; }
    td.d { color: var(--dim); padding-left: 6px; }
    .cols { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); gap: 14px; align-items: start; }
    .h { margin-top: 5px; font-weight: 700; color: var(--head); }
    .cols .h:first-child { margin-top: 3px; }
    ul { margin: 1px 0 0; padding-left: 14px; color: var(--soft); }
    .cols li { white-space: normal; overflow-wrap: anywhere; }      /* wrap onto new lines, no "..." */
    .cols li + li { margin-top: 0.7em; }                            /* blank gap between entries */
    .cols a { color: var(--link); text-decoration: none; } .cols a:hover { text-decoration: underline; }
    .x { color: var(--faint); font-weight: 400; }
    .f { margin-top: 5px; color: var(--faint); font-size: 11px; }
    .flagged { color: var(--danger); font-weight: 800; margin-top: 4px; }
    .flaggednote { color: var(--danger); font-weight: 600; margin-top: 1px; }
    .friendflag { color: var(--warn); font-weight: 400; margin-top: 4px; }
    .friendflag a { color: var(--warn); text-decoration: underline; }
    .upd { font-size: 11.5px; color: var(--link); margin-bottom: 4px; }
    .upd a { color: var(--link); font-weight: 700; }
    .support { margin-top: 8px; }
    .support a.btn { display: inline-block; text-decoration: none; color: var(--pos); border-color: var(--pos); }
    .support a.btn:hover { background: color-mix(in srgb, var(--pos) 15%, transparent); }
    .pos { color: var(--pos); } .neg { color: var(--neg); } .zero { color: var(--faint); }
  `;

  function showPopup(b) {
    clearTimeout(hideTimer);
    if (!popup) {
      popup = document.createElement("div");
      popupRoot = popup.attachShadow({ mode: "open" });
      popupRoot.innerHTML = `<style>${POPUP_CSS}</style><div class="p"></div>`;
      const box = popupRoot.querySelector(".p");
      box.addEventListener("mouseenter", () => clearTimeout(hideTimer));
      box.addEventListener("mouseleave", () => scheduleHide());
      box.addEventListener("click", e => {
        const key = e.target.dataset && e.target.dataset.pref;
        if (key) { prefs[key] = !prefs[key]; savePrefs(); fillPopup(); }
        const kind = e.target.dataset && e.target.dataset.check;   // "pg" or "probe" button
        if (kind && active && active.uid) {
          const s = getCheck(kind, active.uid);
          if (s.state === "running") return;
          if (s.timer) clearInterval(s.timer);   // "Resume now" skips the countdown
          const deep = e.target.dataset.deep === "1";
          if (deep) playDeepDiveSound();
          startCheck(kind, active.uid, { deep });
        }
      });
    }
    const fresh = !popup.isConnected || active !== b;
    active = b;
    if (b.uid) load(b.uid, false);   // hovering a forum badge that hasn't scored yet starts it
    if (!popup.isConnected) document.body.appendChild(popup);
    fillPopup();
    place(fresh);
  }

  // The side (above/below the badge) is picked when the popup opens and then kept, so
  // opening a section grows the popup away from the badge instead of jumping it out
  // from under the mouse. It opens on the roomier side so sections fit without scrolling.
  let side = "below";
  let lastRect = null;
  function place(pickSide) {
    if (!popup || !active) return;
    const box = popupRoot.querySelector(".p");
    // The DevForum redraws posts now and then, which throws our badge away (a new one is
    // added right after). Follow the new badge for the same user, or stay where we were,
    // instead of jumping to the corner and out from under the mouse.
    if (!active.host.isConnected && lastRect) {
      // The same poster can have several posts: take their badge nearest to where we were
      const dist = b => { const q = b.el.getBoundingClientRect(); return Math.hypot(q.left - lastRect.left, q.top - lastRect.top); };
      const twin = [...badges].filter(b => b !== active && b.uid === active.uid && b.host.isConnected)
        .sort((a, b) => dist(a) - dist(b))[0];
      if (twin && dist(twin) < 40) active = twin;
    }
    const live = active.host.isConnected && active.el.getBoundingClientRect();
    const r = live && live.width ? live : lastRect;
    if (!r) return;
    lastRect = r;
    const below = window.innerHeight - r.bottom - 14, above = r.top - 14;
    if (pickSide) side = below >= above ? "below" : "above";
    box.style.left = Math.min(Math.max(8, r.left), window.innerWidth - box.offsetWidth - 8) + "px";
    if (side === "below") {
      box.style.top = (r.bottom + 6) + "px"; box.style.bottom = "auto";
      box.style.maxHeight = Math.max(120, below) + "px";
    } else {
      box.style.bottom = (window.innerHeight - r.top + 6) + "px"; box.style.top = "auto";
      box.style.maxHeight = Math.max(120, above) + "px";
    }
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hidePopup, 220);
  }

  function hidePopup() {
    clearTimeout(hideTimer);
    if (popup) popup.remove();
  }

  function pts(n) {
    const cls = n > 0 ? "pos" : n < 0 ? "neg" : "zero";
    return `<span class="${cls}">${n > 0 ? "+" : ""}${n.toFixed(1)}</span>`;
  }

  function toggle(key, label) {
    const open = prefs[key];
    return `<div class="tog" data-pref="${key}">${open ? "Hide" : "Show"} ${label} ${open ? "▴" : "▾"}</div>`;
  }

  function description() {
    return toggle("showDescription", "description") + (prefs.showDescription ? `<div class="a">${esc(ABOUT)}</div>` : "");
  }

  // UGC priced over the cap: listed with a link, never counted in the UGC tally
  function projectedList(p) {
    if (!p || !p.items || !p.items.length) return "";
    const link = it => `https://www.roblox.com/${it.bundle ? "bundles" : "catalog"}/${it.id}`;
    const more = p.count > p.items.length ? `<li class="x">…and ${p.count - p.items.length} more</li>` : "";
    return `<div class="h">Possibly projected? <span class="x">(over ${p.cap} R$, not counted)</span></div><ul>` +
      p.items.map(it => `<li><a href="${link(it)}" target="_blank" rel="noopener">${esc(it.name)}</a> - ${it.price.toLocaleString("en-US")} R$ (${esc(it.via)})</li>`).join("") +
      more + "</ul>";
  }

  // Possible PG (password-guessed) account: a 4+ year gap between neighboring badge earned dates.
  // Only for old accounts, and only when the "PG check" button is clicked (it reads every badge).
  // Button shared by the slow checks ("pg", "probe")
  const checkButton = (kind, label, deep) => `<span class="btn" data-check="${kind}"${deep ? ' data-deep="1"' : ""}>${label}</span>`;

  // Rate limited: progress is saved and the check picks up again by itself
  function waitingRow(kind, s, what) {
    const secs = Math.max(0, Math.ceil((s.resumeAt - Date.now()) / 1000));
    return `<div class="pgrow">${checkButton(kind, "Resume now")}<span class="x">Roblox is rate limiting these requests. ` +
      `${s.saved ? `${s.saved.toLocaleString("en-US")} ${what} so far are saved; ` : ""}resuming where it stopped in ${secs} s.</span></div>`;
  }

  function progressRow(label, frac, text) {
    return `<div class="pgrow"><span class="btn busy">${label}</span>` +
      `<div class="bar"><div class="fill" style="width:${Math.round(frac * 100)}%"></div></div>` +
      `<span class="x">${text}</span></div>`;
  }

  function pgSection(uid, data, config) {
    const P = config.pg;
    if (!P || !data.metrics || !(data.metrics.years > P.minYears)) return "";
    const s = getCheck("pg", uid);
    const day = t => new Date(t).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
    const badge = b => `<a href="https://www.roblox.com/badges/${b.id}" target="_blank" rel="noopener">${esc(b.name)}</a> (${day(b.t)})`;
    const button = label => checkButton("pg", label);
    if (s.state === "idle") {
      return `<div class="pgrow">${button("PG check")}<span class="x">Looks for a ${P.minGapYears}+ year gap in their badge history. Reads every badge, so it can take a while.</span></div>`;
    }
    if (s.state === "running") {
      // Bar: reading the badge list (most of the time), then spot-checking dates, then reading
      // in full only the pages where a gap showed up. Request counts in the last two aren't
      // known ahead of time, so those steps creep forward.
      const p = s.progress;
      let frac = 0, text = "Starting…";
      if (p && p.phase === "list") {
        frac = 0.65 * Math.min(1, p.read / P.maxBadges);
        text = `Reading badge list: ${p.read.toLocaleString("en-US")} badges so far`;
      } else if (p && p.phase === "dates" && p.step === "samples") {
        frac = 0.7;
        text = "Spot-checking earned dates on every page…";
      } else if (p && p.phase === "dates") {
        frac = Math.min(0.97, 0.8 + 0.03 * p.done);
        text = "Found a possible gap: reading those pages' dates in full…";
      }
      return progressRow("Checking badges…", frac, text);
    }
    if (s.state === "waiting") return waitingRow("pg", s, "badges read");
    if (s.state === "error") {
      return `<div class="pgrow">${button("Try again")}<span class="x">PG check failed: ${esc(s.error)}</span></div>`;
    }
    const r = s.result;
    const capped = r.capped ? ` Only the oldest and newest ${P.maxBadges.toLocaleString("en-US")} badges were read.` : "";
    if (noBadges(r)) {
      // Zero badges is almost always a private inventory, not evidence of a PG account
      return `<div class="pg">⚠ No Badges detected. Is their inventory private?</div>` +
        `<div class="pgrow">${button("Re-check")}<span class="x">Roblox returned no badges for this account, so the PG check couldn't look for gaps.</span></div>`;
    }
    if (!pgFlagged(r)) {
      return `<div class="pgok">✅ Unlikely to be a PG account</div>` +
        `<div class="pgrow">${button("Re-check")}<span class="x">No ${P.minGapYears}+ year badge gap, and badges from the first ${P.noEarlyBadgeYears} years, in ${r.checked.toLocaleString("en-US")} badges.${capped}</span></div>`;
    }
    let html = "";
    if (r.noEarly) {
      const n = r.noEarly;
      html += `<div class="pg">⚠ Possible PG Account - No badges earned in the account's first ${P.noEarlyBadgeYears} years ` +
        `(created ${day(n.created)}; ${n.first ? `first badge ${badge(n.first)}` : "no badges at all"})` +
        ` <span class="x">(${n.years.toFixed(1)} years)</span></div>`;
    }
    html += r.gaps.map(g => `<div class="pg">⚠ Possible PG Account - Badge Gap found between ${badge(g.older)} and ${badge(g.newer)}` +
      ` <span class="x">(${g.years.toFixed(1)} years)</span></div>`).join("");
    return html + `<div class="pgrow">${button("Re-check")}<span class="x">${r.checked.toLocaleString("en-US")} badges checked.${capped}</span></div>`;
  }

  // No badges came back at all (results saved before this rule may still carry a
  // "no badges at all" noEarly, so that counts too)
  function noBadges(r) {
    return !!(r && (r.checked === 0 || (r.noEarly && !r.noEarly.first)));
  }

  // Only real PG signs put the ⚠ on the badge; zero badges is a note, not a flag
  function pgFlagged(r) {
    return !!(r && !noBadges(r) && ((r.gaps && r.gaps.length) || r.noEarly));
  }

  // ---- Probe followers ----
  function probeSection(uid, data, config) {
    const F = config.followerProbe;
    if (!F) return "";
    const s = getCheck("probe", uid);
    const button = label => checkButton("probe", label);
    if (s.state === "idle") {
      return `<div class="pgrow">${button("Probe followers")}<span class="x">Checks ${F.quickSample} random followers (one from each fifth of their follower list) for empty accounts, and ${F.deepSample} more if ${F.quickTrigger} of them are.</span></div>`;
    }
    if (s.state === "running") {
      // Bar: reading through the follower list, then the quick poll, then the deeper dive
      const p = s.progress;
      const n = v => v.toLocaleString("en-US");
      let frac = 0, text = "Reading their followers…", label = "Probing followers…";
      if (p && p.phase === "followers") {
        frac = 0.35 * (p.total ? p.read / p.total : 0);
        text = `Reading their follower list: ${n(p.read)} of ${n(p.total)}`;
      } else if (p && p.phase === "quick") {
        frac = 0.35 + 0.1 * (p.judged / p.want);
        text = `Quick poll, one from each fifth: ${p.judged} of ${p.want} checked, ${p.little} owned nothing`;
      } else if (p && p.phase === "deep") {
        label = "Deeper dive…";
        frac = 0.45 + 0.55 * (p.judged / p.want);
        // Only claim botting when the quick poll found it, not when the dive was asked for
        // (p.asked comes from the background script, so it survives rate-limit resumes)
        text = `${s.asked || p.asked ? "" : "Possible Botting detected. "}Doing a deeper dive... fifth ${p.fifth} of 5: ${p.judged} of ${p.want} checked, ${p.little} owned nothing`;
      }
      return progressRow(label, frac, text);
    }
    if (s.state === "waiting") return waitingRow("probe", s, "followers checked");
    if (s.state === "error") {
      return `<div class="pgrow">${button("Try again")}<span class="x">Follower probe failed: ${esc(s.error)}</span></div>`;
    }
    const r = s.result;
    // Followers that couldn't be judged: hidden inventories, and banned or deleted accounts
    const skippedNote = t => {
      const parts = [];
      if (t.priv) parts.push(`${t.priv} with private inventories`);
      if (t.gone) parts.push(`${t.gone} banned or deleted accounts`);
      return parts.length ? ` Skipped ${parts.join(" and ")}.` : "";
    };
    if (!r.followers) {
      return `<div class="pgrow">${button("Re-probe")}<span class="x">They have no followers to probe.</span></div>`;
    }
    if (!r.deep) {
      const q = r.quick;
      // Clean quick poll: offer the deeper dive anyway (it reuses the follower list just read)
      return `<div class="pgok">✅ No sign of botted followers</div>` +
        `<div class="pgrow">${checkButton("probe", "Do a deeper dive anyway?", true)}<span class="x">Quick poll: ${q.little} of ${q.judged} random followers (one from each fifth of their list) owned nothing or very little.${skippedNote(q)}</span></div>`;
    }
    const d = r.deep;
    const pct = d.judged ? Math.round(100 * d.little / d.judged) : 0;
    const byFifth = d.fifths ? ` Owned nothing, newest to oldest fifth: ${d.fifths.map(f => `${f.little}/${f.judged}`).join(", ")}.` : "";
    const n = v => v.toLocaleString("en-US");
    const reach = r.oldestRefused
      ? ` Read their newest ${n(r.listed)} of ${n(r.followers)} followers; Roblox refused to list the oldest ones, so the fifths cover the newest only.`
      : r.skipped
      ? ` Read the newest and oldest ${n(r.listed)} of ${n(r.followers)} followers; the ${n(r.skipped)} in the middle can't be reached (Roblox can't skip ahead).`
      : ` Sampled across all ${n(r.listed || r.followers)} followers.`;
    const line = d.flagged
      ? `<div class="pg">⚠ Possible Botted Followers - ${pct}% of probed accounts were accounts that owned nothing or very little. ` +
        `User could have possibly been "slandered" by a bot attack, use your best judgement.</div>`
      : `<div class="pgok">✅ Followers look mostly real after a deeper dive</div>`;
    return line + `<div class="pgrow">${button("Re-probe")}<span class="x">Deeper dive: ${d.little} of ${d.judged} followers owned nothing or very little (${pct}%; warns over ${Math.round(F.warnFraction * 100)}%).${byFifth}${skippedNote(d)}${reach}</span></div>`;
  }

  function probeFlagged(r) {
    return !!(r && r.deep && r.deep.flagged);
  }

  // ---- Running the slow checks (state per check and user) ----
  const checks = new Map();   // "kind:userId" -> { state: idle | running | waiting | done | error, ... }
  const getCheck = (kind, uid) => checks.get(kind + ":" + uid) || { state: "idle" };
  const setCheck = (kind, uid, s) => checks.set(kind + ":" + uid, s);

  // Users on the list in flagged-users.js get this warning (under the follower probe line)
  // Entries in flagged-users.js: a plain ID (123), or { id: 123, note: "text shown in the popup" }
  function flaggedEntry(uid) {
    const list = Array.isArray(globalThis.SRV_FLAGGED_USERS) ? globalThis.SRV_FLAGGED_USERS : [];
    if (!uid) return null;
    for (const e of list) {
      const id = e && typeof e === "object" ? e.id : e;
      if (Number(id) === Number(uid)) return { note: e && typeof e === "object" && e.note ? String(e.note) : "" };
    }
    return null;
  }
  const isFlagged = uid => !!flaggedEntry(uid);

  // Friends of flagged users: friendId -> [flagged ids]. Loaded once per page from the
  // background script (it reads only the flagged users' own friend lists).
  let flaggedFriendMap = null, flaggedFriendsLoading = false;
  function loadFlaggedFriends() {
    if (flaggedFriendMap || flaggedFriendsLoading) return;
    const list = Array.isArray(globalThis.SRV_FLAGGED_USERS) ? globalThis.SRV_FLAGGED_USERS : [];
    const ids = list.map(e => Number(e && typeof e === "object" ? e.id : e)).filter(Boolean);
    if (!ids.length) { flaggedFriendMap = new Map(); return; }
    flaggedFriendsLoading = true;
    send({ type: "flaggedfriends", ids }).then(r => {
      flaggedFriendsLoading = false;
      flaggedFriendMap = new Map();
      if (!r || !r.ok) return;
      for (const [flaggedId, friends] of Object.entries(r.friends || {})) {
        for (const f of friends) {
          if (!flaggedFriendMap.has(f)) flaggedFriendMap.set(f, []);
          flaggedFriendMap.get(f).push(Number(flaggedId));
        }
      }
      render(null);   // update every badge and an open popup
    });
  }

  // Listed users this (unlisted) user is friends with, or []
  function flaggedFriendsOf(uid) {
    if (!uid || isFlagged(uid) || !flaggedFriendMap) return [];
    return flaggedFriendMap.get(Number(uid)) || [];
  }
  const isFriendOfFlagged = uid => flaggedFriendsOf(uid).length > 0;

  // Yellow note for users who aren't on the list but are friends with someone who is
  function friendOfFlaggedWarning(uid) {
    const violators = flaggedFriendsOf(uid);
    if (!violators.length) return "";
    const links = violators.map(id => {
      const url = `https://www.roblox.com/users/${id}/profile`;
      return `${id} (<a href="${url}" target="_blank" rel="noopener">${url}</a>)`;
    }).join(", ");
    return `<div class="friendflag">⚠ User is friends with a confirmed predator on site. This could be a mistake, notify ` +
      `them or rectify the issue if this is your account. SRV is an algorithm that only tracks statistics available ` +
      `on-site and does not condone the user's actions, regardless of rating.<br>Violators: ${links}</div>`;
  }

  function flaggedWarning(uid) {
    const entry = flaggedEntry(uid);
    if (!entry) return "";
    return `<div class="flagged">☢ Warning: This user is a member of a list of users confirmed to have engaged in ` +
      `inappropriate activities with a minor. SRV is an algorithm that only tracks statistics available on-site and ` +
      `does not condone the user's actions, regardless of rating.</div>` +
      (entry.note ? `<div class="flaggednote">${esc(entry.note)}</div>` : "");
  }

  // Played when "Do a deeper dive anyway?" is clicked (sounds/deep-dive.ogg)
  function playDeepDiveSound() {
    try {
      const a = new Audio(ext.runtime.getURL("sounds/deep-dive.ogg"));
      a.volume = 0.2;   // kept quiet
      a.play().catch(() => {});   // a blocked or missing sound never stops the dive
    } catch (e) {}
  }

  // opts.deep: probe only, go straight into the deeper dive
  async function startCheck(kind, uid, opts) {
    opts = opts || {};
    const s = { state: "running", progress: null, asked: !!opts.deep };
    setCheck(kind, uid, s);
    render(uid);
    // Ask the background script how far it is twice a second, for the progress bar
    const poll = setInterval(async () => {
      const r = await send({ type: "checkprogress", kind, userId: uid });
      if (getCheck(kind, uid) !== s) return;
      s.progress = r && r.progress;
      if (popup && popup.isConnected && active && active.uid === uid) fillPopup();
    }, 500);
    const reply = await send({ type: "check", kind, userId: uid, run: true, deep: !!opts.deep });
    clearInterval(poll);
    if (getCheck(kind, uid) !== s) return;
    if (reply && reply.ok) setCheck(kind, uid, { state: "done", result: reply.result });
    else if (reply && reply.rateLimited) waitAndResume(kind, uid, reply.saved);
    else setCheck(kind, uid, { state: "error", error: (reply && reply.error) || "no answer" });
    render(uid);
  }

  // After a rate limit: count down a minute, then run again (it resumes from the saved progress)
  function waitAndResume(kind, uid, saved) {
    const w = { state: "waiting", saved, resumeAt: Date.now() + RESUME_AFTER_MS };
    setCheck(kind, uid, w);
    w.timer = setInterval(() => {
      if (getCheck(kind, uid) !== w) { clearInterval(w.timer); return; }
      if (Date.now() >= w.resumeAt) { clearInterval(w.timer); startCheck(kind, uid); return; }
      if (popup && popup.isConnected && active && active.uid === uid) fillPopup();   // countdown
    }, 1000);
  }
  const RESUME_AFTER_MS = 60000;

  // A check run in the last 24 h (on any page) shows up without clicking again
  async function peekCheck(kind, uid) {
    if (checks.has(kind + ":" + uid)) return;
    const idle = { state: "idle" };
    setCheck(kind, uid, idle);
    const reply = await send({ type: "check", kind, userId: uid, run: false });
    if (reply && reply.ok && reply.result && getCheck(kind, uid) === idle) {
      setCheck(kind, uid, { state: "done", result: reply.result });
      render(uid);
    }
  }

  // "Why the verdict?": only the unusual data points, each marked for / against / context
  function whyVerdict(why) {
    const open = prefs.showWhy;
    const head = `<div class="tog" data-pref="showWhy">Why the verdict? ${open ? "▴" : "▾"}</div>`;
    if (!open) return head;
    if (!why) return head + `<div class="a">Click the badge to rescore and get the explanations.</div>`;
    if (!why.length) return head + `<div class="a">Nothing stands out: every data point is in the normal range.</div>`;
    const mark = { bad: "▼", good: "▲", info: "●" };
    return head + `<ul class="why">${why.map(w =>
      `<li class="${w.tone}"><span class="m">${mark[w.tone] || "●"}</span>${esc(w.text)}</li>`).join("")}</ul>`;
  }

  function fillPopup() {
    const box = popupRoot.querySelector(".p");
    box.classList.toggle("light", siteIsLight());
    const r = active && active.uid && results.get(active.uid);
    let html;
    if (active && active.error) {
      html = `<div class="t">SRV - couldn't score</div><div class="v neg">${esc(active.error)}</div>`;
    } else if (!r || r.state === "loading") {
      html = `<div class="t">SRV - working…</div><div class="a">Reading this user's games, groups, followers and value. Big accounts can take a few seconds.</div>${description()}`;
    } else if (r.state === "error") {
      html = `<div class="t">SRV - couldn't score</div><div class="v neg">${esc(r.error)}</div><div class="f">Click the badge to try again.</div>`;
    } else {
      const { data, config } = r;
      const band = bandFor(data.score, config);
      let title, verdict, color;
      let bonaFide = false;
      if (data.verified) {
        title = `SRV - ${data.score}%`; verdict = `Verdict: ${band.text}`; color = band.color;
        bonaFide = config.bonaFideAt != null && data.raw >= config.bonaFideAt;
        if (bonaFide) { verdict = "Verdict: BONA-FIDE"; color = "#f2c14e"; }
      } else if (data.score >= config.deservesVerifiedAt) {
        title = `SRV - ${data.score}% - Deserves Verified`; verdict = "Verdict: Not Verified (but deserves it)"; color = "#2ecc71";
      } else {
        title = `SRV - ${data.score}%`; verdict = "Verdict: Not Verified"; color = GREY;
      }
      const icon = bonaFide ? ` <img class="bf" src="${ext.runtime.getURL("icons/bona-fide.png")}" alt="">` : "";
      // The band colors are bright for a dark background; darken them on white so they stay readable
      if (siteIsLight()) color = `color-mix(in srgb, ${color} 62%, black)`;
      // Easter egg: their text replaces the score in the title (sliding rainbow, like the badge);
      // the verdict stays as is
      const egg = easterEgg(active.uid);
      if (egg) title = `SRV - ${egg}`;
      // Rescore hint sits on the right of the rating line
      const mins = Math.round((Date.now() - data.computedAt) / 60000);
      const hint = `<span class="hint">Scored ${mins < 1 ? "just now" : mins + " min ago"} · click the badge to rescore</span>`;
      // On the DevForum, say whose score it is (the popup isn't next to their name there)
      if (active.compact) title = `${data.name}: ${title}`;
      const titleHtml = egg ? `<div class="t"><span class="rb">${esc(title)}</span></div>` : `<div class="t" style="color:${color}">${esc(title)}</div>`;
      html = `<div class="top">${titleHtml}${hint}</div>${pgSection(active.uid, data, config)}${probeSection(active.uid, data, config)}${flaggedWarning(active.uid)}${friendOfFlaggedWarning(active.uid)}<div class="v" style="color:${color}">${esc(verdict)}${icon}</div>`;
      html += whyVerdict(data.why);
      html += toggle("showBreakdown", "breakdown");
      if (prefs.showBreakdown) {
        // Points table on the left, groups and games on the right (wrapped, a gap between entries)
        const table = "<table>" + data.factors.map(f =>
          `<tr><td>${esc(f.label)}</td><td class="d">${esc(f.detail)}</td><td class="n">${pts(f.points)}</td></tr>`).join("") +
          `<tr><td><b>Total</b></td><td class="d">clamped to 0-100</td><td class="n">${pts(data.raw)}</td></tr></table>`;
        const list = (title, items) => items.length ? `<div class="h">${title}</div><ul>${items.map(i => `<li>${esc(i)}</li>`).join("")}</ul>` : "";
        html += `<div class="cols"><div>${table}</div><div>${list("Groups counted", data.groups)}${list("Top games", data.games)}${projectedList(data.projected)}</div></div>`;
      }
      html += description();
      if (data.notes.length) html += `<div class="h">Notes</div><ul>${data.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>`;
    }
    // Always last: support link (opens the game's store in a new tab)
    html += `<div class="support"><a class="btn" href="${SUPPORT_URL}" target="_blank" rel="noopener">Support Me? (Robux)</a></div>`;
    // A newer release on GitHub: one small line at the top (nothing is installed by itself)
    if (updateInfo) {
      html = `<div class="upd">⬆ SRV ${esc(updateInfo.version)} is out (you have ${esc(updateInfo.mine)}). ` +
        `<a href="${esc(updateInfo.url)}" target="_blank" rel="noopener">Download it</a></div>` + html;
    }
    box.innerHTML = html;
    place();
  }

  // Asked once per page: is there a newer SRV release? (the background script checks GitHub when
  // the browser starts and every few hours after)
  let updateInfo = null;
  send({ type: "update" }).then(r => {
    const u = r && r.ok && r.update;
    if (!u || !/^https:\/\/github\.com\//.test(String(u.url))) return;
    updateInfo = u;
    if (popup && popup.isConnected) fillPopup();
  });

  // ---------- keep badges in place as the page changes (both sites are single-page apps) ----------

  const scan = ON_FORUM ? scanForum : scanProfile;
  let queued = false;
  const tick = () => { queued = false; scan(); };
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(tick); } })
    .observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("scroll", () => { if (popup && popup.isConnected) place(); }, { passive: true });
  loadFlaggedFriends();
  scan();
})();
