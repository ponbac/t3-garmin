<div align="center">

<img src="assets/icon.svg" width="96" height="96" alt="">

# t3-garmin

**Your coding agents, on your wrist.**

An unofficial Garmin watch app for [T3 Code](https://t3.codes). See which threads want something,<br>read what they did, and answer without opening a laptop.

[What it does](#what-it-does) · [Buttons and colours](#buttons-and-colours) · [How it connects](#how-it-connects) · [Set it up](#set-it-up) · [Design](docs/design.md)

<img src="docs/demo.webp" width="100%" alt="A 40 second film. An agent asks if it should merge. The watch shows the question, then the recommended answer, counts down three seconds and sends it, and the thread goes on. A finished thread is then read page by page and gets the reply 'approved'.">

<sub>The app's own screens, recorded in Garmin's simulator with invented threads. The watch around them and the thread beside it are drawn.</sub>

</div>

## What it does

Agents stop to ask. Most questions have a few options, and the first one is usually the answer. That should not need a laptop. Here it takes a few presses on a watch you already wear.

- **Answer a question.** The recommended option comes first. Several questions, and questions with several choices, work too.
- **Read the last message** of a thread, page by page. Opening a finished one marks it as read in T3 Code, and BACK brings up the next.
- **Reply** with one of the texts you have chosen beforehand, or **settle** a thread once its run is over.
- **See all your machines in one list.** If one is out of reach, the watch says so.

It runs on a real 42 mm Forerunner 570, the watch it is made for.

<img src="docs/screens.webp" width="100%" alt="Eight screens of the app. All quiet, with two threads working. A long question on its first page. A question where several options can be picked. The countdown before an answer is sent, with BACK to stop it. A failed thread with the reason. A fixed reply, 'merge it'. A question with code that has to be answered in T3 Code. A send that may have arrived.">

### Hard to get wrong

An answer can start a deploy, so a wrong one is worse than none.

- **You can always stop it.** Everything sent waits three seconds, and only BACK does anything then.
- **Nothing happens twice.** A send without an answer is tried for half a minute, and T3 Code recognises a resend.
- **You answer what you have seen.** The watch offers answers only once the question has been on the screen. If the thread has gone on, a reply is refused.
- **It never guesses.** News older than a minute never says "All quiet". What the watch can't show whole, or needs your own words, says "Answer in T3 Code".

[docs/design.md](docs/design.md) has the reasons behind these choices.

## Buttons and colours

<img src="docs/buttons.webp" width="100%" alt="The watch with its buttons explained. The ring has one stop for each thread, and whoever needs you comes first. UP goes back. DOWN goes on to the next thread, page or answer. START opens, picks and sends. BACK leaves, or stops what is being sent. Violet is your turn, red failed, green done, blue working and grey read.">

Swipes and taps do the same as the buttons. The app opens on the most pressing thread, or on a summary when nothing is. A long question is cut down to the sentence that asks. START shows all of it, then the answers. A question you have read whole on its card goes straight to the answers.

## How it connects

<img src="docs/connection.svg" width="100%" alt="The watch talks to Garmin Connect on the phone over Bluetooth. The phone asks the bridge over HTTPS with a key. The bridge asks T3 Code on each of your machines. Phone, bridge and machines are in one tailnet.">

- [`watch/`](watch) is the Connect IQ app, with a glance.
- [`bridge/`](bridge) is a small service on one of your machines. It reads T3 Code on each of them and gives the watch one short list.

The bridge listens on 127.0.0.1 only. `tailscale serve` adds HTTPS and lets your tailnet in, and every request needs the watch's key. T3 Code's tokens never reach the watch.

## Set it up

You need T3 Code, [Tailscale](https://tailscale.com) on the phone and the machines, [Bun](https://bun.sh) (tried with 1.5), the [Connect IQ SDK](https://developer.garmin.com/connect-iq/sdk/) and a signing key for it.

### The bridge

1. Make a key, in a folder of its own outside the checkout:

   ```sh
   (umask 077 && mkdir -p ~/.config/t3-garmin && openssl rand -hex 32 > ~/.config/t3-garmin/watch.key)
   ```

2. On **each** machine, issue a token. Leave out the second scope where the watch may only read:

   ```sh
   t3 auth session issue --scope orchestration:read --scope orchestration:operate --ttl 90d --label "watch bridge" --token-only
   ```

3. Write `~/.config/t3-garmin/bridge.json` after [settings.example.json](bridge/settings.example.json), with that key and the tokens, and `chmod 600` it.
4. Run `bridge/install.sh`, or `bridge/install.sh <settings-file>` if you keep it elsewhere. Run it again after a change.
5. `tailscale serve --bg --https=8499 http://127.0.0.1:18499`

| Setting | Does |
| --- | --- |
| `writes` | Lets the watch answer, reply, settle and mark as read on that machine. Off unless set. The token then needs `orchestration:operate` |
| `replies` | The only texts the watch can send. The bridge refuses anything else |

> [!WARNING]
> **Whoever holds the watch key can pick offered answers and send those replies**, to agents that may have full access to your machines. The `.prg` file holds the key too. If either is lost, make a new key and rebuild. Keep the bridge off the public internet: it is made for a tailnet.

### The app

```sh
watch/build.sh <signing-key.der> https://<machine>.<tailnet>.ts.net:8499 ~/.config/t3-garmin/watch.key ~/.config/t3-garmin/threads.prg
```

Copy the file to `GARMIN/APPS` on the watch over USB. The phone must be on the tailnet when you use the app.

## Work on it

- `cd bridge && bun install && bun run check` runs formatting, lint, types and tests.
- `bun run demo` in `bridge/` serves invented threads on port 18500 with a key of 64 zeros. `SCENE` is one of those at the end of [scenes.ts](bridge/demo/scenes.ts). Build the app with `http://127.0.0.1:18500`, and turn off "Use Device HTTPS Requirements" in the simulator.
- `watch/art/render.sh` redraws the night sky and the launcher icon.

## Backlog

- Alerts from the watch app. The phone app's own alerts, which Garmin mirrors, come first.
- Spoken replies, once a real watch shows what the microphone can do.

## Licence

[MIT](LICENSE)

This is a personal project. It is not affiliated with, endorsed by or maintained by T3 Tools, Inc. or Garmin.
