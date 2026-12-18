// SRV "Why the verdict?" explanations.
// Each data point has a few levels from worst to best. Only unusual values get a line;
// normal, middle-of-the-road values (like 5K-20K followers) say nothing.
// tone: "bad" (counts against), "good" (counts for), "info" (context, neither).
// Edit the wording or the cut-offs freely; reload the extension afterwards.

(function () {
  const fmt = n => self.SRVCore.fmt(n);
  const num = n => Math.round(n).toLocaleString("en-US");

  function explain(m, verified, raw) {
    if (!m) return [];
    const out = [];
    const add = (tone, text) => out.push({ tone, text });
    const theUser = verified ? "The user is Verified but" : "The user";
    const OFF_SPOTLIGHT = "their games may be popular with young children, or they could be \"out of the spotlight\" (OST composer, etc.)";

    // ---------- Followers ----------
    const f = m.followers;
    if (f != null) {
      if (f <= 1000) {
        add("bad", verified
          ? `${theUser} only has ${num(f)} followers. Highly indicative of bought Verified status. Alternatively, ${OFF_SPOTLIGHT}.`
          : `${theUser} only has ${num(f)} followers, so they aren't a widely known figure (yet).`);
      } else if (f <= 5000) {
        add("bad", verified
          ? `${theUser} only has ${num(f)} followers. Possibly indicative of bought Verified status. Alternatively, ${OFF_SPOTLIGHT}, or a backup dev / co-owner.`
          : `${theUser} only has ${num(f)} followers, a small following for someone who'd deserve Verified.`);
      } else if (f > 10000 && m.followerSupport < 0.5) {
        add("bad", `The user has ${num(f)} followers, but almost nothing else (games, groups, UGC, value) backs that up. Follower counts like this with nothing behind them are often botted, so they only got partial credit.`);
      } else if (f > 100000) {
        add("good", "The user has an exceptional following, far outside the range of typical botted follower counts. Very likely to be a known figure. Users that bot followers often stop at 7-11K followers.");
      } else if (f > 20000) {
        add("good", "The user has a strong following. Users that bot followers often stop at 7-11K followers.");
      }
    }

    // ---------- Account age ----------
    const y = m.years;
    if (y < 0.5) {
      add("bad", `The account is only ${Math.max(1, Math.round(y * 12))} months old. ${verified ? "A brand-new account with Verified is a strong sign the badge was bought or handed out to a friend or alternate account" : "Very few earned reputations are this new"}.`);
    } else if (y < 2) {
      add("bad", `The account is only ${y.toFixed(1)} years old. ${verified ? "Young for a Verified account; earned badges usually sit on accounts with years of history" : "Young accounts rarely have an earned reputation yet"}. It may also be a new alt of an established dev.`);
    } else if (y >= 16) {
      add("good", `The account is ${y.toFixed(0)} years old, from Roblox's early days. Not a throwaway account. Accounts this old could, however, be password-guessed. Look for a long gap in their badge history to recent years.`);
    } else if (y >= 10) {
      add("good", `The account is ${y.toFixed(0)} years old. Unlikely to be an alternate account or new user.`);
    }

    // ---------- Account value ----------
    const v = m.value || {};
    const date = ts => new Date(ts * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
    const valueNow = v.live > 0 ? v.live : v.history ? v.history.value : 0;
    if (v.history) {
      add("info", `The inventory is ${v.private ? "private" : "unreadable"} right now, so its value comes from the last Rolimons record (${fmt(v.history.value)} R$ on ${date(v.history.ts)}).`);
    }
    if (valueNow >= 10000000) {
      add("good", `The account holds about ${fmt(valueNow)} R$ in limiteds, among the richest accounts on Roblox. A fortune like that is nearly impossible to fake.`);
    } else if (valueNow >= 1000000) {
      add("good", `The account holds about ${fmt(valueNow)} R$ in limiteds. Large inventories are costly to fake and usually belong to long-time, invested players.`);
    } else if (v.private && !v.history) {
      add("bad", `The inventory is private${v.staleHistory ? ` and the last Rolimons value (${fmt(v.staleHistory.value)} R$) is years old` : " and Rolimons has no value history"}. Users who hide their inventory usually don't trade, so the real account value is likely low.`);
    } else if (!v.private && !v.unavailable && !v.notOnRolimons && valueNow < 1000) {
      add("info", "The user owns almost no limited items. Not damning on its own; plenty of real devs never trade.");
    } else if (v.notOnRolimons && verified) {
      add("info", "Rolimons has never scanned this account, so it has likely never owned or traded notable limiteds.");
    }

    // ---------- Games: visits ----------
    const bs = m.biggestShared;
    if (bs && bs.visits >= 10000000 && m.wVisits < bs.visits * 0.1) {
      add("bad", `Most of the visits come from ${bs.name} (${fmt(bs.visits)} visits), where they're one of several high ranks in ${bs.group}, so only ${(bs.share * 100).toFixed(1)}% counts. A high rank in someone else's hit game is the classic group game payout route to Verified.`);
    }
    if (m.wVisits < 100000) {
      add("bad", verified
        ? `Neither the user nor any group they own or run has a game with notable visits (${fmt(m.wVisits)} counted). Verified is mostly earned through popular games. Alternatively, they may work on games owned by people or groups they don't run.`
        : `Neither the user nor any group they own or run has a game with notable visits (${fmt(m.wVisits)} counted).`);
    } else if (m.wVisits >= 500000000) {
      add("good", `Their games have about ${fmt(m.wVisits)} visits counted. That's front-page, household-name territory on Roblox.`);
    } else if (m.wVisits >= 50000000) {
      add("good", `Their games have about ${fmt(m.wVisits)} visits counted, a proven hit that's hard to explain without real development work.`);
    } else if (m.wVisits >= 10000000) {
      add("good", `Their games have about ${fmt(m.wVisits)} visits counted, well past what most developers ever reach.`);
    }

    // ---------- Games: players right now ----------
    if (m.wCcu >= 10000) {
      add("good", `About ${num(m.wCcu)} people are playing their games right now. That's a top experience on Roblox today.`);
    } else if (m.wCcu >= 1000) {
      add("good", `About ${num(m.wCcu)} people are playing their games right now, a healthy amount.`);
    } else if (m.wVisits >= 10000000 && m.wCcu < 20) {
      add("info", `Their games have ${fmt(m.wVisits)} visits but almost nobody is playing right now. They may be washed, it may be a slow season (exams), or they make seasonal games like Egg Hunts.`);
    }

    // ---------- Games: favorites ----------
    if (m.wFav >= 5000000) {
      add("good", `Players have favorited their games about ${fmt(m.wFav)} times, a massive and lasting fanbase.`);
    } else if (m.wFav >= 500000) {
      add("good", `Players have favorited their games about ${fmt(m.wFav)} times, a lasting fanbase rather than a passing spike.`);
    }

    // ---------- Groups ----------
    if (m.wMembers >= 5000000) {
      add("good", `The groups they own or run count about ${fmt(m.wMembers)} members, one of the largest communities on Roblox.`);
    } else if (m.wMembers >= 1000000) {
      add("good", `The groups they own or run count about ${fmt(m.wMembers)} members, a large community that's hard to build by accident.`);
    } else if (verified && m.wMembers < 1000) {
      add("bad", `They don't own or run any group of real size (${fmt(m.wMembers)} members counted). Most earned Verified badges come with a studio or community group.`);
    }
    if (m.ownedVerifiedGroup) {
      add("good", `They own ${m.ownedVerifiedGroup}, a group Roblox itself has Verified.`);
    }

    // ---------- UGC ----------
    if (m.wUgc >= 300000000) {
      add("good", `Their UGC has sold an estimated ${fmt(m.wUgc)} R$, a top marketplace creator. (Roblox hides sales, so this is estimated from favorites.)`);
    } else if (m.wUgc >= 30000000) {
      add("good", `Their UGC has sold an estimated ${fmt(m.wUgc)} R$, enough on its own to make Verified believable. (Roblox hides sales, so this is estimated from favorites.)`);
    }

    // ---------- Misc ----------
    if (m.staff) {
      add("info", "This is Roblox staff. Staff often have no game or real following of their own (surprise, surprise!), so the score can read low.");
    }
    if (!verified && raw >= 60) {
      add("info", "Not Verified, but this account scores like one that earned it. Could be a controversial figure, or a co-dev that doesn't know or care to get Verified through payroll.");
    }
    return out;
  }

  self.SRVWhy = { explain };
})();
