# Whiteboard service — protocol (v1)

> This is Computer MCP Remote's copy of the whiteboard's HTTP contract, taken from `whiteboard/PROTOCOL.md` when the whiteboard
> became a component that is installed separately (#1200). Remote talks to the whiteboard only over HTTP on 127.0.0.1, with the
> port and the secret from `service.json` in the whiteboard's data folder (`mcp-server/remote/whiteboard.js`,
> `mcp-server/remote/tavle-mcp.js`, `remote-panel/Sources/Whiteboard.swift`). Paths that start with `whiteboard/` are paths inside
> that component, not in this repository. This v1 text does not describe every route Remote calls: `/api/display/task`,
> `/api/display/agents`, `/api/tasks/…` and `/api/purge/…` are read from the code that calls them. Three edits were made to the
> copy: the working name is left out of the title and of the idle-screen text, and the remark about plain http keeps only its
> technical reason.

One process: `whiteboard/server/main.js`. Boards are tldraw documents, one SQLite file each
(`SQLiteSyncStorage` + `NodeSqliteWrapper` on `node:sqlite`, every change committed), plus
`meta.sqlite` (boards, history, snapshots, displays). Folder: `$CMCP_WHITEBOARD_DIR`, default
`~/.local/state/computer-mcp/whiteboard/` (0700, files 0600).

## Listeners

| Listener | Address | Serves |
|---|---|---|
| Mac | `http://127.0.0.1:47322` | editor, display, API, sync (read-write for the editor token) |
| TV / LAN | `http://<lan-ip>:47323`, only while a LAN display is connected | display page, static files, read-only sync, display channel — nothing else |

Plain http on purpose: a TV browser on the LAN can reach it without certificates.
Every WebSocket upgrade checks `Origin` (own origins or none) and a token.

## Pages (built by Vite into `whiteboard/dist`, served under `/static/`)

- `GET /` → `editor.html`. The server replaces `<!--WB_CONFIG-->` with
  `<script>window.__WB__={"mode":"editor","token":"<editor token>"}</script>`.
  The editor token is random per service start and only ever handed to a page on 127.0.0.1.
- `GET /display?t=<display token>` → `display.html` with `window.__WB__={"mode":"display"}`;
  the page reads `t` from its own URL.

## Sync (tldraw)

`ws(s)://<host>/sync/<boardId>?t=<token>&sessionId=<random>` — the uri for `useSync`.
Editor token = read-write session; display token = read-only session (`isReadonly`).

## Editor API (editor token as `?t=` or `Authorization: Bearer`)

- `GET /api/boards` → `[{ id, name, createdAt, updatedAt, revision }]`
- `POST /api/boards` `{ name }` → board
- `POST /api/display/open` `{ boardId }` → shows that board on the connected display(s)

## Display channel

`ws://<host>/display-ws?t=<display token>` — server → page, a full state every time it changes:

```json
{ "type": "state", "seq": 12,
  "board": { "id": "b_…", "name": "Agent360 Architecture" },
  "view": { "mode": "fit" },
  "overlay": { "preview": null, "task": null } }
```

- `view`: `{ "mode": "fit" }` (zoom to all shapes) · `{ "mode": "element", "ids": ["shape:…"] }`
  (zoom to those shapes) · `{ "mode": "camera", "x": 0, "y": 0, "z": 1 }`. Animate ~600 ms.
- `overlay.preview`: `{ "title": "forbrugeragenten.dk", "image": "data:image/png;base64,…" }` — shown as a card
  in the right third of the screen.
- `overlay.task`: `{ "title": "Claude Code · forbrugeragent", "status": "running"|"done"|"failed",
  "lines": ["…last 12 lines…"], "startedAt": 0, "endedAt": null }` — a progress panel at the bottom.
- `board: null` → a calm idle screen ("nothing on screen").

Page → server: `{ "type": "hello", "displayId": "<from the URL ?d=>" }` once after connect.
The page reconnects both sockets with backoff (1 s … 10 s) and shows a small "reconnecting" dot meanwhile.
The display is for a TV: no UI chrome, large text, dark background, cursor hidden, readable from 3 m.

## Service API for the gateway (loopback, `Authorization: Bearer <service secret>`)

The secret and port are in `<dir>/service.json` (0600). `GET /api/tools` → MCP tool definitions;
`POST /api/tools/<name>` `{ args, actor }` → MCP tool result. The gateway proxies these to ChatGPT.
