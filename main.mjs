import { call } from "./transport.mjs";
import { Mux } from "./mux.mjs";

const wanted = process.argv[2];
const { items } = await call("session/list", { _request: {} });
const live = wanted
    ? items.find((s) => s.sessionId === wanted)
    : items.find((s) => s.running && !s.parentSessionId) ?? items.find((s) => !s.parentSessionId);
if (!live) throw new Error("no session");
if (live.parentSessionId) throw new Error(`session ${live.sessionId} is a subagent session`);

const seen = new Set();
let inline = false;
let buffer = "";
let raw = false
let sending = false;

const stdin = process.stdin;
const stdout = process.stdout;

function restore() {
    if (!raw) return;
    raw = false;
    try {
        stdin.setRawMode(false);
    } catch {
        /* already gone? */
    }
    stdin.pause();
    stdout.write("\x1b[?25h"); // show cursor
}

process.on("exit", restore);
process.on("SIGINT", () => {
    restore();
    process.exit(0);
});
process.on("uncaughtException", (err) => {
    restore()
    console.error(err);
    process.exit(1);
});

let promptVisible = false;

function prompt() {
    if (promptVisible) return;
    endInline();                    // never draw the input on top of output
    stdout.write(`> ${buffer}`);
    promptVisible = true;
}

function clearPrompt() {
    if (!promptVisible) return;
    stdout.write("\r\x1b[2K");
    promptVisible = false;
}

function redrawPrompt() {
    if (!promptVisible) return prompt();
    stdout.write(`\r\x1b[2K> ${buffer}`);
}

function endInline() {
    if (inline) {
        stdout.write("\n");
        inline = false;
    }
}

function textOf(message) {
    const parts = Array.isArray(message?.content) ? message.content : [];
    return parts.filter((p) => p.type === "text").map((p) => p.text).join(" ");
}
function oneLine(value, max = 160) {
    const flat = String(value ?? "").replace(/\s+/g, " ").trim();
    return flat.length > max ? flat.slice(0, max) + "…" : flat;
}

function onEvent(event) {
    if (seen.has(event.seq)) return;
    seen.add(event.seq);
    clearPrompt();
    if (event.type === "turn/start") {
        endInline();
        stdout.write(`\n--- turn ${event.data?.turn ?? "?"} ---\n`);
    } else if (event.type === "tool/call") {
        endInline();
        stdout.write(`   > ${event.data?.name ?? "tool"} ${oneLine(event.data?.arguments, 120)}\n`);
    } else if (event.type === "tool/result") {
        endInline();
        const failed = event.data?.message?.isError === true || event.data?.error !== undefined;
        stdout.write(`   ${failed ? "x" : "+"} ${oneLine(textOf(event.data?.message), 140)}\n`);
    } else if (event.type === "step/end") {
        endInline();
    }
}

function onStream(frame) {
    clearPrompt();
    if (frame.type === "start") {
        endInline();
        stdout.write("\n");
    } else if (frame.type === "end") {
        endInline();
    } else if (frame.type === "chunk" && frame.chunk.type === "text-delta") {
        stdout.write(frame.chunk.text);
        inline = true;
    }
}

async function send() {
    const text = buffer.trim();
    buffer = "";
    clearPrompt();
    if (text === "") {
        prompt();
        return;
    }
    if (sending) {
        stdout.write("(previous send still in flight)\n");
        return;
    }
    if (text === "/stop") {
        endInline();
        stdout.write("/stop\n");
        await call("session/cancel", { request: { sessionId: live.sessionId } }).catch(() => {});
        return;
    }
    const steer = text.startsWith("!");
    const content = steer ? text.slice(1).trim() : text;
    if (content === "") return;

    endInline();
    stdout.write(`> ${content}\n`);        // local echo

    sending = true;
    try {
        await call("session/prompt", {
            request: {
                requestId: crypto.randomUUID(),
                sessionId: live.sessionId,
                mode: steer ? "steer" : "queue",
                content: [{ type: "text", text: content }],
            },
        });
    } catch (err) {
        endInline();
        stdout.write(`[send failed ${err.code ?? ""} ${err.message}]\n`);
    } finally {
        sending = false;
    }
}

const mux = new Mux();
await mux.open();
mux.stream("session/follow", {
    request: { address: { kind: "session", sessionId: live.sessionId }, assistantStream: true },
}, {
    onItem: (frame) => {
        if (frame.type === "snapshot") {
            clearPrompt();
            stdout.write(`[${live.sessionId}]\n`);
            for (const record of frame.records) {
                if (record.type !== "event") continue;
                const event = record.event;
                if (event.type === "assistant/message") {
                    const text = textOf(event.data?.message);
                    if (text !== "") stdout.write(`\n${text}\n`);
                    continue;
                }
                onEvent(event);
            }
            clearPrompt();
            endInline();
            stdout.write("\n[following]  type to send, !prefix to steer, Esc Esc cancels, Ctrl+C clears then quits\n");
            return;
        }
        if (frame.type === "event") return onEvent(frame.event);
        if (frame.type === "assistant-stream") return onStream(frame.frame);
    }, 
    onError: (msg) => {
        endInline();
        stdout.write(`\n[stream error ${msg.error?.code}]\n`);
    },
    onClose: () => {
        endInline();
        stdout.write("\n[mux closed; restart to follow again]\n");
        restore();
        process.exit(0);
    },
});

stdin.setRawMode(true);
stdin.resume();
stdin.setEncoding("utf8");
stdout.write("\x1b[?25l"); // hide cursor
raw = true;
prompt();

let esc = 0; // 0 none, 1 after ESC, 2 inside a CSI sequence
let escTimer = null;
let escAt = 0;

function cancelTurn() {
    call("session/cancel", { request: { sessionId: live.sessionId } }).catch(() => {});
    clearPrompt();
    endInline();
    stdout.write("\n[turn cancelled]\n");
}

function bareEsc() {
    const now = Date.now();
    if (escAt !== 0 && now - escAt < 500) {
        escAt = 0;
        cancelTurn();
        return;
    }
    escAt = now;
}

function armEscTimer() {
    if (escTimer) clearTimeout(escTimer);
    escTimer = setTimeout(() => {
        escTimer = null;
        esc = 0;
        bareEsc();
    }, 50);
}

function dropEscTimer() {
    if (escTimer) {
        clearTimeout(escTimer);
        escTimer = null;
    }
}

stdin.on("data", (chunk) => {
  for (const char of chunk) {
    if (esc === 2) {
      if (char >= "@" && char <= "~") esc = 0; // final byte ends the sequence
      continue;
    }
    if (esc === 1) {
      if (char === "[") {
        dropEscTimer();
        esc = 2;
        continue;
      }
      if (char === "\u001b") {
        dropEscTimer();
        bareEsc();          // the first ESC was real
        esc = 1;
        armEscTimer();      // still waiting on the second
        continue;
      }
      dropEscTimer();
      esc = 0;
      continue;             // Alt+key or unknown sequence: drop it
    }
    if (char === "\u001b") {
      esc = 1;
      armEscTimer();
      continue;
    }

    if (char === "\u0003") {                   // Ctrl+C: clear input, then quit
      if (buffer !== "") {
        buffer = "";
        redrawPrompt();
      } else {
        restore();
        process.exit(0);
      }
      continue;
    }
    if (char === "\u0015") {                   // Ctrl+U: kill line
      buffer = "";
      redrawPrompt();
      continue;
    }
    if (char === "\r" || char === "\n") {
      send();
      continue;
    }
    if (char === "\u007f" || char === "\b") {
      buffer = buffer.slice(0, -1);
      redrawPrompt();
      continue;
    }
    if (char < " ") continue;
    buffer += char;
    redrawPrompt();
  }
});