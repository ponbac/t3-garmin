<img src="assets/icon.svg" width="64" height="64" alt="">

# t3-garmin

An unofficial Garmin watch app for [T3 Code](https://t3.codes). See which threads want something, read what they said, and answer from the wrist. Made for the 42 mm Forerunner 570.

> This is a personal project. It is not affiliated with, endorsed by or maintained by T3 Tools, Inc. or Garmin.

![The app, with invented threads](docs/screens.png)

- `watch/` is the Connect IQ app, with a glance.
- `bridge/` is a small service on one of your machines. It reads T3 Code on each of them and gives the watch one short list.
- [docs/design.md](docs/design.md) has the choices behind it.

Status: works in the simulator against real threads. **Not yet tried on a watch.**

```mermaid
flowchart LR
  W[Watch] -- Bluetooth --> P[Garmin Connect on the phone]
  P -- tailnet, HTTPS + watch key --> B[Bridge]
  B --> D[T3 Code on the same machine]
  B -- tailnet --> O[T3 Code on another machine]
```

## How it works on the wrist

**The ring is the map.** Every screen is one stop on it. DOWN goes on, UP goes back, START acts, BACK leaves. Swipes and taps do the same.

- The app opens on the most pressing thread, or on a summary when nothing is.
- **Violet means it is your turn.** Blue is working, green done, red failed, grey read.
- A long question is cut down to the sentence that asks. START shows all of it, page by page, then the answers. A question you have read whole on its card goes straight to the answers.
- Everything sent waits three seconds, and only BACK does anything then. A send without an answer is tried for half a minute, and a resend never happens twice.
- Opening a finished thread marks it as read in T3 Code, once its text is on the screen. BACK then brings up the next one.
- News older than a minute never says "All quiet". Neither does the watch when a machine is out of reach.
- What the watch can't show whole, or needs your own words, says "Answer in T3 Code".
- A thread can be settled once its run is over.

## The bridge

It listens on 127.0.0.1 only. `tailscale serve` adds HTTPS and lets your tailnet in, and every request needs the watch's key.

1. Make a key, in a folder of its own outside the checkout:

   ```sh
   (umask 077 && mkdir -p ~/.config/t3-garmin && openssl rand -hex 32 > ~/.config/t3-garmin/watch.key)
   ```

2. On **each** machine, issue a token. Leave out the second scope where the watch may only read:

   ```sh
   t3 auth session issue --scope orchestration:read --scope orchestration:operate --ttl 90d --label "watch bridge" --token-only
   ```

3. Write `~/.config/t3-garmin/bridge.json` after [settings.example.json](bridge/settings.example.json), with that key and the tokens, and `chmod 600` it.
4. Run `bridge/install.sh` (it needs Bun, tried with 1.5), or `bridge/install.sh <settings-file>` if you keep it elsewhere. Run it again after a change.
5. `tailscale serve --bg --https=8499 http://127.0.0.1:18499`

| Setting | Does |
| --- | --- |
| `writes` | Lets the watch answer, reply, settle and mark as read on that machine. Off unless set. The token then needs `orchestration:operate` |
| `replies` | The only texts the watch can send. The bridge refuses anything else |

**Whoever holds the watch key can pick offered answers and send those replies**, to agents that may have full access to your machines. The `.prg` file holds the key too. If either is lost, make a new key and rebuild. Keep the bridge off the public internet: it is made for a tailnet.

## Build and install the app

You need the [Connect IQ SDK](https://developer.garmin.com/connect-iq/sdk/) and a signing key.

```sh
watch/build.sh <signing-key.der> https://<machine>.<tailnet>.ts.net:8499 ~/.config/t3-garmin/watch.key ~/.config/t3-garmin/threads.prg
```

Copy the file to `GARMIN/APPS` on the watch over USB. The phone must be on the tailnet.

## Work on it

- `cd bridge && bun install && bun run check` runs formatting, lint, types and tests.
- `bun run demo` in `bridge/` serves invented threads on port 18500 with a key of 64 zeros. `SCENE` is one of those at the end of [scenes.ts](bridge/demo/scenes.ts). Build the app with `http://127.0.0.1:18500`, and turn off "Use Device HTTPS Requirements" in the simulator.
- `watch/art/render.sh` redraws the night sky and the launcher icon.

## Backlog

- Alerts from the watch app. The phone app's own alerts, which Garmin mirrors, come first.
- Spoken replies, once a real watch shows what the microphone can do.

## Licence

[MIT](LICENSE)
