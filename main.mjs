import { readFileSync } from "node:fs";
import { Mux } from "./mux.mjs";
import { Screen } from "./screen.mjs";
import { View } from "./view.mjs";
import { call } from "./host.mjs";

if (process.argv.includes("--version") || process.argv.includes("-v")) {
    let version = "0.2.2";
    try {
        version = readFileSync(new URL("./VERSION", import.meta.url), "utf8").trim();
    } catch {
        /* single-file build: VERSION is not next to the executable */
    }
    console.log(`dsh-tui ${version}`);
    process.exit(0);
}

async function main() {
    const stdin = process.stdin;
    const stdout = process.stdout;
    const screen = new Screen(stdout);
    const view = new View();

    const wanted = process.argv[2];
    const { items } = await call("session/list", { _request: {} });
    const live = wanted
        ? items.find((s) => s.sessionId === wanted)
        : items.find((s) => s.running && !s.parentSessionId) ?? items.find((s) => !s.parentSessionId);
    if (!live) {
        console.error("no running session in this workspace; pass a session id:\n  node main.mjs <sessionId>");
        process.exit(1);
    }
    if (live.parentSessionId) throw new Error(`session ${live.sessionId} is a subagent session`);

    const meta = live.projections?.values ?? {};
    view.header = {
        project: (live.cwd ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "",
        title: meta.title ?? live.sessionId.slice(0, 8),
        model: meta.modelSelection?.next?.model ?? "",
    };
    view.status = "starting";

    const seen = new Set();
    let raw = false;
    let sending = false;
    let streamBlock = null;

    function restore() {
        if (raw) {
            raw = false;
            try {
                stdin.setRawMode(false);
            } catch {
                /* already gone */
            }
            stdin.pause();
        }
        screen.leave();
    }

    process.on("exit", restore);
    process.on("SIGINT", () => {
        restore();
        process.exit(0);
    });
    process.on("uncaughtException", (err) => {
        restore();
        console.error(err);
        process.exit(1);
    });

    function render() {
        const { rows, cursor } = view.render(screen.columns, screen.rows);
        screen.paint(rows, cursor);
    }

    let pendingRender = false;
    function renderSoon() {
        if (pendingRender) return;
        pendingRender = true;
        setTimeout(() => {
            pendingRender = false;
            render();
        }, 50);
    }

    stdout.on("resize", () => {
        screen.invalidate();
        render();
    });

    function textOf(message) {
        const parts = Array.isArray(message?.content) ? message.content : [];
        return parts.filter((p) => p.type === "text").map((p) => p.text).join(" ");
    }

    function oneLine(value, max = 160) {
        const flat = String(value ?? "").replace(/\s+/g, " ").trim();
        return flat.length > max ? flat.slice(0, max) + "\u2026" : flat;
    }

    function onEvent(event) {
        if (seen.has(event.seq)) return;
        seen.add(event.seq);
        if (event.type === "turn/start") {
            view.status = "running";
        } else if (event.type === "turn/end") {
            view.status = "following";
        } else if (event.type === "tool/call") {
            view.add("tool", `${event.data?.name ?? "tool"} ${oneLine(event.data?.arguments, 120)}`);
        } else if (event.type === "tool/result") {
            const failed = event.data?.message?.isError === true || event.data?.error !== undefined;
            view.add("tool", `${failed ? "x" : "+"} ${oneLine(textOf(event.data?.message), 140)}`);
        }
        renderSoon();
    }

    function onStream(frame) {
        if (frame.type === "start") {
            streamBlock = view.add("assistant", "");
            renderSoon();
        } else if (frame.type === "chunk" && frame.chunk.type === "text-delta") {
            if (!streamBlock) streamBlock = view.add("assistant", "");
            view.appendText(streamBlock, frame.chunk.text);
            renderSoon();
        } else if (frame.type === "end") {
            streamBlock = null;
            render();
        }
    }

    async function send() {
        const text = view.input.trim();
        view.input = "";
        view.caret = 0;
        view.bottom();
        render();
        if (text === "") return;
        if (sending) {
            view.add("system", "previous send still in flight");
            render();
            return;
        }
        if (text === "/stop") {
            await call("session/cancel", { request: { sessionId: live.sessionId } }).catch(() => {});
            view.add("system", "stop requested");
            render();
            return;
        }
        const steer = text.startsWith("!");
        const content = steer ? text.slice(1).trim() : text;
        if (content === "") return;

        view.add("user", content);
        view.status = "sending";
        render();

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
            view.add("system", `send failed ${err.code ?? ""} ${err.message}`.trim());
        } finally {
            sending = false;
            view.status = "following";
            render();
        }
    }

    function cancelTurn() {
        call("session/cancel", { request: { sessionId: live.sessionId } }).catch(() => {});
        view.add("system", "turn cancelled");
        view.status = "following";
        render();
    }

    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    raw = true;
    screen.enter();
    render();

    const mux = new Mux();
    await mux.open();
    mux.stream("session/follow", {
        request: { address: { kind: "session", sessionId: live.sessionId }, assistantStream: true },
    }, {
        onItem: (frame) => {
            if (frame.type === "snapshot") {
                view.clear();
                for (const record of frame.records) {
                    if (record.type !== "event") continue;
                    const event = record.event;
                    if (event.type === "assistant/message") {
                        const text = textOf(event.data?.message);
                        if (text !== "") view.add("assistant", text);
                        continue;
                    }
                    if (event.type === "user/message") {
                        const text = textOf(event.data);
                        if (text !== "") view.add("user", text);
                        continue;
                    }
                    onEvent(event);
                }
                view.status = "following";
                render();
                return;
            }
            if (frame.type === "event") return onEvent(frame.event);
            if (frame.type === "assistant-stream") return onStream(frame.frame);
        },
        onError: (msg) => {
            view.add("system", `stream error ${msg.error?.code ?? ""}`.trim());
            render();
        },
        onClose: () => {
            view.add("system", "stream closed, restart to follow again");
            render();
            setTimeout(() => {
                restore();
                process.exit(0);
            }, 600);
        },
    });

    let esc = 0; // 0 none, 1 after ESC, 2 inside a CSI sequence
    let escTimer = null;
    let escAt = 0;
    let csi = "";
    let pasting = false; // between CSI 200~ and 201~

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

    function onCsi(seq) {
        if (seq === "200~") { pasting = true; return; }
        if (seq === "201~") { pasting = false; return; }
        if (seq === "5~" || seq === "5;2~") {
            view.page(1);
            render();
            return;
        }
        if (seq === "6~" || seq === "6;2~") {
            view.page(-1);
            render();
            return;
        }
        if (seq === "A"){
            view.scrollBy(1);
            render();
            return;
        }
        if (seq === "B") {
            view.scrollBy(-1);
            render();
            return;
        }
        if (seq === "1;5H" || seq === "1;5~") {
            view.scrollBy(Number.MAX_SAFE_INTEGER);
            render();
            return;
        }
        if (seq === "4;5H" || seq === "4;5~") {
            view.bottom();
            render();
        }
    }

    stdin.on("data", (chunk) => {
        for (const char of chunk) {
            if (esc === 2) {
                csi += char;
                if (char >= "@" && char <= "~"){
                    esc = 0;
                    const seq = csi;
                    csi = "";
                    onCsi(seq);
                }
                continue;
            }
            if (esc === 1) {
                if (char === "[") {
                    dropEscTimer();
                    esc = 2;
                    csi = "";
                    continue;
                }
                if (char === "\u001b") {
                    dropEscTimer();
                    bareEsc();
                    esc = 1;
                    armEscTimer();
                    continue;
                }
                dropEscTimer();
                esc = 0;
                continue;
            }
            if (char === "\u001b") {
                esc = 1;
                armEscTimer();
                continue;
            }

            if (char === "\u0003") {
                if (view.input !== "") {
                    view.input = "";
                    view.caret = 0;
                    render();
                } else {
                    restore();
                    process.exit(0);
                }
                continue;
            }
            if (char === "\u0015") {
                view.input = "";
                view.caret = 0;
                render();
                continue;
            }
            if (pasting && char === "\r") continue;
            if (pasting && char === "\n") {
                view.input += "\n";
                view.caret = view.input.length;
                render();
                continue;
            }
            if (char === "\r" || char === "\n") {
                send();
                continue;
            }
            if (char === "\u007f" || char === "\b") {
                view.input = view.input.slice(0, -1);
                view.caret = view.input.length;
                render();
                continue;
            }
            if (char < " ") continue;
            view.input += char;
            view.caret = view.input.length;
            render();
        }
    });
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
