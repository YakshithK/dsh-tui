import { call } from "./transport.mjs";
import { Mux } from "./mux.mjs";

const { items } = await call("session/list", { _request: {} });
const live = items.find((s) => s.running && !s.parentSessionId)
    ?? items.find((s) => s.agentAvailable && !s.parentSessionId)
    ?? items.find((s) => !s.parentSessionId);
    
if (!live) throw new Error("no sessions");
console.log("attaching to", live.sessionId);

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