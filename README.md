# SRV - Smiling_Winner's REAL Verdict V 0.75 BETA

This is a beta: it works, but the scoring is still being tuned and things may change between
versions.

A browser extension for Chrome, Edge, Opera, Opera GX, Brave, Vivaldi and Firefox that rates how earned a Roblox
user's **Verified** badge looks, from 0 to 100%. A badge appears after the name on every Roblox
profile, and under each poster's picture on the DevForum. Hover it for the verdict and the
reasons, and click it to rescore.

It's built from what's public on Roblox: games and their visits, groups and the user's rank in
them, UGC sales, followers (with a bot check), account age and limited value. It also has
optional checks: possible PG (stolen) accounts from badge history, and botted followers from a
sample of the user's followers. Treat the rating with discretion: it isn't always a sign of a
user's true notoriety, but it's much closer than Roblox's Verified system.

![SRV on a Verified account it rates 100%, BONA-FIDE: the popup shows both optional checks passed, the reasons, and the points breakdown](screenshots/example-bona-fide.png)

*A Verified account SRV rates 100% (BONA-FIDE), with the PG check and follower probe run.*

![SRV on a Verified account it rates 1%, FAKE: the popup lists the reasons and the points breakdown](screenshots/example-fake.png)

*A Verified account SRV rates 1% (FAKE), with the reasons and the points breakdown.*

## Is it safe?

Being careful with Roblox extensions is smart: fake ones are a common way accounts get stolen.
Here's what SRV can and can't do, and where to check it yourself.

- **You can read every line.** The [`SRV` folder](SRV) in this repository holds the same files
  as the download (the Firefox download differs only in `manifest.json`). It's plain, readable
  JavaScript, nothing minified or scrambled, and SRV never downloads code to run later: what's
  in that folder is everything it runs.
- **It can't read your Roblox cookie.** An extension needs the "cookies" permission to read
  cookies, and SRV doesn't ask for it. [`manifest.json`](SRV/manifest.json) asks only for
  `storage` (to save your settings and recent results in your browser) and for access to
  roblox.com and rolimons.com.
- **It only reads, it never acts.** Every web request is in
  [`background.js`](SRV/background.js) and [`srv-core.js`](SRV/srv-core.js), and they only
  read: games, groups, followers, badges, values. Nothing in SRV buys, trades, sends messages or
  friend requests, or changes anything on your account.
- **Your sign-in is used for three lists only.** Roblox shows badge, follower and friends lists
  only to signed-in visitors, so those requests (marked `login: true` in the code) go out with
  your sign-in. Your browser adds it to the request; SRV itself never sees it. Every other
  request goes out signed out.
- **There's no server behind it.** SRV talks only to Roblox, Rolimons (limited values) and
  GitHub (to check for a new version). No analytics, and nothing is sent to its maker.
- **You can check your download.** The release page lists a SHA-256 next to each zip. To make
  sure yours is the published file, compare it with the output of `Get-FileHash SRV-x.y.z.zip`
  (Windows PowerShell) or `shasum -a 256 SRV-x.y.z.zip` (Mac).

## Install

Works on computers (Windows, Mac, Linux), not on phones. Safari isn't supported.

Jump to your browser: [Chrome](#google-chrome) · [Edge](#microsoft-edge) ·
[Opera / Opera GX](#opera-and-opera-gx) · [Brave](#brave) · [Vivaldi](#vivaldi) ·
[other Chromium browsers](#other-chromium-browsers) · [Firefox](#firefox)

### First: get the SRV folder (every browser except Firefox)

1. Open the [newest release](../../releases/latest) and download **SRV-x.y.z.zip** (not the one
   ending in `-firefox`).
2. Unzip it somewhere it can stay:
   - **Windows:** right-click the zip, click **Extract All...**, click **Browse...**, pick your
     **Documents** folder and click **Extract**. You now have `Documents\SRV`.
   - **Mac:** double-click the zip in Downloads, then drag the `SRV` folder it made into your
     **Documents** folder.
3. Leave the `SRV` folder where it is from now on. The browser runs SRV straight from it, so
   moving or deleting it removes SRV.

Then follow the steps for your browser.

### Google Chrome

1. Type `chrome://extensions` into the address bar and press Enter (or click the **⋮** menu,
   then **Extensions**, then **Manage Extensions**).
2. Turn on the **Developer mode** switch in the top right corner.
3. Click **Load unpacked**, which has just appeared at the top left.
4. Pick the `SRV` folder (the one with `manifest.json` inside) and click **Select Folder**.
5. Open any Roblox profile: the SRV badge appears after the name.

### Microsoft Edge

1. Type `edge://extensions` into the address bar and press Enter (or click the **...** menu,
   then **Extensions**, then **Manage extensions**).
2. Turn on the **Developer mode** switch in the bottom left corner.
3. Click **Load unpacked**, which has just appeared at the top of the page.
4. Pick the `SRV` folder (the one with `manifest.json` inside) and click **Select Folder**.
5. Open any Roblox profile: the SRV badge appears after the name.

### Opera and Opera GX

1. Press **Ctrl+Shift+E** (Mac: **Cmd+Shift+E**), or type `opera://extensions` into the address
   bar and press Enter.
2. Turn on the **Developer mode** switch in the top right corner.
3. Click **Load unpacked**, which has just appeared at the top left.
4. Pick the `SRV` folder (the one with `manifest.json` inside) and click **Select Folder**.
5. Open any Roblox profile: the SRV badge appears after the name.

### Brave

1. Type `brave://extensions` into the address bar and press Enter (or open the **≡** menu, then
   **Extensions**).
2. Turn on the **Developer mode** switch in the top right corner.
3. Click **Load unpacked**, which has just appeared at the top left.
4. Pick the `SRV` folder (the one with `manifest.json` inside) and click **Select Folder**.
5. Open any Roblox profile: the SRV badge appears after the name.

### Vivaldi

1. Type `vivaldi://extensions` into the address bar and press Enter (or open the Vivaldi menu,
   then **Tools**, then **Extensions**).
2. Turn on the **Developer mode** switch in the top right corner.
3. Click **Load unpacked**, which has just appeared at the top left.
4. Pick the `SRV` folder (the one with `manifest.json` inside) and click **Select Folder**.
5. Open any Roblox profile: the SRV badge appears after the name.

### Other Chromium browsers

Most other browsers built on Chromium (Arc, Yandex, Chromium itself...) work the same way: open
the browser's menu, go to **Extensions** and then **Manage extensions**, turn on **Developer
mode**, click **Load unpacked** and pick the `SRV` folder.

### Firefox

Regular Firefox only keeps add-ons that Mozilla has signed, and SRV isn't signed yet. Until it
is, it runs as a temporary add-on, which Firefox removes when it closes.

1. Open the [newest release](../../releases/latest) and download **SRV-x.y.z-firefox.zip**.
   Don't unzip it.
2. Type `about:debugging#/runtime/this-firefox` into the address bar and press Enter.
3. Click **Load Temporary Add-on...**.
4. Pick the `SRV-x.y.z-firefox.zip` you downloaded and click **Open**.
5. Open any Roblox profile: the SRV badge appears after the name.

Do steps 2-4 again each time you restart Firefox.

**To keep it installed** (Firefox Developer Edition, Nightly or ESR only; regular Firefox
doesn't allow this):

1. Type `about:config` into the address bar, press Enter and accept the warning.
2. Search for `xpinstall.signatures.required` and double-click it so it says `false`.
3. Rename the downloaded zip so it ends in `.xpi` instead of `.zip`.
4. Type `about:addons` into the address bar, click the gear icon, then **Install Add-on From
   File...**, pick the `.xpi` and click **Add**.

**If no badge appears in Firefox:** type `about:addons` into the address bar, click SRV, open
the **Permissions** tab and turn on the switches for the Roblox and Rolimons sites, then refresh
the Roblox page.

### If something goes wrong

- **The badge says "SRV ⚠" and the popup says SRV's background part isn't running** (older
  versions: "Could not establish connection. Receiving end does not exist"): open your
  browser's extensions page and find SRV. If it has an **Errors** button, or you loaded the
  `-firefox` download in a Chromium browser, click **Remove**, then load the `SRV` folder from
  **SRV-x.y.z.zip** as described above. Refresh the Roblox page afterwards.
- **No badge at all:** make sure SRV's switch is on, on the extensions page, then refresh the
  Roblox page.
- **"Extension was reloaded - refresh the page":** SRV was reloaded or updated while the page
  was open. Refresh the page.

## Updates

SRV checks this page for a new release when your browser starts, and every few hours after
that. When one is out, the popup shows a small line at the top: "SRV x.y.z is out", with a
download link. Nothing is installed by itself. To update:

- **Chromium browsers:** download the new zip and unzip it to the **same place** as before,
  replacing the files. The folder has to stay where it is: your browser knows SRV by its
  folder, and your settings and saved results stay with it. Then press the reload arrow on SRV
  on the extensions page, or restart the browser.
- **Firefox (temporary add-on):** load the new `-firefox` zip the next time you add it.

## Privacy

See [Is it safe?](#is-it-safe) for what SRV sends where. Scores and check results are saved in
your browser for a few hours to a few days, to keep requests down, and removing SRV deletes
them.

The full documentation (how the score is built, every check, the settings) is
[`SRV/README.md`](SRV/README.md), also inside the download.
