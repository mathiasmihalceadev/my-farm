# Playing on a phone

The game plays by touch on phones and tablets (on-screen controls come on by themselves on a touch screen;
Settings → On-screen controls: Auto, On, Off). On an iPhone it is best installed on the home screen:
Safari cannot show a page fullscreen, but a home-screen web app runs without the browser's bars, keeps its
saves and plays offline.

## Build

```
npm run build:pwa     # dist/ with manifest.webmanifest, icons/ and sw.js (offline cache)
```

The ordinary `npm run build` (the artifact, the tests) has none of these. The icons come from the title art:
`python3 tools/pwa/make_icons.py` writes them into `pwa/`.

## Host it privately (Cloudflare, free)

Any static host over HTTPS works (a service worker needs HTTPS). Cloudflare can keep it to you alone:

1. Make a free Cloudflare account.
2. Workers & Pages → Create → import the GitHub repository (it may stay private). Branch: `main` (or the
   branch to try). Build command: `npm run build:pwa`. Deploy command: `npx wrangler deploy` (the repo's
   `wrangler.jsonc` points it at `dist/`). Every push to that branch then deploys a new version.
3. Keep it private: in the Worker's settings, turn on Cloudflare Access for its `workers.dev` address and
   allow only your email. Opening the game then asks for a one-time code sent to that email (once a month or
   so, as the session setting says).

Without Access the address is unlisted but open to anyone who has it.

## Install on the iPhone

1. Open the address in **Safari** (the home-screen option is Safari's), sign in with the code if asked.
2. Share button → **Add to Home Screen** → Add.
3. Start the game from its icon, holding the phone sideways.

Updates: a new version downloads in the background while you play and is used from the next start (close the
game from the app switcher and open it again).

## Saves

The home-screen app keeps its own saves, apart from Safari and from the artifact. To carry a game over, use
**Export save** on the title screen where it is, and **Import save** in the app.
