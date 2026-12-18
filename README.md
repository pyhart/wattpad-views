# wattpad-views

A small local web app for Wattpad's read counter, with no dependencies. You search a story, pick it, say how many reads you want, and it fires them off while a live panel shows how it's going.

It's the Wattpad twin of my MangaToon tool. That one needed a night of taking request signing apart. Wattpad turned out to be the opposite: no signing at all, just a session cookie and a plain GET. The only real work was finding which request the server counts, and that part is written up in the research repo (private, pyhart/wattpad).

Everything here is the app side, from the shipped APK and from captures of my own account. It's for learning how the thing works, on your own account and your own stories.

## What you need

Just [Node.js](https://nodejs.org) 18+. No `npm install`, no build step, nothing to configure.

## Run it

```bash
git clone https://github.com/pyhart/wattpad-views.git
cd wattpad-views
npm start
```

It prints an address, by default `http://localhost:8800`. Open that in any browser. The server listens on all interfaces, so the same page works from a phone on your wifi at `http://<your-pc-ip>:8800`. Set `PORT` if 8800 is taken. The port is 8800 on purpose, so this does not clash with the Mobi/kuku tool, which uses 8799, if you run both on the same PC.

You sign in once. Email and password go to `POST /v4/sessions`, the server answers with a `token` cookie, and that token is saved to a local `.session.json` (gitignored) so the next start skips the login. If you already have a token from a capture you can paste it instead. There's no register button on purpose, because Wattpad's signup sits behind a reCAPTCHA and I'm not going to pretend that can be automated.

## How it works

An earlier version of this README said Wattpad has no "count this read" call and that the server just counts the `storytext` download. A full dex scan of the app proved that wrong. `storytext` is only content delivery:

```
GET https://www.wattpad.com/apiv2/storytext?id={partId}
```

The real read is a separate event. The reader logs a reading event locally (`StoryEvent`, carrying `reading_time` and `percent`) and the app batch-syncs it (`confirmBatchRead`) and fires a pageview beacon to `track.wattpad.com/api/event`. This tool only does the `storytext` fetch, so Wattpad sees a bare download and counts nothing. Why that is, and what a working version needs, is in the research repo (private, pyhart/wattpad), in `research/why-views-dont-count.md`.

A story is a group of parts, so to hit one you need a part id, and you get that from the story:

```
search   GET api.wattpad.com/v4/search/stories?query=...
story    GET www.wattpad.com/api/v3/stories/{storyId}?fields=id,parts(id)
read     GET www.wattpad.com/apiv2/storytext?id={partId}
```

`mt.js` is those three calls plus the login, and nothing else. Auth is a cookie, so there's no signature to build. In fact the whole public chain answers without any session at all, so the sign-in is more of a gate for the page than something Wattpad asks for.

## The page

Four tabs.

**Dashboard.** Step one is the target: type a title, pick a result from the grid, or paste a part id directly. Step two is how many views and how many run at once, with four presets from Light (10 views) to Turbo (2,000 views). Hit Start and the live panel shows reads done, failures, retries, reads per second and elapsed time, plus a bar per worker.

**History.** The last runs, with the story, how many went through and how fast. Kept in `.history.json`.

**Settings.** Theme, default view and concurrency numbers, and retries per view (0 to 8). The engine also slows itself down when the server pushes back with a 429 or a 5xx and speeds up again once it calms down.

**Profile.** Who you're signed in as, and sign out.

It's a PWA too, so on a phone you can add it to the home screen and it opens like an app.

## Under the hood

The runner doesn't hammer from one loop. It splits the run into lanes and spreads them over child processes, one per CPU core at most, so a big run isn't stuck on a single event loop. Each lane keeps its connection alive and retries only what can plausibly work the second time: network errors, timeouts, 429 and anything 5xx. Before a run starts it makes one real read first, so a dead session or a bad part id fails in a second instead of after a thousand failures.

On my own line a 1,000 view run finished in about two seconds at 50 lanes. How many of those the server counts is the whole problem, and the answer is none: the run only fetches `storytext` and never sends the reading event, so there is nothing for Wattpad to count. Even once that is fixed, Wattpad dedups and bot-filters by identity and IP, so the number on the story moves far less than the panel. The full reasoning is in the research repo (private, pyhart/wattpad).

## Proxies

Settings has a proxy section. Paste one proxy per line, `host:port`, or with a scheme and login like `socks5://user:pass@host:1080`. It handles SOCKS5, SOCKS4 and HTTP CONNECT, and guesses the protocol when you don't say. There's a Test all button, and two modes: failover sticks to a proxy until it breaks, rotate cycles through them. "Fall back to a direct connection" is off by default, so if every proxy is down the run stops instead of quietly using your real IP. Proxies are stored in `.proxies.json` (gitignored).

## Files

| File | What it does |
|---|---|
| `server.js` | zero-dependency web server and the `/api/*` routes the page talks to |
| `mt.js` | the Wattpad calls: login, search, story to part id, and the read |
| `runner.js` | splits a run into lanes and spreads them over child processes |
| `worker.js` | one child process, runs its lanes, retries and backs off |
| `proxy.js` | SOCKS5, SOCKS4 and HTTP CONNECT tunnels, plus the failover and rotate pool |
| `public/` | the browser UI: one html, one css, one js file, a manifest and a service worker |

## Note

I built this to understand how a real app counts reads, which is the kind of thing you run into constantly once you start poking at mobile APIs. It's for learning on your own stuff, and it does nothing to anyone else's account. Counting reads that nobody made is against Wattpad's terms, so don't point it at things you don't own.
