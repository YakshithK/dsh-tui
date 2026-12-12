import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const BASE = process.env.DSH_TUI_BASE ?? "http://127.0.0.1:5099";
const KEY = readFileSync(join(homedir(), ".dsh", ".bridge-key"), "utf8").trim();

export function baseUrl() {
    return BASE;
}

export function key() {
    return KEY;
}

export async function call(endpoint, args) {
    const rpcId = crypto.randomUUID();
    const res = await fetch(`${BASE}/api/${endpoint}?k=${KEY}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "client-request", rpcId, method: endpoint, payload: {args} }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${endpoint}`);
    const full = await res.json();
    if (full.type !== "server-response" || full.rpcId !== rpcId) {
        throw new Error(`invalid response for ${endpoint}`);
    }
    if (!full.result.ok) {
        const err = full.result.error;
        throw Object.assign(new Error(`${err.code}: ${err.message}`), { code: err.code});
    }
    return full.result.value;
}
