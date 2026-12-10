# quietmap: instructions for Claude

quietmap is a privacy-first click and scroll heatmap tool. It is plain HTML, CSS and JavaScript in `public/`, served by a Cloudflare Worker (`src/worker.js`) with a D1 database. There is no framework and no build step. Do not add one.

## When someone first opens this folder

Offer to set up their colours. Ask one question: "Which colours would you like? Ember (warm amber), Crimson (red), Violet (purple), or your own colour?" Then follow the section below.

## Switching theme

The dashboard colours live in `public/themes/`. One line in `public/index.html` picks the theme:

    <link rel="stylesheet" href="/themes/ember.css" id="theme">

Change `ember` to `crimson` or `violet`. Nothing else needs to change.

## Making a theme from one colour

1. Copy `public/themes/ember.css` to `public/themes/<name>.css`.
2. Set these values and nothing else:
   - `--accent`: the colour for the selected tab, selected filters and links, on the dark background.
   - `--heat-1`, `--heat-2`, `--heat-3`: the click colours, from faint to heavy. Same hue family, light to deep. Each must be a 6-digit hex like `#e8793a` (the heat map reads them as hex; names, `rgb()` or 3-digit hex will break it).
   - `--glow`: the accent as three numbers, for example `139, 92, 246`.
   - The light-mode `--accent` inside the `prefers-color-scheme: light` block, darker so it reads on white.
3. Check contrast: the accent must be at least 4.5:1 against the background in both dark (`#0e0f11`) and light (`#f2f2ef`) modes. If it is not, darken the light accent or lighten the dark one.
4. Point the `<link id="theme">` line in `public/index.html` at the new file.
5. Run `node --test` (needs Node 22.13 or newer). The tests do not cover colours, so also open the dashboard with `npm run dev` and look at the Overview and a click map.

## Do not

- Edit `src/worker.js` for a colour change.
- Put a real site, domain or database id into files meant for GitHub. Keep those in a private copy.
- Use em dashes in copy.
