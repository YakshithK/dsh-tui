import { call } from "./transport.mjs";
import { Mux } from "./mux.mjs";

const wanted = process.argv[2];
const { items } = await call("session/list", { _request: {} });

const live = wanted
    ? items.find((s) => s.sessionId === wanted)
    : items.find((s) => s.running && !s.parentSessionId) ?? items.find((s) => !s.parentSessionId);

if (!live) throw new Error(wanted ? `no session ${wanted}` : "no sessions");
if (live.parentSessionId) throw new Error(`session ${live.sessionId} is a subagent session`);
console.log("attaching to", live.sessionId, live.running ? "(running)" : "(idle)");

const mux = new Mux();
await mux.open();

mux.stream("session/follow", {
  request: { address: { kind: "session", sessionId: live.sessionId }, assistantStream: true },
}, {
  onItem: (frame) => {
    if (frame.type === "snapshot") return console.log("snapshot at seq", frame.cursor, "records", frame.records.length);
    if (frame.type === "event") return console.log("event", frame.event.type, frame.event.seq);
    if (frame.type === "assistant-stream") {
      const f = frame.frame;
      if (f.type === "chunk" && f.chunk.type === "text-delta") process.stdout.write(f.chunk.text);
      if (f.type === "start") console.log("attempt start", f.attemptId, "turn", f.turn, "step", f.step);
      if (f.type === "end") console.log("attempt end", JSON.stringify(f.outcome));
    }
  },
  onEnd: () => console.log("stream ended"),
  onError: (msg) => console.log("stream error", JSON.stringify(msg)),
});

process.on("SIGINT", () => {
    mux.close();
    process.exit(0);
});