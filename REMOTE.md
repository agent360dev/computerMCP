# Computer MCP Remote and its whiteboard

Talk to ChatGPT and let it use your Mac: read your projects, run terminal commands,
hand work to Claude Code or Codex, control apps through Computer MCP, and draw on whiteboards
that are saved on the Mac and shown live on your TV.

It is **opt-in and separate** from the Computer MCP server you install from npm. That server, its
32 tools and its promise of "no shell, no file access, no network calls" are unchanged; this
lives in `mcp-server/remote/` and `remote-panel/` and is not in the npm package.

**The whiteboard is not included in this version.** Without it the
panel says «The whiteboard is not installed», the whiteboard and TV tools answer the same, and everything else here
works as described. What this document says about whiteboards and the TV applies once a whiteboard is installed.

```
ChatGPT (web · iPhone · Voice?) ─HTTPS─▶ Cloudflare ◀─outbound tunnel─ cloudflared ─▶ 127.0.0.1:47321 gateway
                                                                                        │ OAuth 2.1, /mcp
          ┌─────────────────────────────────────────────────────────────────────────────┤
          │ projects (read)  terminal · Claude Code · Codex (jobs)   Computer MCP (child, unchanged)
          │                                                                             │
          └── whiteboard service 127.0.0.1:47322 ── SQLite per board ── tldraw sync ──── Mac editor
                     │ LAN :47323 (only while a display is connected, read-only)
                     └── Chromecast with Google TV ── TV
Panel (native app): ONLINE/OFFLINE · remote on/off · terminal on/off (Touch ID) · approvals · STOP
```

## Compatibility report (7 November 2026)

**V** = verified here by running it · **D** = stated in official documentation, not run here ·
**U** = untested.

| Question | Answer | |
|---|---|---|
| Does ChatGPT accept a custom remote MCP server? | Yes, "Add custom MCP server" (now under Plugins), read **and** write tools; write tools ask for confirmation by default; `readOnlyHint` is honoured. | D |
| Where can it be added? | On the web (chatgpt.com) only; once added it is available to the account, including the iPhone app. | D (mobile use: inferred) |
| Which plans? | No official matrix found. An OpenAI staffer (1 Oct 2026) said all eligible users; Plus accounts still missed it on 19 Oct. Check your account. | U |
| Transport | Streamable HTTP (SSE also accepted). URL ends in `/mcp`. | D · this server: V |
| Authentication | OAuth 2.1 + PKCE S256 + protected-resource metadata + `WWW-Authenticate`; DCR supported (CIMD preferred); with `iss` in every authorization response ChatGPT uses `https://chatgpt.com/connector_platform_oauth_redirect`. No static API keys. | D · this server: V (loopback) |
| **Can the tools run during a live ChatGPT Voice conversation on iOS?** | **Not established.** No official page says so. Help-centre excerpts say a 23 Sep 2026 release brought plugins to Live voice on iOS, with approvals made on screen (not by voice); whether user-added custom MCP servers count is not stated. Earlier reports said MCP tools do not run in voice. **Needs the live test below.** | U |
| Claude Code (`claude -p --output-format stream-json --permission-mode plan\|acceptEdits`) | Answers through the gateway in 4.9 s, session resumable. | V |
| Codex (`codex exec -s read-only\|workspace-write -C <project>`) | Invocation correct (stub-verified); the real run was refused by Codex's own usage limit and is not measured here. | V (args) · U (live) |
| Cast discovery of the TV | A `Chromecast HD` on the home network, found by mDNS (port 8009). | V |
| Cast control of the TV | Sender verified against a simulated device; the real device was asleep (no answer on 8009) and the whiteboard's own receiver is not registered yet. | U |
| Custom Cast receiver | One-time $5 Google Cast developer fee; unpublished receivers may use an `http://<LAN-IP>` URL and run on registered devices only. | D |
| tldraw licence | The code treats any `http:` origin (localhost, a LAN IP) as development. Over `https:` on a real domain the editor needs a licence key (else console errors and a blank editor after 5 s). Licence terms: https://tldraw.dev/pricing | V (code) · D (terms) |

## Setup on the Mac (once)

```bash
cd <repo>/mcp-server && npm ci
<repo>/remote-panel/build.sh            # builds "remote-panel/build/Computer MCP Remote.app"
ditto "<repo>/remote-panel/build/Computer MCP Remote.app" "/Applications/Computer MCP Remote.app"
open "/Applications/Computer MCP Remote.app"
```

**The app must live in Applications (Programmer): `/Applications/Computer MCP Remote.app`.** macOS ties Accessibility
and Screen Recording to the app that starts the Computer MCP tools - the panel, `dk.agent360.computer-mcp.remote`
(measured in tccd's log, `mcp-server/remote/permissions.js`) - and lists it in System Settings by where it lies. One copy
in Applications is the one that runs and the one System Settings shows. The build folder is not a home for it: every
build moves the app there aside to `.previous`, so System Settings and Finder can end up pointing at a copy that no
longer runs.
`mcp-server/remote/deploy-local.sh` puts the new build in Applications on every deploy (and the previous one on
`--rollback`); open the panel from there.

Give the permissions from the panel itself, not by hunting in System Settings: its overview, **Permissions**, shows each
one as the gateway measured it and offers one button - **Grant access** (macOS asks; if it does not, the right page in
System Settings opens), **Fix** (a permission given to an older build: the old entry is removed for this app only, after
a confirmation, and macOS asks again) or **Restart the panel** (Screen Recording is given but only takes effect after a
restart; remote access switches off as with Cmd-Q). The panel, the gateway's texts and the scripts speak English by
default; `"language": "da"` in `~/.local/state/computer-mcp/remote/config.json` gives Danish («Tilladelser», «Giv adgang»,
«Ret», «Genstart panelet» and so on) - this document uses the English names. The panel starts the whiteboard service when a whiteboard is
installed (otherwise it says «The whiteboard is not installed»), and starts the gateway when
you switch **Remote access** on; the `computer_permissions` tool says the same to ChatGPT.

On macOS 27.3 or later the list has a new name. See [the steps for macOS 27.3](https://computermcp.dev/troubleshooting.html#macos-27-3).

**Tunnel.** Out of the box a *quick* tunnel is used: no account, but a new `*.trycloudflare.com`
address at every start, so ChatGPT has to be re-pointed each time. For daily use, make a named tunnel
on a domain you have in Cloudflare (in the Cloudflare dashboard: create a tunnel, give it a public hostname such as
`remote.example.com` pointing to `http://localhost:47321`, and copy its token), then:

```bash
pbpaste | node <repo>/mcp-server/remote/cli.js set-tunnel-token     # stored in the Keychain
```

and write this in `~/.local/state/computer-mcp/remote/config.json`:

```json
{ "tunnel": { "mode": "named", "publicUrl": "https://remote.example.com" },
  "projectRoots": ["~"] }
```

Projects = git repositories that are a configured root or directly inside one (default: your home folder).
Without a `config.json` the defaults apply. One that is there and cannot be read (a typo, for example) stops the start: the panel
names the file, and Remote stays off until it is corrected.

## Connect from ChatGPT, Claude and Claude Code

The panel's page **Connections** has the same guide as cards, «Connect a new AI», each with a copy button for the
address, the commands and a prompt for an AI (`remote-panel/Sources/ConnectGuideLogic.swift`, `ConnectGuide.swift`).

**V** = measured here · **S** = measured against a sandbox gateway, not this Mac · **U** = not tried live yet.

| Client | Status | What it was |
|---|---|---|
| ChatGPT on chatgpt.com (web) | **V** | connected live on 19 November 2026, approved read only, on one Mac |
| ChatGPT iPhone app · ChatGPT Voice | **U** | adding is web only; whether the tools run in the app or in Voice is not measured |
| Claude: claude.ai, Desktop, mobile app | **U** | its callback is allowed since 20/11; registration + approval + token measured in `test/remote-oauth-redirect.mjs` |
| Claude Code | **S** | the real Claude Code 2.1.263 logged in to a sandbox gateway 20/11 (`test/remote-claude-code-login-live.mjs`) |
| Cursor's agents (cursor.com/agents) | **V** | one Cursor agent app was connected live, once, on 26 November 2026, on one Mac: it registered with `https://www.cursor.com/agents/mcp/oauth/callback` and `http://localhost:8787/callback`, was approved on the Mac and used the tools (on the gateway before 0.5.0, with both addresses added in `config.json`). With both addresses the panel gives it a label of its own (`oauth.js` `CLIENT_KINDS`, `cursor-local`) and it gets a project chat's rules, as a loopback callback gives |
| Other MCP clients | **U** | none measured |

**Your address.** Switch **Remote access** on and copy the address. It is what the gateway publishes: the tunnel's
public URL without trailing slashes + `/mcp` (`gateway.js:248-249`, `:99`), never with a trailing slash - the
protected-resource metadata names exactly this URL (`gateway.js:194`), and Claude requires the URL you enter to equal it.
A named tunnel's address is fixed (`config.json` `tunnel.publicUrl`); a quick tunnel's is a new `*.trycloudflare.com`
address at every start (`tunnel.js:7`, `:89`).

**Who may log in.** A client may register only if it sends the browser back to one of these exact URLs (`oauth.js`
`redirectAllowed` and `EXACT_CALLBACKS`): ChatGPT's `https://chatgpt.com/connector_platform_oauth_redirect`,
Claude's `https://claude.ai/api/mcp/auth_callback` or `https://claude.com/api/mcp/auth_callback`, Cursor's
`https://www.cursor.com/agents/mcp/oauth/callback` - no other path, no query, scheme exactly https - or `http://localhost` / `http://127.0.0.1` on any port (Claude Code, RFC 8252 §7.3). No user
info, no fragment, no `blob:`/`data:`. ChatGPT's connection of 19/11 (table above) was made before this rule (21/11: ChatGPT only on its exact path), so its path is OpenAI's documentation and has not been read from a registration under this rule; every
registration logs the callback's full path, query values left out: an accepted one in the panel's Latest calls
(`registered with callback …`, `oauth.js registerClient`), a refused one in Errors (`client registration refused: redirect … is not an
allowed callback …`, `oauth.js registerClient`) - a different real path shows there and is one line to correct. The same rule is
checked again at every login (`oauth.js authorize`): a registration stored under an older rule (any chatgpt.com or
chat.openai.com path, as the previous version allowed) gets a 400 instead of the approval page, so no code can go to its
address (`authorization refused: redirect … is not an allowed callback …` in Errors; the client must register again), and an
accepted login logs its full callback path (`code … from …`, `oauth.js:248`). Renewing a token does not go through this
step, so a connected client keeps its access. A registration grants
nothing: no code until the approval on the Mac (`oauth.js:209-253`, `:265`), and an approval counts only when the panel signed
it (`state.js:180`) - which it does only after Touch ID or the Mac's password (`Panel.swift:209-211`, `.deviceOwnerAuthentication`).
If the client names a redirect_uri at the token step, it must be the one the request used (`oauth.js:313`); one left out is
accepted, with PKCE binding the code to the client that asked (OAuth 2.1 removed the parameter there; PKCE S256 is required
for every client). Each exchange logs whether it was sent (`code exchanged · redirect_uri sent / NOT sent`, `oauth.js:316`):
Claude Code sends it (measured), ChatGPT and claude.ai are not measured yet.

**On the Mac, for every client.** The request appears on **Connections** under *Connection requests*, with
«Redirects to chatgpt.com / claude.ai / localhost:‹port›» (`App.swift:290`) and the 6-digit code the browser shows.
The name above it is the client's own and proves nothing - only that address says where the code goes; the line under it
says so, and for localhost it warns: a program on a computer (for example Claude Code), approve only a login you started
yourself (`App.swift:294`, `ConnectGuideLogic.swift requestHint`). Names are shown cleaned: no line breaks, bidi or
zero-width characters, at most 40 whole characters (`oauth.js cleanName`). Check the code, then press **Approve - read only**
or **Approve with execution** (`ApprovalLogic.swift:10-14`); both ask for Touch ID or the Mac's password. For the terminal,
Claude Code and Codex, also switch **Terminal access** on for that client, in its row under Connected clients (Touch ID, naming
the client): 1, 2, 4, 8 or 24 hours, 7 or 30 days, or until you switch it off (`TerminalLogic.swift terminalChoices`). Each client
has its own: one client's Terminal access gives no other client anything (`state.js Control.terminalOnFor`). STOP, Remote access
off and quitting the panel end it at once for every client; Revoke ends it for that client.

**ChatGPT** (developers.openai.com/plugins/deploy/connect-chatgpt, read 20/11): on the web, chatgpt.com/plugins → **+** →
*Add custom MCP server* → a name → under *Connection* the address → OAuth → *I understand and want to continue* →
*Create as a plugin*. ChatGPT opens a page with the code.

**Claude** (support.claude.com/en/articles/11175166, read 20/11): on claude.ai or in Claude Desktop, *Customize* →
*Connectors* → *+ Add* → *Add custom connector* → name and URL → *Continue* → *Continue* → *Add*, then *Connect*. On
Team and Enterprise an Owner adds it under *Organization settings* → *Connectors*. Claude's callback is
`https://claude.ai/api/mcp/auth_callback`; it may move to claude.com, so both are allowed - exactly that URL on either,
nothing else on those sites (`oauth.js:28-40`).

**Claude Code** (code.claude.com/docs/en/mcp):

```bash
claude mcp add --transport http computer-mcp 'https://<your host>/mcp'   # in the project's folder: that project only
claude mcp login computer-mcp        # or /mcp inside a session
```

The default scope keeps the connection to the one project it is added in - never `--scope user`. Through the gateway a
Claude Code connection is a project chat (its callback is loopback, `oauth.js clientKind`): B8's rules apply, with B8's own
code (`tools.js projectWhiteboard`). It writes on the board as «Claude Code (…)», always tainted (an artifact is Mac-only),
never on the board the owner's screen and the TV show, and gets no `display_*`. ChatGPT and Claude keep their rules.

The browser shows the code; approve on the Mac. The browser must run on the same computer as Claude Code: the login
returns to `http://localhost:<port>/callback`. Measured 20/11 against a sandbox gateway: Claude Code registers by
Dynamic Client Registration (POST /register; this server does not advertise Client ID Metadata Documents, so it does not
try one), with `http://localhost:<port>/callback`, `token_endpoint_auth_method: none`; it waits until the approval, then
exchanges the code and says «Authenticated» (`test/remote-claude-code-login-live.mjs` L1-L5). Before 20/11 the same run
was refused at registration (`redirect_uris must be on https://chatgpt.com or https://chat.openai.com`).
**Not measured yet:** that Claude Code then uses the tools. In the sandbox (an empty `CLAUDE_CONFIG_DIR`, no Anthropic
login) `claude mcp get` opened no connection to the gateway at all, within 30 s or 150 s, so it proves nothing either way.

**Other clients:** not measured. They need MCP over Streamable HTTP at the address (`gateway.js:205`), OAuth with PKCE
S256 and dynamic registration, and a callback from the list above.

Try: *"Use Computer MCP: check the status."* → it should say **Computer MCP online**.

## The TV

This needs the whiteboard, which is not included in this version (see the top).

Recommended: the whiteboard's own **Cast receiver** on the Chromecast with Google TV (a dedicated, persistent
screen; no developer mode on the TV):

1. Register at the Google Cast SDK Developer Console ($5 once).
2. Add a *Custom Receiver*, URL `http://<the Mac's LAN IP>:47323/receiver` (give the Mac a fixed IP in
   the router). Register the Chromecast as a test device by its Cast serial number (Google's docs: for Android TV
   devices use the software/Cast serial, not the one on the box), wait ~15 min, restart the Chromecast.
3. Put the app id in `~/.local/state/computer-mcp/whiteboard/config.json`: `{ "castAppId": "XXXXXXXX" }`
   (and the websites you want previews of - none by default: `"previewHosts": ["example.com", "*.example.com"]`).

Then: *"Open the Agent360 whiteboard on the TV."*

Until that is done, `display_connect` with `browser` returns a link for any screen on the home network;
open it in Chrome on the Mac and use Chrome's **Cast…**, picking the TV, to put it on the TV.

## The bridge: ChatGPT ↔ your Claude Code and Codex chats

One local queue (`~/.local/state/computer-mcp/remote/bridge.sqlite`, private, nothing ever deleted) between
ChatGPT and the chats you register. By default nothing wakes ChatGPT: you ask it to look in the queue. With `events.enabled` set to `true` in `config.json` (off unless
you turn it on) ChatGPT may subscribe to events for new queue items; that they reach a ChatGPT chat is not measured live.

1. A registered chat finishes or asks → its hook puts **one** item in the queue (the same turn never twice). The chat's own
   report always goes in first, also when an instruction is waiting for it: an instruction never displaces a report.
2. In ChatGPT: *"take the next one in the queue"* → `bridge_take` shows what the chat said and the end of its conversation.
   `bridge_read` reads the whole conversation, one numbered page at a time (newest first; `before`/`after` to page,
   about 60,000 characters per page, a very long message is cut and says how much is missing).
3. You and ChatGPT agree on the next step. ChatGPT asks your permission before `bridge_send` and shows the exact text.
4. The instruction goes into **the same chat**:
   - **Claude Code:** the chat's own Stop hook hands it over while the chat waits (only a chat registered with a wait time
     waits; the default is 0, because a waiting chat is blocked meanwhile, and you see "running stop hook" in it; with the
     panel closed nobody can answer, so no chat waits then). If it
     isn't waiting, the instruction arrives with its next turn (UserPromptSubmit).
   - **Codex:** the same session continues with `codex exec resume <id>`. An open Codex window shows it only when reopened.
5. Each delivery has a state: `pending` (queued) → `handed_over` (the hook gave it to the chat) → `confirmed` (that chat's
   next hook event proved it received it and went on; Codex: the `resume` run started). Only `confirmed` closes the item.
   `bridge_queue` shows the last deliveries and their state. When the chat finishes again, a new item appears.

The queue, its history and the delivery states live in that file (SQLite, WAL, `synchronous=FULL`: a delivery is on disk
before `bridge_send` answers). They survive a restart of the panel, gateway and tunnel; the hooks write to the file
themselves, so a chat that finishes while the gateway is down still gets its report in. `test/remote-bridge.mjs` restarts
the gateway with open items and a waiting instruction and checks before, during and after: nothing lost, the waiting
instruction arrives exactly once. A retried `bridge_send` (same text, same chat, within 30 minutes) returns the existing
delivery instead of sending it twice; only `repeat: true` sends it again. Not kept across a restart: a ChatGPT login that
is half-way through (the Connect page) - start it again.

### Delivery into the visible chat (8 Nov): the Computer MCP mod

A hidden `claude -p --resume <id>` beside an open chat is never a delivery: measured 8 Nov, it wrote into that chat's
history and its hooks took an instruction meant for the window. Now:

- `mcp-server/remote/bridge-mod/` is a Claude Code mod (first-party mods API, **early access**). It runs inside each
  chat and submits the approved instruction there with `$.prompt.submit({ text, asUser: true })`: the same window,
  the same session id, as if the owner had typed it. An idle chat starts at once; a working chat gets it when its
  current turn ends. It checks one small file every 2 s and beats to the bridge every 30 s (5 min when the chat is
  not registered). The bridge claims atomically; a chat process that ended with an instruction in hand is settled
  by its transcript (there = confirmed, not there = back to pending).
- Nothing enters any chat while Computer MCP Remote is closed. `cli.js bridge mod off` stops every mod from taking
  deliveries (they wait in the queue) without touching a chat; `on` resumes.
- Hidden runs never take a delivery: Computer MCP's own runs carry `CMCP_HIDDEN_RUN=1`, `claude -p` says
  `CLAUDE_CODE_ENTRYPOINT=sdk-cli`. `claude_code_run` refuses `resume_session_id` for a chat that is open
  (`claude agents --json`) and otherwise always resumes as a copy (`--fork-session`).
- Codex has no documented way into an open chat: `bridge_send` to a Codex chat that is open (its rollout file held
  open) is refused instead of running `codex exec resume` beside it.
- The monitor raises HIGH when two processes share one session id.
- Without the mod a chat still gets instructions through its hooks (end of the current turn, or the owner's next prompt).
- Install: `CLAUDE_CODE_PLUGIN_DIRS` in `~/.claude/settings.json` → `~/computer-mcp-remote/mcp-server/remote/bridge-mod`;
  new chats load it, running chats when reopened. Tests: `claude plugin test mcp-server/remote/bridge-mod` (6),
  `test/remote-mod-live.mjs` (isolated background session, 19 checks; needs a trusted folder: `CMCP_LIVE_CHAT_PARENT`).

### Creating a new visible chat (8 Nov): `bridge_start`

ChatGPT can create a new Claude Code or Codex chat - with the owner's approval of the exact first prompt. It opens in
its own Terminal window in the project (`open -g`, behind what the owner is doing). Claude Code gets its session id
chosen beforehand (`--session-id`) and the mod for that chat only (`--plugin-dir`); Codex's id is read from its own
rollout file. The answer is measured, point by point: window opened, session id verified live, prompt received,
agent working, bridge registered, one process - or a concrete FAILED. It never opens a second chat: the same
`request_id` (or the same task to the same project within 30 min) re-checks that chat, also after a restart; a task
already given to any chat in the last 6 hours (also one the owner started by hand) is refused with that chat named,
unless `force_new`. Still to be measured live: a real Terminal window, the IDE route
(`<ide scheme>://anthropic.claude-code/open?prompt=…`), Codex (`codex queue` for instructions into an open chat).

### Working through the queue with ChatGPT (8 Nov): present, decide, next - pause and resume

`bridge_status`, `bridge_next`, `bridge_decide` (approve with the exact text / later / close), `bridge_pause`, `bridge_resume`; on the
Mac `cli.js bridge pause|resume|status`. ChatGPT offers one item at a time when the owner talks (it cannot speak or start by itself),
questions before reports, oldest first, never the same chat twice in a row while another waits; a report older than an hour counts
as a question. One decision per presentation; an undecided presentation goes back in line after 30 minutes under a new id.
Approve sends through the same path as `bridge_send` and needs Terminal access. Every decision is kept in `bridge.sqlite`
(`decisions`: instruction + sha256 + delivery) and in the activity log. While PAUSED nothing is presented and nothing is lost.

`bridge_questions` (read only) lists every open question the chats put to the owner, oldest first: the chat's own recommendation
and answer word, `flags`, its chat's `session_id`, `registered` and `successor_session_id`, and `approval` (the newest approval
request's state). It shows how things stand and never says how or whether to answer. Flags are hints, never permission: an entry
without one is not a question a helper may answer by that fact. An instruction to a chat closes every row of its item and every
question it carries; if any of them is not yours to answer, leave the whole chat to the owner. `cli.js bridge tidy --dry-run`
shows how many old items a one-off tidy would close onto each chat's newest, and changes nothing; the real run, `cli.js bridge
tidy`, is the owner's.

### Limits and diagnosis (8 Nov)

- At most `agents.max` (config, default 2) agent runs from ChatGPT at once, and none started under critical memory
  pressure; when a shared gate named `tungt` is on the PATH, runs go through it (`tools.js` `agentGate`).
- The diagnosis names it when macOS gave Accessibility / Screen Recording to an older build of the panel (tccd's "Failed to match
  existing code requirement"); fix: remove and add the app again in System Settings. `cli.js diagnose --permissions` asks macOS now.

Setup, once (it changes your own Claude Code settings, so you run it):

```bash
node ~/computer-mcp-remote/mcp-server/remote/cli.js bridge install-hooks      # backup first; remove-hooks undoes it
node ~/computer-mcp-remote/mcp-server/remote/cli.js bridge hook-config        # shows the Codex notify line for ~/.codex/config.toml
```

Then register chats from ChatGPT (`bridge_sessions`, `bridge_register`) or here
(`cli.js bridge list`, `cli.js bridge register claude <id> "name" [--wait 0-55]`; without `--wait` a new chat waits 0 minutes and a registered one keeps its wait). An instruction that was never handed over and landed another way is withdrawn with
`cli.js bridge withdraw <id> [<id> ...] --why "<reason>"`; one that went in, or came back to the queue after an API error or a
limit, is not, and one another waiting instruction depends on goes only together with it. `bridge_start` opens a new visible Claude Code chat in
Terminal that registers itself. Unregistered chats are untouched: the hook exits in ~60 ms without output.
Sending and starting need execute permission **and** Terminal access, because an instruction to an agent is running code.
Only ChatGPT and Claude get the tools that speak to the chats in the owner's name (send, decide, task, start, open, close,
pause, resume, register), and only a client whose every registered address is that vendor's exact one counts as one.
Cursor's agents may send answers - `bridge_send`, and `bridge_decide` on an ordinary item, marked in the chat as coming
from that platform - but not decide an approval request or use the other seven. Claude Code and other
clients get none of them. It is a default, not proof: a client that sets out to pose as
ChatGPT can register ChatGPT's address, so approve a new ChatGPT or Claude connection only when you just added it there yourself.
Terminal access and the tools that click and type can still reach a chat as a program on this Mac, so give them only to a
platform you trust.

Not possible with documented interfaces (yet): writing into a chat that is idle and not waiting, without a new turn there;
showing a Codex instruction live in an open Codex window.

## Security tests (8 Nov, `test/remote-security.mjs`, run against the real gateway process)

| Test | Required | Result |
|---|---|---|
| Connection without a credential | refused | ✅ 401, three variants (none, Basic auth, GET) |
| Wrong credential | refused | ✅ 401 for a random token, one character off, a refresh token, empty, the client secret; a used authorization code is refused; the approval poll needs its page key |
| Revoked credential | refused | ✅ OAuth revoke → 401; revoked in the panel → 401 and its refresh token cannot bring it back |
| Fetch a credential via API or logs | nothing exposed | ✅ none in 6 state/log files, 23 non-issuing HTTP answers or the process output (calibrated: a planted token turns it red); a token pasted into a command is redacted in the log |
| Approved connection | visible in the panel | ✅ name, permissions and active sessions in the panel's status |
| Revoke an active connection | cut off | ✅ at once; gone from the panel |
| Close the Remote window | all remote access stops | ✅ the panel's pipe ends → gateway AND tunnel stop (the window → quit link itself: checked in code, seen live at deploy) |
| Restart with the fixed address | same plugin keeps working | ✅ identical issuer + resource after restart; the existing login works and renews (real Keychain store) |

**Why a known address is not enough:** knowing the address gives nothing. Every MCP call needs a token that is only ever
issued after you approve on the Mac (code + Touch ID); tokens are stored only as hashes, live one hour and rotate;
the domain only reaches the Mac while the panel is open. Cloudflare Tunnel is transport, not authentication.
**Cloudflare Access** was evaluated: ChatGPT cannot send Access's headers, so Access would need an IP bypass for
OpenAI's ranges (a list that changes) - more fragile than useful on top of the approval gate. Not used.

## Deploy and reconnect (the procedure)

`mcp-server/remote/deploy-local.sh <commit> [--dry-run]` backs up the state, records the way back, switches the
live folder only if it has no uncommitted work, builds, and checks. `--rollback` returns to the previous commit and
panel. Rehearsed both ways on a copy. It never restarts anything: you do, by closing and reopening the panel.
Once the live folder is on the new commit, the rest (dependencies, build, the copy in Applications, the check) runs with
**that commit's own** `deploy-local.sh`, so a new install step is used the first time it ships - whichever copy of the
script you started. The way back is always the live folder's own script (`... --rollback`, below). One exception: when the
commit you go back to has an older script without `same_deps` (it reinstalls whenever the lock file differs, even when only the
package's own version changed), the script you started runs steps 4-7 itself, and a whiteboard that runs from a valid release in
`~/.local/share/warroom/current` is not reinstalled or rebuilt.

1. Log in to Cloudflare in a browser (dash.cloudflare.com).
2. Create the named tunnel for your own hostname (here `remote.example.com`), keep its token in the Keychain and set the fixed address. An open panel
   is not touched.
3. Run `deploy-local.sh`. Still nothing interrupted.
4. Close Computer MCP Remote (everything stops), open it again, switch Remote access on.
5. **Once only:** ChatGPT cannot change a plugin's address, so the old plugin (temporary address) is deleted and a new
   one is added at `https://remote.example.com/mcp`, then Connect + «Approve with execution» (Touch ID), Terminal on.
6. From then on: open the panel, switch Remote access on, and ChatGPT carries on with its login - no new plugin, no
   Connect. Connect + Touch ID again only after an Emergency STOP or after 30 days - or, with **Keep connected until I remove
   it** switched on for that client (Touch ID), after 30 days without use (`oauth.js grantEnd`).
7. Hooks (your settings, your approval): `node ~/computer-mcp-remote/mcp-server/remote/cli.js bridge install-hooks`.
8. Register a chat and test the bridge end to end.

Way back at any point: `~/computer-mcp-remote/mcp-server/remote/deploy-local.sh --rollback`, then reopen the panel.

**One step instead of 3-4:** `mcp-server/remote/update.sh <commit>` runs `deploy-local.sh <commit>`, then restarts the
gateway (its own shutdown, which keeps the approved connections) and the panel, opens the panel again - with Remote
access on only if it was on before - and waits for `/healthz` to say the commit. If it does not, it runs
`deploy-local.sh --rollback`, restarts again and checks that the commit before answers. One line says what happened.
Before it stops the gateway it copies the login store (clients.json, tokens.json, events.json) to a private temp
folder. If the new gateway then lists fewer approved connections and nobody pressed Emergency STOP meanwhile (the
STOP counter in control.json moved only by the one step each gateway close adds itself, and the store that was there
when the update began was still there when the old gateway had closed - its own close never deletes it, a STOP does),
it stops the new gateway, puts the copy back, restarts once more and counts again. The copy is deleted at the end; no
token is printed.
**A STOP during the update never ends with Remote access on.** The same check runs before every restart that would
switch Remote access on - the first one, the one that puts the store back, and the one after a rollback - and each time a
gateway has answered. After a STOP the panel is opened without Remote access (a gateway that already answered is stopped),
nothing is put back, and the line says «STOP trykket under opdateringen: Remote forbliver slukket, godkend
forbindelserne igen», with the commit a gateway answered before the STOP, or «ikke målt (Remote slukket efter STOP)».
It does not restart the whiteboard; it reads its `/healthz` and says it (or «not installed» when the whiteboard's
starter found none). Terminal access is off after any restart and
needs Touch ID again. Exit 0 updated · 1 rolled back · 2 stopped (also after a STOP) · 3 deployed but not measured
(Remote was off).

## Security model

- **Nothing without the person at the Mac.** A connection is approved in the panel (code match + Touch ID).
  Tokens: 1 hour; refresh tokens rotate. The same client sending a refresh token again within 60 seconds of its use (an
  answer lost on the way, two requests at once) gets the same answer, with nothing new issued, unless the gateway restarted in
  between or the new refresh token has already been used; any other reuse ends the connection. Every refresh is a line in the activity log, never the token. Every connection ends after
  30 days, or - kept «until I remove it» for that client with Touch ID - after 30 days without use. Stored only as hashes;
  the client file is encrypted with a key in the Keychain; the answer kept for a repeat lives only in the gateway's memory.
- **Two permissions per connection:** *read* (status, project files, the text of your
  Claude Code and Codex chats, screenshots) and *execute*.
  Terminal, Claude Code and Codex also need **Terminal access** on for that client — off by default, on only with Touch ID,
  one client at a time, switching itself off after the chosen time, or on until you switch it off.
- **Only the panel can loosen.** Switches live in a file the panel signs with a key that exists only in the
  panel and the gateway's memory. Anything else (a command run through the remote terminal included) can only
  make things stricter.
- **Emergency STOP** (panel button, or `node mcp-server/remote/cli.js stop` from any shell): deletes every
  client's login, kills running jobs, the tunnel and the gateway — without asking the gateway. A client must be approved
  again. The Mac's own keys stay in the Keychain. Whiteboards stay saved.
  What a client you approved said about itself when it registered (its name, its callback address and the id it was
  given - no secret, no contact address, no token, no permission) is kept for 90 days from your last approval, so the
  same plugin can ask again after a STOP. It gets nothing until you approve it on the Mac again. A client you revoke
  is forgotten: to connect it again it must register as a new client (in ChatGPT: a new plugin).
- **Nothing runs hidden:** closing the panel window stops the app, the tunnel, remote access, the
  whiteboard service and the log monitor. No login item, no menu bar app, no automatic restart.
- **Prompt injection:** everything read from the Mac (files, command output, screen text, whiteboards) is
  returned fenced as data with known secret formats redacted; files that hold credentials are refused; no
  tool can change a security setting. Computer MCP's own consent prompts, refusals and audit log still apply.
- **Honest limit:** with Terminal access on, ChatGPT runs commands as you. Nothing on the same user account can
  be made tamper-proof against that; the protection is that it is off unless you switch it on, for the
  time you choose or until you switch it off.
- **Whiteboard:** local only (SQLite, 0600); the editor and API answer on 127.0.0.1; the TV gets a read-only,
  per-display token that can read only the board on screen; WebSockets check `Origin`.

## Tests

```bash
node test/remote-gateway.mjs      # 51 checks: OAuth, scopes, terminal gate, refusals, refresh, revoke, STOP
node --no-warnings test/remote-whiteboard-not-installed.mjs   # no whiteboard installed: the tools, the adapter and the diagnosis say so
node --no-warnings test/whiteboard-starter.mjs   # the starter: which whiteboard release runs, nothing without one, crashes
TAVLE_RELEASE=<a whiteboard release folder> node --no-warnings test/chatgpt-workflow.mjs # 16: the spoken workflow end to end, STOP leaves boards alone (needs an installed whiteboard; without one it says SPRUNGET OVER)
node --no-warnings test/remote-agents-live.mjs   # opt-in: real Claude Code + Codex
```

## The live tests only a person can do

1. **ChatGPT (web):** connect as above, ask for the status → "Computer MCP online"; *"list my projects"*;
   *"what is the git status of <project>"*; switch Terminal on and ask *"run `git log -1` in computer-mcp"*.
2. **Emergency STOP:** press it while a command runs → ChatGPT's next call fails; the panel shows OFFLINE.
3. **iPhone, typing:** the same status question in the ChatGPT app.
4. **iPhone, Voice:** start a voice conversation and ask *"use Computer MCP and check the status"*. Note whether
   the tool runs, and whether a confirmation appears on screen. **Only this proves Voice.**
5. **TV:** after the Cast registration, *"open the Agent360 whiteboard on the TV"*, then *"move Computer MCP to
   the left"* and watch it move.
