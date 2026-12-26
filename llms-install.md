# Computer MCP - AI-assisted install guide

This file is written for an AI assistant setting up **Computer MCP by Agent360**.
Follow it top to bottom. There is **one step only a human can do** - granting two
macOS permissions - and it is called out clearly. Do not claim the setup is
finished until `computer_permissions` confirms it.

## What this server is, in one paragraph

Computer MCP drives macOS itself: it reads the accessibility tree, takes
screenshots, clicks, types, presses buttons, chooses menu items and moves
windows. The source has **32 tools, 14 of them read-only**, no API key, and
no network calls of its own.

<!-- FORBEHOLD -->
<!-- /FORBEHOLD -->

The design premise is that it is safe to leave running: native and Chrome password fields are blacked out in memory
before a screenshot is written to disk, writes go through a consent gate, and
every action lands in a log the server only appends to - every line carries a fingerprint of itself and the one before it, so a removed or edited line breaks the chain and says where. It never stores typed text in clear.

## Step 1 - register the server with the client

The user needs macOS 14 or later and Node.js 18 or later.

Claude Code:

```bash
claude mcp add --scope user computer -- npx -y @agent360/computer-mcp@latest
```

Or, inside Claude Code, as a plugin pinned to the version npm serves:

```text
/plugin marketplace add agent360dev/computerMCP
/plugin install computer-mcp@agent360
```

OpenAI Codex:

```bash
codex mcp add computer -- npx -y @agent360/computer-mcp@latest
```

Any other client (Cursor, VS Code, Cline) - write this into that
client's MCP config:

```json
{
  "mcpServers": {
    "computer": {
      "command": "npx",
      "args": ["-y", "@agent360/computer-mcp@latest"]
    }
  }
}
```

## Step 2 - pick the mode BEFORE the first run

This is the decision that matters. The default is `allow`, so an agent can be left
running; terminals and editors (once per session), quitting and closing still ask, and
password managers are refused in background mode. Set
`CMCP_MODE` in the server's `env` block:

| `CMCP_MODE` | What the agent can do | Use it when |
|---|---|---|
| `readonly` | Only the 14 read tools are listed. The write tools do not exist as far as the model is concerned. | You are evaluating, or the agent only needs to look. **Start here.** |
| `ask` | The first write asks in the menu bar icon; if the icon is not running, it is refused in background mode and opens a dialog in the foreground. One yes grants the session. Password managers are refused in background mode (the default) and ask every single time in the foreground (while an agent has the screen, or with `CMCP_BACKGROUND=0`); terminals and editors once per session. | You want to approve before anything is touched. |
| `allow` | **Default.** Writes proceed without asking. Still logged. Password managers are refused in background mode (the default) and ask every single time in the foreground (while an agent has the screen, or with `CMCP_BACKGROUND=0`); terminals and editors once per session. | Normal use: an agent you can leave running. |

Any other value - a typo such as `read-only` - runs `readonly`, and `computer_permissions` shows it
as `modeWarning`. Case and surrounding spaces do not matter.

Recommend `readonly` for a first install and say why: nothing on the Mac can be changed, and
the user can see the tool list before granting anything.

## Step 3 - THE HUMAN STEP: two macOS permissions

**You cannot do this. A person has to click it.** Ask them, then wait.

1. **System Settings -> Privacy & Security -> Accessibility**
2. **System Settings -> Privacy & Security -> Screen Recording**

**Which app do they grant them to?** macOS attributes these to the *responsible
process*, which depends on how the server was launched. Run from a terminal it is
usually the terminal; launched by an MCP client over `npx` it may be the client.
Tell them: it is the app that starts the server (their terminal, Claude Desktop,
Cursor and so on). Under Accessibility they switch that app on, and add it with `+`
if it is not on the list. They should not wait for a dialog: the server checks
Accessibility without asking macOS to show one. Then the same app under Screen
Recording (newer macOS calls it Screen & System Audio Recording), and a restart of
that app.

**macOS 27.3 or later:** the list is called **System & App Protection Override**. Open System Settings > Privacy & Security > System & App Protection Override, click +, choose the app, then choose **Override System Protections** (Apple's guide says **Bypass System Protections**) and confirm the warnings with your password. Do not pick **Choose Apps**: Computer MCP would then only reach the apps you picked. On macOS 27.0 to 27.2 the list is called **Device Control and Data Access**. A permission you gave before the update stays in place. These steps follow Anthropic's and Apple's guides; we have not run them on macOS 27.3 yet, so tell the person if the screens look different.

## Step 4 - verify, do not assume

Call `computer_permissions`. It reports each permission separately. Only when
both read as granted is the install finished. If one is missing, say which one
and send the user back to Step 3 - do not retry the tool in a loop.

Then call `computer_screenshot` once. A returned image with both permissions
granted is the real end-to-end proof.

## What this server deliberately does not have

No shell execution, no arbitrary file access, no URL fetching. Each would be a
few lines of code. Do not suggest working around this by pairing it with a shell
server without saying plainly what that combination gives up.

## Reporting back

If macOS behaves differently from the above - for instance if upgrading the
package re-prompts for permissions (measured not to happen for Accessibility, issue #4;
Screen Recording after an upgrade is unmeasured) - the maintainers want to hear it: https://github.com/agent360dev/computerMCP/issues

Homepage: https://computermcp.dev - MIT licence - macOS only.
