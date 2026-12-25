# Computer MCP Remote — gateway ↔ panel protocol (v1)

The remote gateway (`mcp-server/remote/`, Node) and the control panel
(`remote-panel/`, a native macOS app) talk through files in one folder and
through the gateway's stdin. There is **no HTTP control surface**: nothing that
arrives through the tunnel can reach a switch.

Folder: `$CMCP_REMOTE_DIR`, default `~/.local/state/computer-mcp/remote/`
(created `0700`, every file `0600`).

| File | Written by | Read by | What |
|---|---|---|---|
| `control.json` | panel (and `remote/cli.js stop`) | gateway | the switches, approvals, stop |
| `status.json` | gateway | panel | everything the panel shows |
| `activity.jsonl` | gateway | panel, person | append-only log of every remote request |
| `clients.json`, `tokens.json` | gateway | gateway | OAuth clients and **hashed** tokens |
| `known-clients.json` | gateway | gateway | An allow-list of what a client the owner approved (and that took its code) said about itself: its name, its callbacks, the grant and response types it asked for, and the id it was given. Kept 90 days from the last approval, at most 30, sealed like `clients.json`. **No secret, contact address, key, statement, token, permission, code or waiting request** - so an Emergency STOP leaves it (§3). A client revoked on the Mac is forgotten |
| `config.json` | person / setup | gateway (at start) | port, tunnel, project roots. No file: the defaults. A file that cannot be read: `serve` exits 78 and starts nothing |

## 1. The control key (only the panel can loosen)

The panel starts the gateway as a child process:

```
<node> <repo>/mcp-server/remote/cli.js serve --control-stdin
```

and writes **one line** to its stdin: 64 hex chars = a 32-byte random key made
fresh at every start. The key never touches disk. The panel keeps the pipe open;
when stdin closes (the panel quit or was killed) the gateway shuts down — remote
access fails closed with its control surface. On Quit the panel first writes
`remoteEnabled:false` and `terminalUntil:0` - never a new `stopEpoch`, which only
Emergency STOP (§3) advances - so a gateway that reads the file before its stdin
ends switches Remote off and then closes ordinarily, with every login kept.

## 2. `control.json`

```json
{ "payload": "<base64 of a UTF-8 JSON string>", "sig": "<hex HMAC-SHA256(key, payload-string-bytes)>" }
```

The HMAC is computed over the **base64 string exactly as written** (ASCII bytes),
so neither side has to agree on JSON canonicalisation.

Decoded payload:

```json
{
  "v": 1,
  "seq": 7,
  "remoteEnabled": true,
  "terminalUntil": 1762560000000,
  "stopEpoch": 0,
  "revokedClients": ["<client_id>"],
  "approvals": {
    "<requestId>": { "decision": "approve", "scopes": ["read", "execute"], "at": 1762550000000 }
  }
}
```

- `seq` increases by one on every write. The gateway ignores a payload whose
  `seq` is not greater than the last one it applied.
- `terminalUntil`: epoch ms. Terminal, Claude Code and Codex tools work only while
  `now < terminalUntil`. `0` = off. The panel sets it only after Touch ID
  (or the account password) succeeds.
- `stopEpoch`: incremented by **Emergency STOP**.
- `scopes`: `read` (status, projects, screen and app reading) and `execute`
  (terminal, Claude Code, Codex, and Computer MCP's acting tools).

**Signature rule — tightening is free, loosening needs the key.**
If `sig` is valid, the payload is applied as written. If it is missing or
invalid, the gateway applies ONLY the parts that make things stricter:
`remoteEnabled:false`, `terminalUntil` lower than now-applied (or 0), a higher
`stopEpoch`, new `revokedClients`, and `deny` approvals. It never applies an
`approve`, a `remoteEnabled:true` or a later `terminalUntil` without a valid
signature, and records `controlError` in `status.json`.

So `remote/cli.js stop` (from any shell, e.g. over SSH) can always stop, and a
command run through the remote terminal cannot switch anything back on.

Writes are atomic: write `control.json.tmp-<pid>`, `fsync`, `rename`.

## 3. Emergency STOP (panel side — must not depend on the gateway)

1. Write `control.json` with `stopEpoch+1`, `remoteEnabled:false`, `terminalUntil:0` (signed), under the
   `bridge.sqlite` writer lock that claims use. If another process holds that lock for more than 1 s, the
   file is written anyway: every hook reads it before and after its claim, and the next queue access revokes
   the rows. Only loosening writes wait for the lock. `cli.js stop` does the same.
2. Delete `tokens.json` and `clients.json` (every client's login is gone at the storage level; the Mac's own keys stay in
   the Keychain). A gateway that was saving a login when the STOP came deletes it again, and clears the ones in its memory.
   `known-clients.json` is not a credential store and stays: it lets a client that was approved before ask again with
   the id it has. Its registration is restored as a public client (auth method `none`: PKCE and token rotation
   authenticate it; the secret it once had is gone), and it gets nothing until it is approved on the Mac again (code +
   Touch ID). A client revoked on the Mac is forgotten and is not restored. Measured 24/11-2026 without the file: after a
   STOP ChatGPT's «Reconnect» answered `invalid_client` and the plugin was dead for good, because ChatGPT registers only
   when a plugin is created.
3. Send `SIGTERM` to the process groups in `status.json` → `jobs[].pgid`, to
   `tunnel.pid` and to `pid`, after checking each pid still belongs to `node`
   or `cloudflared` (`ps -o comm=`), so a reused pid is never hit.
4. After 1.5 s, `SIGKILL` the job groups and the tunnel; the gateway gets 30 s to stop its background
   sessions, then a still-running gateway (same start time) is `SIGKILL`ed too.

The gateway, on seeing a higher `stopEpoch`, does the same from its side:
wipes clients and tokens, kills every job's process group, closes every MCP
session and the Computer MCP child, stops the tunnel, writes
`status.json.stopEpochSeen`, and exits.

## 4. `status.json` (gateway → panel, rewritten at most every 500 ms, heartbeat every 2 s)

```json
{
  "v": 1, "pid": 123, "version": "0.4.1", "startedAt": 0, "heartbeatAt": 0,
  "port": 47321,
  "publicUrl": "https://example.trycloudflare.com",
  "mcpUrl": "https://example.trycloudflare.com/mcp",
  "online": true,
  "tunnel": { "mode": "quick", "state": "connected", "pid": 456, "error": null, "lastProbeOkAt": 0 },
  "remoteEnabled": true,
  "terminalUntil": 0,
  "controlSeq": 7, "stopEpochSeen": 0, "controlError": null,
  "clients": [ { "clientId": "c_…", "name": "ChatGPT", "scopes": ["read"], "approvedAt": 0, "lastSeenAt": 0, "sessions": 1 } ],
  "pending": [ { "requestId": "r_…", "clientId": "c_…", "clientName": "ChatGPT", "redirectHost": "chatgpt.com",
                 "scopesRequested": ["read", "execute"], "code": "482 913", "createdAt": 0, "expiresAt": 0 } ],
  "jobs": [ { "id": "j_…", "kind": "terminal", "pgid": 789, "startedAt": 0, "running": true, "summary": "git status" } ],
  "recent": [ { "at": 0, "client": "ChatGPT", "tool": "terminal_run", "outcome": "ok", "detail": "git status · 0.4 s" } ],
  "errors": [ { "at": 0, "kind": "auth", "message": "token expired" } ],
  "attention": [ { "key": "i:2551", "chat": "Projekt A", "line": "Skal jeg deploye til prod?", "at": 0, "session": "…" } ]
}
```

`attention` (B11): what in the bridge's queue needs the person - every chat the overview names the person as the one to act
on (`overview.js` `attentionOf`: owner ejeren - «KRÆVER DIG», and BLOKERET / INAKTIV MED KØ where the next step is the owner's),
rewritten every 10 s and written at the first round even when empty. Each entry is the chat's name and ONE line (at most 100
characters; for a question, the question itself - from where it starts, never chat text before it, also not in the same sentence). The panel announces each new `key` once with a notification («<chat> venter
på dig» + the line), within 60 s of it arising. A key names the thing, not its wording: a question by its item, an approval by
its id, a hang by the chat and the moment its conversation went quiet (so «12 min» becoming «2 t» is no new notification). A held
old instruction («gammel levering, godkend eller afvis», any instruction over 6 h old at the moment it would go in) and «kan ikke
nås» stay in `attention` until they are decided, however old they are, whatever else the chat has open; «Godkend» sends it again
with `replaces`, and the copy takes its place in the chat's line (before the later ones). A chat whose conversation is quiet
because a tool call runs (a tool_use with no result yet) is working, never «hængt?» - for up to 2 h; a call without an answer for
longer is «muligvis hængt (værktøjskald i N t)». A chat Claude Code lists as `waiting` (a permission prompt or an answer in its
window) is the person's, never «ledig» (key `wait:` + the chat + the moment it went quiet). A delivery given back after a turn
that ended on an API error that is no limit (StopFailure: an expired login, overloaded …) waits a short pause (2 min) and is
the system's; the third such end fails it, for the person, with the reason. A limit counts no try only when its reset time was
read and lies ahead (a usage limit with its time, a 429 with retry-after); one that names no time (Claude Code's `rate_limit`
for usage credits, a blocked model or a spend cap) counts like an error. The mod's cap on give-backs is the bridge's count, so a
restarted chat process does not start over. The overview's `reason`, `next` and the `attention` line are Danish, everyday words
(they are shown in the panel and read aloud): a receipt the bridge keeps in English for ChatGPT and the logs (`bridge_delivery`,
`waits_because`) is said in Danish there (`overview.js` `daReason`). An entry that arose before the panel started is not announced; the panel does
not list `attention` itself - the same chats stand with their state on its «Chats» page (`cli.js overview`) and in ChatGPT's
`bridge_overview` (`AttentionLogic.swift`).

`loopDelayMaxMs` and `loopDelayP99Ms` (8 December 2026): the gateway's own event-loop delay over the last minute, in milliseconds
(`perf_hooks.monitorEventLoopDelay`, sampled every 20 ms - an idle gateway reads about 20-25; a gateway whose thread stood still for
12 s reads about 12000). `timerJobs`: for each heavy timer job (`attention`, `lifecycle`, `board`, `agents`, `postbud`, `task`) `runs`, `ok` (rounds that did their work: not
one that met the lock, failed, was stopped or came back at once), `skipped` (the previous run was still going), `locked` (a step met
the queue's write lock; the round waits for the next tick), `errors`, `active` / `maxActive` (never above 1), `lastMs` / `maxMs` /
`totalMs` (a whole run) and `maxBlockMs` (the longest slice the job reported: a stretch without handing the thread back inside its
sliced steps - a step outside them is not in it, `loopDelayMaxMs` is the whole truth). A job whose longest stretch is over 500 ms is
named once per job per 10 minutes in the activity log (`slow-tick`). The panel does not need them.

`online` = the gateway is listening AND (no tunnel configured OR the last
end-to-end probe of `<publicUrl>/healthz` through the tunnel succeeded within
45 s). The panel shows OFFLINE when `status.json` is missing, its `pid` is dead,
or `heartbeatAt` is older than 6 s.

## 5. Connection approval (OAuth)

1. ChatGPT opens `<publicUrl>/authorize?...` in the person's browser.
2. The gateway creates a pending request with a 6-digit code and shows the code
   on that page ("approve on your Mac"). The page waits.
3. The panel lists it under **Connection requests** with the same code. The
   person checks the codes match and presses one of two buttons, **Approve - read only**
   or **Approve with execution**, with Touch ID → signed `approvals[requestId]`.
4. The gateway issues a single-use authorization code (PKCE S256), the page
   continues to ChatGPT, and ChatGPT exchanges it for a 1-hour access token and a
   rotating 30-day refresh token. Tokens are stored only as HMAC hashes.

Pending requests expire after 15 minutes; at most 5 are open at once.

## 6. MCP Events (`events.js`; off unless `config.json` has `events.enabled`)

One signed webhook per new queue item (or undeliverable instruction), offered to the most recently connected (subscribed or
refreshed) conversation first; if it does not take it, to the next one.

- **Delivery is at least once.** A delivery that gets no clear answer (timeout, dropped connection, 408/502/504) may still
  have arrived, so the same event can reach a conversation twice, or two conversations once each. `eventId` (also the
  `webhook-id` header) is the same every time (`item-<n>`, `blocker-delivery-<n>`): the receiver recognizes a repeat by it.
- `data.redelivery: true` marks an event that is offered again (to the next conversation, or in a later round) after an
  earlier delivery got no clear answer. The retries inside one delivery are the same signed request and carry no mark. The
  mark is kept in memory only: after a restart of the gateway it is gone, the `eventId` is not.
- **A receiver that does not answer** does not hold the others up: while another conversation can take the event, one gets
  1.5 s in all; one that did not answer is then tried after the others for 60 s. With no one else to go to, the normal
  10 s timeout and retries apply.
- **Cursor start.** The first subscription starts at the newest item (no old history). A new one that joins others starts
  where they are, so what still waits goes to it. A cursor the client sends (or a refresh) is kept.
