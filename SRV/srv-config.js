// SRV (Smiling_Winner's REAL Verdict) - tuning knobs.
// Every factor adds (or takes away) points; the total is clamped to 0-100.
// After changing anything here, reload the extension (your browser's extensions page -> reload)
// and click an SRV badge to recompute without the cache.

self.SRV_CONFIG = {
  // Every account starts here before the factors below.
  basePoints: 5,

  // ---------- Followers ----------
  // <= low: lowPoints. low..mid: straight line up to midPoints ("sharp" part).
  // Above mid: keeps rising at aboveRateFactor (1/8) of the sharp slope at first,
  // then levels off toward midPoints + aboveMaxExtra (bots make huge counts cheap).
  followers: {
    low: 1000, lowPoints: -10,
    mid: 10000, midPoints: 10,
    aboveRateFactor: 1 / 8,
    aboveMaxExtra: 35,
    // Followers above `mid` only count fully when the rest of the account backs them up
    // (games, groups, UGC, value). Points from everything else needed for full credit:
    botSupportNeeded: 20,
  },

  // ---------- Account age ----------
  age: {
    under6MonthsPoints: -5,
    under1YearPoints: -2,
    pointsPerYearAfter1: 0.65,
    maxPoints: 8,
  },

  // ---------- Account value (Rolimons) ----------
  value: {
    floor: 10000,          // value at which points start
    pointsPerDecade: 5,    // 100K = 5, 1M = 10, 10M = 15
    maxPoints: 15,
    privateInventoryPoints: -2,
    // Private inventory: use the last value on the user's Rolimons page if it's at most
    // this old. Older (or no history) gets privateInventoryPoints instead.
    historyMaxAgeYears: 3,
  },

  // ---------- Games (own games + owned/admin group games, weighted) ----------
  games: {
    visitsFloor: 1000000,       // weighted lifetime visits where points start
    visitsPointsPerDecade: 15,  // 10M = 15, 100M = 30, 1B = 45
    visitsMaxPoints: 50,
    ccuFloor: 20,               // weighted players right now
    ccuPointsPerDecade: 8,      // 200 = 8, 2K = 16, 20K = 24
    ccuMaxPoints: 25,
    favFloor: 10000,            // weighted favorites (history beyond visits)
    favPointsPerDecade: 4,
    favMaxPoints: 8,
    minVisitsToLookUp: 5000,    // games smaller than this are skipped
    maxGamesPerOwner: 100,
  },

  // ---------- Group members (owned/admin groups, weighted) ----------
  groupMembers: {
    floor: 10000,
    pointsPerDecade: 10,        // 100K = 10, 1M = 20, 10M = 30
    maxPoints: 30,
    ownedVerifiedGroupPoints: 5, // owning a group Roblox verified (once)
  },

  // ---------- UGC sales (user + owned/admin groups, weighted) ----------
  // Roblox hides sales counts, so non-limited items are estimated as favorites x favToSales.
  // Limited items use the real sold count (total - remaining).
  ugc: {
    favToSales: 3,
    // Items priced above this don't count at all (limiteds included): real UGC is almost
    // always sold near the minimum price, so pricier items are listed in the breakdown as
    // "Possibly projected?" with a link instead of being added to the tally.
    maxCountedPrice: 500,
    floorRobux: 300000,
    pointsPerDecade: 25,        // 3M R$ = 25, 30M R$ = 50
    maxPoints: 60,
    maxPagesPerCreator: 4,      // 120 items a page
  },

  // ---------- Group roles ----------
  roles: {
    ownerShare: 1.0,
    // A high rank gets adminShare split between everyone at or above their rank
    // (owner excluded): 6 admins -> 0.5 / 6 = ~8% of the group.
    adminShare: 0.5,
    // Each role tier below the top non-owner tier halves it again (Developer under
    // Producer under Co-Owner = x0.25).
    tierFalloff: 0.5,
    maxPeopleAtOrAbove: 25,     // more people than this at/above their rank = not a "high rank"
    // Roblox communities can give a role admin powers while leaving it at rank 1 (the same rank
    // as plain members), and the powers aren't public. A non-default rank-1 role still counts
    // as a high rank when its name matches this:
    staffRoleNames: "admin|mod|moderator|owner|dev|developer|manager|staff|exec|executive|director|lead|head|president|chairman|founder|partner|builder|scripter|programmer|composer|artist|animator|designer",
    minGroupMembers: 1000,      // smaller groups are ignored
    maxGroupsToCheck: 20,       // biggest groups first
  },

  // ---------- Possible PG (password-guessed) account check ----------
  // Accounts older than minYears with public badges: look for minGapYears or more between
  // neighboring badge earned dates (long inactivity, then someone else logs in).
  // Roblox's badge APIs need you signed in to Roblox in the browser.
  pg: {
    minYears: 8,
    minGapYears: 4,
    noEarlyBadgeYears: 8,   // also flag: no badge earned in the account's first 8 years
    maxBadges: 2000,    // badges read at most (half oldest-first, half newest-first)
    requestDelayMs: 1000, // wait between badge requests, so Roblox doesn't rate limit the check
  },

  // ---------- Probe followers (button in the popup) ----------
  // Poll a few random followers; if most own nothing, poll a lot more. Both polls take the
  // same number from each fifth of the follower list (newest fifth to oldest fifth).
  // Roblox lists followers 100 at a time, only to signed-in users, and can't skip to the
  // middle, so the list is read through: up to maxFollowerPages pages it's the whole list,
  // past that the newest and oldest halves of that budget (the middle is left out).
  followerProbe: {
    quickSample: 5,        // first poll (1 per fifth)
    quickTrigger: 2,       // this many owning nothing -> deeper dive
    deepSample: 200,       // second poll (40 per fifth)
    warnFraction: 0.25,    // warn when more than this share owns nothing (50 of 200)
    littleItems: 2,        // "owns nothing or very little": this many items or fewer
    // what counts as owned items: accessories, clothing and gear
    itemTypes: "Hat,HairAccessory,FaceAccessory,NeckAccessory,ShoulderAccessory,FrontAccessory,BackAccessory,WaistAccessory,Shirt,Pants,TShirt,Gear",
    maxFollowerPages: 250, // 25,000 followers read at most (about 2 minutes at 400 ms each)
    listDelayMs: 400,      // wait between follower-list pages
    checkDelayMs: 1200,    // wait between follower inventory checks (the rate-limited part)
  },

  // ---------- Misc ----------
  robloxStaffGroupId: 1200769,

  // ---------- Verdict bands (score <= max) ----------
  bands: [
    { max: 15,  text: "FAKE 🚯",                                color: "#ff4d4d" },
    { max: 30,  text: "Likely FAKE 🥱",                         color: "#ff8a3d" },
    { max: 40,  text: "Shaky Credibility: Could be FAKE 🍃",    color: "#f2c94c" },
    { max: 60,  text: "Coin Toss ❓",                           color: "#b8b8b8" },
    { max: 85,  text: "Likely REAL 👀",                         color: "#7bd88f" },
    { max: 100, text: "REAL ✅",                                color: "#2ecc71" },
  ],
  deservesVerifiedAt: 60,
  // Verified users whose unclamped total reaches this read "Verdict: BONA-FIDE" (gold icon)
  // instead of the top band.
  bonaFideAt: 115,

  // ---------- Cache (hours) ----------
  cacheHours: { result: 6, rolimons: 12, groupRoles: 12, games: 6, ugc: 24, badges: 24, probe: 24 },

  // ---------- Updates ----------
  // When the browser starts (and every few hours after) SRV asks this GitHub repository for its latest
  // release; if it's newer than this copy, the popup says so with a link. Nothing is installed.
  updates: { repo: "SmilingWinner606/SRV-Smiling_Winners-REAL-Verdict-V0.75-BETA", checkHours: 6 },
};
