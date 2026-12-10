# quietmap

See where people click and how far they scroll on your website, without handing their visits to anyone else. It runs on your own free Cloudflare account.

![The click map, with made-up data](docs/dashboard-clicks.jpg)

> Status: early. Maps, stuck clicks, replays, country and state, browser and system, sources and goals have run on one live personal site since December 2026.

## What it records

quietmap works in layers. Each layer says what it collects and what it costs in privacy, so you can switch off what you don't need.

**Layer 1: the core (on).** Where people click, how far they scroll, and where clicks go nowhere. Phone or desktop, page size, the date. The page address without `?` or `#`.

**Layer 2: who and where, kept coarse (on).**
- The visitor's country (two letters), and for the counts only their state or province.
- Their system (iOS, Android, macOS, Windows, Linux) and browser family (Chrome, Safari, Firefox, Edge and a few more). Never a version number.
- Their main language only, for example `en`.
- Where the visit came from: the referring site's name (`linkedin.com`), never its full address. If a link you shared carries `utm_source` or `utm_campaign`, those two tags are saved too. No other part of the address is read.

**Layer 3: optional, off until you ask.**
- **Replays:** `data-record="on"` on the script tag (see below).
- **Goals:** add `data-qm-goal="book"` to any link or button, and its clicks are counted under that name. Only the name and the day are saved.

| Never recorded |
|---|
| Cookies, visitor IDs, or any way to tell that two visits are the same person |
| IP addresses, or the full text a browser sends about itself |
| City, postcode or coordinates, ever |
| Text on the page or anything typed |
| Whether someone is new or returning (that would need a stored ID) |

**What quietmap deliberately does not do:** user profiles, funnels, tracking across sites, anything that needs a cookie. That list is what keeps it quiet. If you need those, a full analytics product fits better.

The front page of the dashboard shows visits per day, where visits came from, goals, who visits and where people got stuck. Visitors whose browser sends Global Privacy Control or Do Not Track are not counted. Anything older than 90 days is deleted.

Page addresses are saved, so if yours contain names or other personal details, don't track those pages.

### Country, and state for the counts. Never city

Cloudflare tells your Worker roughly where each request comes from, down to city. quietmap reads the country, and the state or province for the counts only, and throws the rest away. The state is never read for visitors in Europe and is never saved with a replay, so recordings carry a country and nothing finer. This is deliberate, and it is not a missing feature:

- **A city can point at one person.** Put a small city next to a page, a time, a phone or desktop label and a screen size, and on a site with few visitors that is often one identifiable person. A country is a crowd.
- **Replays make it worse.** A recording shows what someone did. A city on top of that moves a replay from "a visitor" toward "someone we could name".
- **You rarely need it.** Which country a visit came from answers the business question (is the audience where I think it is?). The street-level answer mostly feeds curiosity.
- **Less to explain.** "No cookies, country only" is a simpler promise to keep and to put in a privacy notice.

The state is the middle step: enough to see which market finds you (New York or Texas), too coarse to point at a person on its own. It sits in the counts, not the replays, because a recording is the sensitive part.

If you fork this and add city, you take on that risk and the notice that goes with it. The code only reads `country()` and `region()` in `src/worker.js`, so the choice is easy to see and easy to audit.

If your database was made before this was added, run `migrations/001-country.sql`, `migrations/002-region.sql` and `migrations/003-sources-goals.sql` once (see "Put it online"). Earlier visits show their country as "Unknown".

## Pick your colours

The dashboard ships with three colour themes: **Ember** (warm amber, the default), **Crimson** (red) and **Violet** (purple). Each is one small file in `public/themes/`.

To switch, open `public/index.html` and change one word:

```html
<link rel="stylesheet" href="/themes/ember.css" id="theme">
```

Use `ember`, `crimson` or `violet`. Redeploy and you are done.

**Using Claude Code?** Open this folder in it and say "set up my colours". A `CLAUDE.md` tells it how to switch themes or make a new one from any colour you like, and to check that the text stays readable.

## What the dashboard looks like

Everything below is made-up data from `demo.sql`, on a page called `/example`.

**Overview:** visits per day, where visits came from, goals, who visits and where people got stuck.

![The Overview tab](docs/dashboard-overview.jpg)

**Clicks:** where people click. Darker means more clicks.

![The click map](docs/dashboard-clicks.jpg)

**Scroll:** how far down the page people get.

![The scroll map](docs/dashboard-scroll.jpg)

**Stuck:** rage clicks (bursts in one spot) and dead clicks (clicks that do nothing).

![The stuck map](docs/dashboard-stuck.jpg)

## Start here if you have never done this

You need three free things before the setup steps: Node.js, a terminal and a Cloudflare account. Allow about 20 minutes.

1. **Node.js.** This runs the project on your computer. Go to [nodejs.org](https://nodejs.org), download the **LTS** version (22.13 or newer) and install it like any app.
2. **A terminal.** This is a window where you type commands. On a Mac, open **Terminal** (press Cmd and Space, type Terminal). On Windows, open **PowerShell** from the Start menu.
3. **This project.** On this page click the green **Code** button, then **Download ZIP**, and unzip it. In the terminal, go into the folder, for example `cd Downloads/quietmap-main`.
4. **A Cloudflare account** (needed only to put it online, not to try it on your computer).
   1. Go to [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up), enter your email and a password, and confirm the email Cloudflare sends you.
   2. That is all. You do not need a domain name. At the time of writing, Cloudflare's free plan does not ask for a card for Workers or the D1 database that quietmap uses. Check [Cloudflare's pricing page](https://www.cloudflare.com/plans/developer-platform/) for today's limits.
   3. The first time you deploy, Cloudflare asks you to choose a name for your free `workers.dev` address (for example `yourname.workers.dev`). Your dashboard will live at `https://quietmap.yourname.workers.dev`.
5. **Try it on your computer first** (next section). It uses made-up data and does not touch Cloudflare, so you can see whether you want it.
6. **Then put it online** (the "Put it online" section). When you run `npx wrangler login`, a browser tab opens. Click **Allow** there, then go back to the terminal.

Stuck on a word? **Worker** is the small program Cloudflare runs for you. **D1** is the small database it stores your counts in. **Deploy** means "send my copy to Cloudflare".

## Try it on your computer

You need [Node.js](https://nodejs.org) 22.13 or newer. No Cloudflare account yet. Download this project (the green **Code** button, then **Download ZIP**), unzip it and open a terminal in that folder.

```bash
npm install
cp .dev.vars.example .dev.vars
npm run db:local
npm run db:demo
npm run dev
```

Open <http://localhost:8787>. The user name can be anything; the password is the one in `.dev.vars`. You will see made-up data for a page called `/example`.

To record your own test clicks, open <http://localhost:8787/demo.html>, click and scroll, then close the tab.

## Session replays (optional, off by default)

Replays play back a visit like a silent film: the page, the scrolling and the mouse. They are off unless the tracker line says `data-record="on"`:

```html
<script src="https://YOUR-QUIETMAP/t.js" data-record="on" defer></script>
```

What that changes, plainly:

- Visitors are no longer only counted: their visit is recorded. **Your privacy notice must say so.** A footer line is enough, for example "No cookies. Visits are counted, and some are recorded anonymously. Typed text is never saved."
- Everything typed into a form is hidden, as are checkbox and radio values and hidden fields. Editable areas (`contenteditable`) are hidden too. Query strings and `#` fragments are removed from every address in the recording.
- **Text that the page itself shows is recorded exactly as shown**, because a replay is the page. If a page echoes personal text back (a search results heading, "Hello, Jane"), do not record that page. Add `data-qm-block` to any part of a page (a price list, a members' area) to keep it out of replays completely.
- Pictures stored inside the page file itself (base64) are left out of replays, so they appear blank. Pictures loaded from an address play back as normal.
- Visitors in Europe are never recorded, because there they would have to agree first. Two checks run: the Worker refuses a recording from any EU, EEA, UK or Swiss country (by Cloudflare's country, which is the reliable one), and the browser skips it by time zone as a second net. This is a sensible default, not a legal guarantee. If you have a European audience, check the rules for your case.
- Each visit gets a random ID that exists for that visit only. Nothing is stored in the browser.
- A recording stops after five minutes. Replays are deleted after 30 days (`REC_RETENTION_DAYS`) and capped at 4,000 pieces or 30 MB a day, and a sixth of that in any one hour (`REC_DAILY_CHUNKS`, `REC_DAILY_BYTES`). The last few seconds before a visitor closes the tab are usually not saved.
- Replays play inside a locked frame with scripts switched off. A replay can still load pictures and fonts from `https` addresses when you watch it, because that is how the page looks as it was; someone who forged a recording could use that to see when you watched it. They cannot read anything from your account. The recorder is [rrweb](https://github.com/rrweb-io/rrweb) 2.4.0 (MIT), copied into `public/vendor/`.

Open the **Replays** tab to watch. Speed and "skip quiet parts" are there to save you time.

### Why browser and system are coarse

The full text a browser sends about itself, with exact versions, is close to a fingerprint: on a quiet site, country plus state plus screen size plus exact version can single out one visitor. quietmap turns it into two short labels (for example `iOS` and `Safari`) and throws the original away. The labels answer the useful questions (do I need to test on iPhones? do visitors arrive inside LinkedIn's own browser?) and little else. Visits from inside an app such as LinkedIn or Instagram are grouped as `In-app`.

## Reading the maps

The **Overview** tab gives the totals. On **Maps**, **Clicks** shows where people click, **Scroll** shows how far they get, and **Stuck** shows rage clicks and dead clicks. Choose a page, a screen type and a period. Add a full-page screenshot to see the clicks on top of your page; it stays in your browser and is never uploaded. Take it at the width the page shows you.

On desktop, choose the **Layout** that matches your site. **Centred column** is for pages with a fixed-width middle; **Stretches to fit** is for pages that fill the window. Pages that do a bit of both will not line up perfectly.

## Put it online

1. `npx wrangler login`
2. `npm run db:create`. If it offers to add the database to your settings, answer no, then paste the id it prints into `wrangler.jsonc`.
3. In `wrangler.jsonc`, set `ALLOWED_ORIGINS` to your site, for example `https://yoursite.com`.
4. `npm run db:remote`. If you set this up before 09/12/2026, also run `npx wrangler d1 execute quietmap --remote --file=migrations/001-country.sql` and the same with `002-region.sql` and `003-sources-goals.sql`, once each.
5. `npm run deploy`
6. `npx wrangler secret put VIEW_PASSWORD` and choose a long password (at least 12 characters).
7. Add this to your site, with your Worker's address:

```html
<script src="https://quietmap.YOURNAME.workers.dev/t.js" defer></script>
```

8. See your maps at `https://quietmap.YOURNAME.workers.dev` and sign in with your password.

To stop counting your own visits, open your site once with `?quietmap=off` on each browser you use.

## If nothing shows up

- `ALLOWED_ORIGINS` must match your address exactly. `https://yoursite.com` and `https://www.yoursite.com` are different, so list both if you use both.
- You may have switched counting off for yourself. Open your site with `?quietmap=on`.
- A browser with Global Privacy Control or Do Not Track is not counted.
- If your site sends `Referrer-Policy: no-referrer` or `same-origin`, data is likely to be refused. Use `strict-origin-when-cross-origin`.
- If your site has a Content Security Policy, allow your Worker's address in `script-src` and `connect-src`.

## Limits worth knowing

- Only the sites in `ALLOWED_ORIGINS` can send data from a browser. Someone writing their own script can fake that, so there is also a rate limit, a daily cap (`DAILY_LIMIT`) and an hourly cap of one sixth of it. A determined script can still crowd out real visits for a while. Treat the maps as a guide, not an audit.
- Pages that scroll inside a box, not the whole window, are not supported.
- Clicks on a pinned top menu are drawn at the top of the page. Once a page is scrolled, clicks on bottom bars, pinned side panels, floating buttons and pop-ups are not recorded.
- If you update an older copy, run `npm run db:remote` again.
- A screen narrower than 768 px counts as phone, anything wider as desktop.
- Cloudflare's free plan has usage limits; check them if your site is busy.

## Your responsibility

You run your own copy and hold your own data. Say on your site that you measure clicks and scrolling, and check which privacy rules apply to you. This is not legal advice.

## Licence

[MIT](LICENSE). Provided as is, without warranty.
