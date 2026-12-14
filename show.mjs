import { call } from "./transport.mjs";
import { Mux } from "./mux.mjs";

const wanted = process.argv[2];
const { items } = await call("session/list", { _request: {} });
const live = wanted 
    ? items.find((s) => s.sessionId === wanted)
    : items.find((s) => s.running && !s.parentSessionId) ?? items.find((s) => !s.parentSessionId);

if (!live) throw new Error("no session")
if (live.parentSessionId) throw new Error(`session ${live.sessionId} is a subagent session`);

const seen = new Set();
let inline = false;

function textOf(message) {
    const parts = Array.isArray(message?.content) ? message.content : [];
    return parts.filter((p) => p.type === "text").map((p) => p.text).join(" ");
}

function oneLine(value, max = 160) {
    const flat = String(value ?? "").replace(/\s+/g, " ").trim();
    return flat.length > max ? flat.slice(0, max) + "…" : flat;
}   

function endInline() {
    if (inline) {
        process.stdout.write("\n");
        inline = false;
    }
}

function onEvent(event) {
    if (seen.has(event.seq)) return;
    seen.add(event.seq);

    if (event.type === "turn/start") {
        endInline();
        process.stdout.write(`\n--- turn ${event.data?.turn ?? "?"} ---\n`);
        return;
    }
    if (event.type === "tool/call") {
        endInline();
        process.stdout.write(`  > ${event.data?.name ?? "tool"} ${oneLine(event.data?.arguments, 120)}\n`);
        return;
    }
    if (event.type === "tool/result") {
        endInline();
        const failed = event.data?.message?.isError === true || event.data?.error !== undefined;
        process.stdout.write(`  ${failed ? "x" : "+"} ${oneLine(textOf(event.data?.message), 140)}\n`);
        return;
    }
    if (event.type === "assistant/message" || event.type === "assistant/attempt") {
        endInline();
        return;
    }

    function onStream(frame) {
        if (frame.type === "start") {
            endInline();
            process.stdout.write("\n");
            return;
        }
        if (frame.type === "end") {
            endInline();
            return;
        }
        if (frame.type !== "chunk") return;
        const chunk = frame.chunk;
        if (chunk.type === "text-delta") {
            process.stdout.write(chunk.text);
            inline = true;
            return;
        }
        if (chunk.type === "reasoning-delta") return;
        if (chunk.type === "tool-call-delta" && chunk.name) {
            endInline();
            process.stdout.write(`  ~ ${chunk.name} ${oneLine(chunk.argumentsDelta, 80)}\n`);
        }
    }
}

const mux = new Mux();
await mux.open();

mux.stream("session/follow", {
    request: { address: { kind: "session", sessionId: live.sessionId }, assistantStream: true },
}, {
    onItem: (frame) => {
        if (frame.type === "snapshot") {
            process.stdout.write(`[${live.sessionId}]\n`);
            for (const record of frame.records) if (record.type === "event") onEvent(record.event);
            endInline();
            process.stdout.write("\n[following]\n");
            return;
        }
        if (frame.type === "event") return onEvent(frame.event);
        if (frame.type === "assistant-stream") return onStream(frame.frame);
    },
    onEnd: () => process.stdout.write("\n[stream ended]\n"),
    onError: (msg) => process.stdout.write(`\n[stream error ${msg.error?.code}]\n`),
    onClose: () => process.stdout.write("\n[stream closed]\n"),
});

process.on("SIGINT", () => {
    mux.close();
    process.exit(0);
});