import { call } from "./transport.mjs";

const { items } = await call("session/list", { _request: {} });
for (const item of items) {
  const title = item.projections?.values?.title ?? "";
  console.log(item.sessionId, item.running ? "running" : "idle", item.agentAvailable ? "live" : "cold", title);
}