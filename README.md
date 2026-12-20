# dsh-tui

A terminal client for the DeepSeek Harness Desktop app. It attaches to your live session by talking to the app directly and renders the same transcript the desktop app has: history, assistant output, tool calls and results. Both views stay in sync.

This is merely a client, not a second agent. It doesn't create sessions (for now!) or write the transcript on its own.

## Requirements

- DeepSeek Harness installed and running on the same machine
- Windows x64 for the single-file binary (Node is embedded, nothing else to install)
- Node 22 or newer when running from source

## Download

Grab `dsh-tui.exe` from [Releases](https://github.com/YakshithK/dsh-tui/releases/latest), put it anywhere on your `PATH` and run it from a terminal while DeepSeek Harness is open. It is self-contained, so it needs no Node install.

## Run

    .\dsh-tui.exe # Newest running session
    .\dsh-tui.exe <sessionId> # A specific session

From a checkout:

    node main.mjs # Newest running session
    node main.mjs <sessionId> # A specific session
    node main.mjs --version

The client finds the app's local host process and authenticates with the session secret the app already stores, so there is no extra process, port or key to manage. It also starts in a couple of seconds, once.

Needs a real TTY. It will not run in a pipe.

## Keys

| Key | Action |
| --- | --- |
| Enter | send |
| `!text` + Enter | steer the running turn |
| `/stop` + Enter | cancel the running turn |
| Esc Esc | cancel the running turn |
| PgUp / PgDn | page the transcript |
| Up / Down | scroll one line |
| Ctrl+Home / Ctrl+End | jump to top / bottom |
| Ctrl+U | clear the composer |
| Ctrl+C | clear the composer, quit when empty |

## Known limits

- No chat picker yet: `node main.mjs` takes the newest running top-level session
  across all workspaces. Pass a session id when that is ambiguous.
- Messages typed in the desktop window appear on the next replay, not live.
- A scrolled view shifts when new blocks arrive, because scroll is measured from
  the bottom.
- Markdown covers headings, bullets, numbered lists, quotes, rules, fenced code,
  tables and inline bold/italic/code/links. Nested lists and indented code fall
  back to plain paragraphs.

## Build the binary

    pwsh scripts/build-sea.ps1

Needs Node 22, plus network access for `esbuild` and `postject` fetched through `npx`. Writes `dist\dsh-tui.exe`, checks `--version`, and prints its SHA256. The build is Windows x64 because port discovery uses PowerShell and WMI.

## License

MIT. See [LICENSE](LICENSE).

![alt text](screenshot.png)