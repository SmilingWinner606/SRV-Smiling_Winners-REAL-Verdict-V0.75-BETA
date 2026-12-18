# SRV - Smiling_Winner's REAL Verdict

A browser extension (Chrome, Edge, Opera, Opera GX, Brave, Vivaldi, other Chromium browsers,
and Firefox) that puts a 0-100% badge after a
Roblox user's name and badges on their profile page, rating how earned their Verified
badge looks. Hover for the verdict, click to rescore. The popup's description and
breakdown each have a Show/Hide link, and the extension remembers which you left open.

## Install

Chromium browsers (Chrome, Edge, Opera, Opera GX, Brave, Vivaldi):

1. Open the extensions page: `chrome://extensions`, `edge://extensions`, `opera://extensions`,
   `brave://extensions` or `vivaldi://extensions`.
2. Turn on **Developer mode** (top right; on Edge, bottom left).
3. Click **Load unpacked** and pick this folder (the unzipped `SRV` folder from a release).
4. Open any `roblox.com/users/<id>/profile` page.

Firefox (140 or newer): open `about:debugging#/runtime/this-firefox`, click **Load Temporary
Add-on...** and pick `SRV-x.y.z-firefox.zip` from a release (or, on the dev PC,
`dist\firefox\manifest.json` after `publish.ps1 -DryRun`). Firefox drops temporary add-ons when
it closes, because it only keeps add-ons Mozilla has signed. The Firefox package differs only
in its manifest: a background page listing `srv-config.js`, `srv-core.js`, `srv-why.js` and
`background.js` (Firefox has no extension service workers), and the add-on id
`srv@smilingwinner606`. It keeps the `service_worker` line too, so it also works if loaded into
a Chromium browser by mistake (Chromium uses that line and ignores the list; Firefox does the
opposite). Without it, a Brave tester who loaded the Firefox download got "SRV ⚠ - Could not
establish connection. Receiving end does not exist." (v0.75.0). If the background part still
isn't running, the popup now says what to check instead of that message, after two retries a
second apart. The code is shared: it uses Firefox's `browser` API where it exists,
else Chromium's `chrome`.

After you edit a file, press the reload arrow on the extension's card (Firefox: Reload on
`about:debugging`), then refresh the Roblox tab.

## Releases and updates

Releases are on GitHub (`updates.repo` in `srv-config.js`, now
SmilingWinner606/SRV-Smiling_Winners-REAL-Verdict-V0.75-BETA; the first repo, SmilingWinner606/SRV
with v1.0.0, was made private on 2026-12-18 when the user restarted at V 0.75 BETA). When the
browser starts, and once the last answer is 6 hours old, SRV asks GitHub for the latest
release (api.github.com, no sign-in). If it's newer than this copy's `manifest.json` version,
every popup starts with a small line, "⬆ SRV x.y.z is out (you have ...). Download it", linking
to the release. Nothing installs by itself: a browser extension can't replace its own files.
To update, unzip the new `SRV` folder over the old one (same place, so the browser still knows
it and the settings stay), then reload SRV on the extensions page or restart the browser.

To publish a release (dev PC only, uses the GitHub CLI that MediaPrism's publishing uses):

```powershell
.\publish.ps1 -Version 1.0.1 -Notes "What changed"
```

It writes the version into `manifest.json`, zips every file except `publish.ps1`,
`release_readme.md` and `dist\` into `dist\SRV-1.0.1.zip` (Chromium) and
`dist\SRV-1.0.1-firefox.zip` (Firefox manifest, files at the top level; also unzipped in
`dist\firefox\`), updates the repository's front page from `release_readme.md` if it changed,
and creates the release with both zips. `-DryRun` only makes the packages.
Version numbers must go up, or installed copies won't see the release as newer.

## DevForum

On `devforum.roblox.com` every post gets a compact badge under the poster's profile picture,
as wide as the picture ("SRV" over the percentage). The same hover popup and click-to-rescore
work there; the popup title starts with the poster's Roblox name. DevForum usernames are
Roblox usernames, so the extension looks them up in batches (users.roblox.com, cached 3
days). Badges only start scoring once they scroll into view, and at most 3 users are scored
at a time, so long topics don't trip Roblox's rate limits.

## Possible PG account check

For accounts older than 8 years the popup has a **PG check** button under the rating line.
It only runs when clicked, because it reads every badge and the date each was earned. It
flags (in yellow, badges linked, with dates):

- 4+ years between two neighboring badges: "⚠ Possible PG Account - Badge Gap found
  between (older badge) and (newer badge)".
- No badge at all in the account's first 8 years: "⚠ Possible PG Account - No badges
  earned in the account's first 8 years (created ...; first badge ...)".

How it keeps requests down: the badge list has no dates, so every page of it is read (one
request per 100 badges, 1 s apart). Dates are then spot-checked: one request dates the first
and last badge of up to 50 pages. Only a page whose own first and last badges are 4+ years
apart gets dated in full. A typical account needs 1-3 date requests instead of one per 100
badges. A progress bar shows each step.

Rate limits: badge requests retry with longer waits (Roblox's Retry-After when given). If
Roblox still refuses, everything read so far is saved, the popup counts down a minute and
resumes where it stopped ("Resume now" skips the wait). Saved progress is kept 24 hours.

Long inactivity, then someone else logs in, is what a password-guessed account looks like.
If Roblox returns no badges at all, the popup says "⚠ No Badges detected. Is their
inventory private?" instead of a PG warning (no ⚠ on the badge for that).

A flagged account also gets a small yellow ⚠ on its badge. A clean check shows a green
"✅ Unlikely to be a PG account" under the rating. Works on profiles and DevForum posts. Results are saved for 24 hours
and show again without clicking; Re-check runs it again. It doesn't change the score.

## Probe followers

Under the PG check, every popup has a **Probe followers** button (also only runs when
clicked). It takes 5 random followers and checks whether each owns nothing or very little:
2 or fewer accessories, clothing items or gear in their inventory. If 2 of the 5 do, it says
"Possible Botting detected. Doing a deeper dive..." and checks 200 random followers. More than
25% (50 of 200) owning nothing shows: "⚠ Possible Botted Followers - (x%) of probed accounts
were accounts that owned nothing or very little. User could have possibly been "slandered"
by a bot attack, use your best judgement." Otherwise a green line says the followers look
real. After a clean quick poll the button becomes **Do a deeper dive anyway?**, which runs the
200-follower dive on the follower list already read (no second read of the list), and plays
`sounds/deep-dive.ogg` at 20% volume.

- Both polls sample evenly from each fifth of the follower list, newest fifth to oldest
  (quick poll: 1 per fifth; deeper dive: 40 per fifth), and the result lists how many owned
  nothing in each fifth, which shows where a bot wave sits.
- Roblox lists followers 100 at a time, only to signed-in users, and can't skip to the
  middle, so the list is read through first: up to 25,000 followers (250 pages, about 2
  minutes) it's the whole list. Bigger accounts get their newest 12,500 and oldest 12,500
  (Roblox can list oldest-first too); the result says how many in the middle weren't reached.
- Followers with private inventories, and banned or deleted followers (Roblox answers
  "Invalid user Id."), can't be judged: they're skipped and counted separately, and more are
  drawn until 5 / 200 could be judged.
- If Roblox refuses 100 followers per page it drops to 50, then 18; if it refuses the
  oldest-first list, the whole budget goes to the newest followers. Errors name the request
  that failed and what Roblox said.
- Same progress bar, 24 h saved result, rate-limit resume and ⚠ on the badge as the PG
  check. Follower-list pages go 0.4 s apart, follower inventory checks 1.2 s apart (the part
  Roblox rate limits). Settings: `followerProbe` in `srv-config.js`.

Roblox's badge APIs refuse signed-out requests, so these two calls (and only these) send
your browser's Roblox sign-in. If the badges are private, or you aren't signed in, the Notes
say the check was skipped. Collections over 2,000 badges are read from both ends and the
middle isn't checked. Settings: `pg` in `srv-config.js`.

## Flagged users list

`flagged-users.js` holds a list of Roblox user IDs you add by hand. Anyone on it gets a bold
red "☢ Warning: This user is a member of a list of users confirmed to have engaged in
inappropriate activities with a minor. ..." line under the follower probe in their popup (on
profiles and DevForum), plus a red ☢ on their badge. One entry per line with a comma: either
just the ID, or `{ id: 123, note: "..." }` to show that note in the popup under the warning,
exactly as written. Reload the extension after editing.

Anyone not on the list who is **friends** with someone on it gets a yellow (not bold) "⚠ User
is friends with a confirmed predator on site. ..." note with "Violators:" and each listed
friend's ID and profile link. Friendship goes both ways, so only the listed users' own friend
lists are read (needs your Roblox sign-in; saved 6 hours), and every profile and DevForum
post is checked against them.

## Easter eggs

`easter-eggs.js` lists users whose badge and popup title show a text of your choice instead
of their percentage: `{ id: 444131497, score: "Robux 10000 BOOM boss" }`. The text is an
animated rainbow that slides along, and the badge gets a rainbow frame and a faint rainbow tint
(brighter colors on a dark theme, darker ones on a light theme; it stands still if Windows is set
to reduce animations). Any ⚠ or ☢ mark keeps its own color. The rest of the popup (verdict,
checks, breakdown) works as normal.

## What it reads (all public; your Roblox sign-in is used only for badges, followers and friends lists)

| Source | Used for |
| --- | --- |
| users.roblox.com | Verified flag, account age |
| friends.roblox.com | follower count |
| groups.roblox.com | groups, owner, your rank, how many people share the high ranks |
| games.roblox.com | games of the user and of counted groups: lifetime visits, players now, favorites |
| catalog.roblox.com | UGC of the user and counted groups (sales estimated, see below) |
| api.rolimons.com | limited value / RAP, private inventory |
| www.rolimons.com/player/&lt;id&gt; | value history (`chart_data` in the page), for private inventories |
| api.github.com | the update check (latest release of SRV's own repository) |

## How the score is built

Points are added up, then clamped to 0-100. Every number is in `srv-config.js`.

- **Starting points**: +5 for every account.
- **Followers**: -10 at 1K or fewer, straight line up to +10 at 10K, then rises at 1/8 that
  rate and levels off near +45. Points above 10K only count fully when games, groups, UGC or
  value back them up (the bot check).
- **Account age**: -5 under 6 months, then +0.65 a year, max +8.
- **Account value** (Rolimons): +5 per tenfold above 10K R$ (100K = 5, 1M = 10, max 15).
  If the inventory is private (or Rolimons has no live number), it uses the last value on
  the player's rolimons.com page history, if that's at most 3 years old. No usable history
  = -2.
- **Games**: weighted lifetime visits (+15 per tenfold above 1M), weighted players right
  now (+8 per tenfold above 20), weighted favorites (small, max 8).
- **Group members**: weighted members, +10 per tenfold above 10K. Owning a group Roblox
  verified adds +5.
- **UGC**: estimated gross Robux sales, +25 per tenfold above 300K R$, so 30M R$ = +50.
  Roblox hides sales counts, so a normal item counts as favorites x 3 sales; a limited
  counts its real sold copies (total - remaining). Only the item's own price counts, and
  only up to 500 R$; pricier items are listed as "Possibly projected?" instead.

**Weights ("counts X%")**: the user's own games count 100%, groups they own count 100%. A
high rank (not owner) gets 50% split between everyone at or above their rank, halved again
for each role tier above theirs. 6 admins in the top tier = about 8% each. More than 25
people at or above their rank counts nothing. Groups under 1K members are skipped.
Roblox can give a role admin powers while leaving it at rank 1 (like plain members), and
those powers aren't public, so a non-default rank-1 role still counts as a high rank when
its name says staff (Admin, Moderator, Developer, Manager, Co-Owner...; `staffRoleNames`).

## Why the verdict?

The popup's first section lists only the data points that are unusually low or high, each
marked ▼ (counts against), ▲ (counts for) or ● (context). Normal values say nothing (for
example 5K-20K followers, accounts 2-10 years old, groups 1K-1M members). The wording and cut-offs are in
`srv-why.js`; they're applied when the popup asks, so edits show up on saved scores too.

| Data point | Levels |
| --- | --- |
| Followers | ≤1K, ≤5K, botted-looking (>10K with little else), >20K, >100K |
| Account age | <6 months, <2 years, 10+ years, 16+ years |
| Account value | private with no history, value from history, almost none, 1M+, 10M+ |
| Game visits | none notable (<100K), group-payout pattern, 10M+, 50M+, 500M+ |
| Players now | big game gone quiet, 1K+, 10K+ |
| Favorites | 500K+, 5M+ |
| Groups | none of real size (<1K), 1M+, 5M+, owns a verified group |
| UGC | 30M+ R$, 300M+ R$ |
| Other | Roblox staff, unverified but scores 60+ |

## Verdict bands (Verified users)

0-15 FAKE 🚯 · 16-30 Likely FAKE 🥱 · 31-40 Shaky Credibility: Could be FAKE 🍃 ·
41-60 Coin Toss ❓ · 61-85 Likely REAL 👀 · 86-100 REAL ✅

Verified users whose unclamped total reaches 115 read "Verdict: BONA-FIDE" with the gold
check icon instead of REAL ✅ (`bonaFideAt` in `srv-config.js`).

Users without Verified get a grey score, or a green "Deserves Verified" badge at 60%+.

## Calibration (2026-12-18)

- Cheese127: 100% (raw total about 133, about 117 after the resale-price fix below), from
  PM 6:06, Feed Maltigi, Low-Grade Games' 1.2M members, UGC, value, age.
- UGC fix (2026-12-18): only an item's own sale price counts, never what resellers ask. The
  free 100-copy Operation Smiler Freedom Medal (one copy listed at 20K) had counted as 2M R$.
- Price cap (2026-12-18): UGC priced over 500 R$ (`maxCountedPrice`), limiteds included,
  doesn't count at all; real UGC is almost always sold near the minimum price. Those items
  are listed in the breakdown as "Possibly projected?" with links (up to 8, then "...and N
  more"). Hallowlurker's "Do not buy!!!" at 999,999,999 R$ with 24 favorites had counted as
  about 72 billion R$; that account's UGC is now about 54K R$.
- kornelek09 (Korn): 4% (raw about 3.8). Its only big game is a 2% share of 21 Days Chained
  Together through a Developer rank in Qualion.

## Caching

Scores are kept 6 hours, Rolimons 12 h, group roles 12 h, games 6 h, UGC 24 h (in the
extension's storage, cleared after 3 days). Clicking the badge rescores, refetching the
user's own data. Group data stays cached.

## Files

- `manifest.json`: the extension manifest (MV3).
- `srv-config.js`: every tuning value.
- `srv-core.js`: gathers the data and scores it.
- `srv-why.js`: the "Why the verdict?" wording and cut-offs.
- `background.js`: service worker that does the network requests (retries on rate limits),
  caching and the update check.
- `content.js`: the badge and hover popup on profiles and DevForum posts.
- `flagged-users.js`, `easter-eggs.js`: the hand-kept lists.
- `icons\`, `sounds\`: the BONA-FIDE / extension icons and the deeper-dive sound.
- Not shipped in releases: `publish.ps1` (publishing), `release_readme.md` (the GitHub
  front page), `dist\` (built zips).
