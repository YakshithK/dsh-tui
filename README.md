# dsh-tui

A terminal client for the DeepSeek Harness Desktop app. It attaches to your live session by talking to the app directly and renders the same transcript the desktop app has: history, assistant output, tool calls and results. Both views stay in sync.

This is merely a client, not a second agent. It doesn't create sessions (for now!) or write the transcript on its own.

## Requirements

- Node 22 or newer (built-in `fetch` and `WebSocket`)
- DeepSeek Harness installed and running

## Run

    node main.mjs # Newest running session
    node main.mjs <sessionId> # A specific session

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

## License

MIT. See [LICENSE](LICENSE).

![alt text](screenshot.png)