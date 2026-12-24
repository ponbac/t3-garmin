# Design

Why the app and the bridge are the way they are. The [README](../README.md) says what they do.

## What a watch is for

**Answering agents' questions is the core.** A look at some hundreds of real ones shaped the app:

- Most have two to four options, and the first one is usually what the user picks. So the recommended option is one press away.
- Three out of four are too long for one card. All of those have exactly one sentence with a question mark, often the last. The card shows that sentence, not the opening.
- About a third of requests hold several questions. They are asked one at a time and sent together, as T3 Code wants them.

Reading the last message, a few fixed replies and settling come with it. Approvals, diffs, logs and starting new work are left to larger screens.

## Safety

An answer can start a deploy, so a wrong one is worse than none.

- **The watch never offers answers to a question that was not on the screen.** The card names the question its text is from. If the page asks another, the watch starts at its text.
- **Settling and replying name the run the user saw.** If the thread has gone on, they are refused. T3 Code checks this itself for settling. For a reply the bridge does, just before it sends. A retry of a reply that arrived is let through, and T3 Code answers it from its receipt.
- **State and text are of the same moment.** T3 Code gives them in two answers. If a run started in between, the bridge reads both again, and offers nothing to send if they still differ.
- **A reply never sets off work the watch did not show.** While a message waits in a thread's queue, a reply would come after it, or send it on if T3 Code holds it back. The watch says that one waits, and offers no replies.
- **Every press has an id made on the watch.** T3 Code keeps a receipt per id, so a retry on a poor connection does nothing twice.
- **"Not sent" is only said when it is certain.** If an answer was lost on the way, the watch says that it may have arrived.
- **A question is answered on the watch only if it shows whole there**, each option too. Its header comes first, unless it is the "Question" T3 Code fills in. A block of code, a picture, an option with a preview or a sign the font lacks sends it to T3 Code. So does a label that does not fit the glass, or that leaves no room for its explanation. An explanation may be cut, and then ends in "…".
- **A long message loses its middle, not its end.** Agents start with the result and ask last. The page says where something is left out.
- **What an earlier run said is marked as such** when the last one ended without a word. A reply would otherwise seem to be about it.
- **The bridge never forwards to T3 Code's API.** It has six calls: the list, one thread, answer, reply, settle and open.

## The bridge

The watch does not talk to T3 Code directly. The list alone is around 100 KB there, and T3 Code's token would sit in a file on the watch.

- It uses T3 Code's HTTP and WebSocket API, which follows T3 Code's version. The bridge asks for protocol 2 by name. If an update changes the answers, the watch shows the machine as offline, not something wrong.
- A machine that does not answer never holds up the list. The bridge names it and asks again in the background.
- A subagent's question shows on the thread it works for, and is answered on the subagent's own thread. One that was started from another machine shows as a thread of its own while it asks.
- Work that waits for the user outside T3 Code, such as a sign-in, counts as asking. The watch says so, and has nothing to answer it with.
- The list stays near 4 KB and a thread near 2 KB. Garmin documents no limit for a response, and developers report failures from about 32 KB.

## The watch

| Item | `fr57042mm` |
| --- | --- |
| Screen and input | 390 × 390 AMOLED, touch, five buttons |
| Memory | 768 KB for the app, 64 KB for the glance |
| API level | 6.0.3 |

- Requests go through Garmin Connect on the phone, and need HTTPS with a certificate the phone trusts. They reach a tailnet address through the phone's VPN, as tried on a real watch.
- The watch stops an app that computes for too long in one go. Laying out text is the heaviest work here. In the simulator the longest texts the bridge sends take about a fifth of the limit.
- When Garmin reaches no server it reports a 404 without a body. The app treats that as no contact.
- A background service runs at most every five minutes, and there are reports of its notifications not showing on several models. So the app only fetches when it is on the screen.
