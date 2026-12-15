import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const COOKIE_DAYS = 7;
const cached = { port: 0, at: 0};

const b64url = (v) => Buffer.from(v).toString("base64").replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");

export function dshHome() {
    return process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
}

const PS = [
    "$p = Get-CimInstance Win32_Process -Filter \"Name='DeepSeek Harness.exe'\" |",
    "  Where-Object { $_.CommandLine -like '*dsh-desktop-host*' } |",
    "  Select-Object -First 1 -ExpandProperty ProcessId;",
    "if ($p) { (Get-NetTCPConnection -State Listen -OwningProcess $p -ErrorAction SilentlyContinue |",
    "  Where-Object { $_.LocalAddress -eq '127.0.0.1' } | Select-Object -First 1 -ExpandProperty LocalPort) }",
].join(" ");

export function discoverPort() {
    if (process.env.DSH_PORT) return Number(process.env.DSH_PORT);
    if (cached.port && Date.now() - cached.at < 5000) return cached.port;
    const out = execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", PS], {
        encoding: "utf8",
        timeout: 15000,
        windowsHide: true,
    }).trim();
    const port = Number(out.split(/\s+/).filter(Boolean).pop());
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
        throw new Error("DeepSeek Harness host not found. Is the desktop app running?");
    }
    cached.port = port;
    cached.at = Date.now();
    return port;
}

export function sessionSecret() {
    const file = path.join(dshHome(), ".credentials.yaml");
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    const key = "client-connection/browser-session";
    let start = -1;
    let indent = 0;
    for (let i = 0; i < lines.length; i++) {
        const m = /^(\s*)(".+?"|'.+?'|[^:#]+):\s*$/.exec(lines[i]);
        if (m && m[2].replace(/^["']|["']$/g, "") === key) {
            start = i;
            indent = m[1].length;
            break;
        }
    }
    if (start === -1) throw new Error(`${key} not found in ${file}`);
    for (let i = start + 1; i < lines.length; i++) {
        const line = lines[i];
        if(line.trim() === "" || /^\s*#/.test(line)) continue;
        if (line.length - line.trimStart().length <= indent) break;
        const m = /^\s*secret:\s*(.+?)\s*$/.exec(line);
        if (!m) continue;
        const buf = Buffer.from(m[1].replace(/^["']|["']$/g, "").replaceAll("-", "+").replaceAll("/", "_"), "base64");
        if (buf.length !== 32) throw new Error("browser-session secret is not 32 bytes");
        return buf;
    }
    throw new Error("browser-session secret missing");
}

export function mintCookie(port) {
    const authority = `127.0.0.1:${port}`;
    const issuedAt = Date.now();
    const body = b64url(
        Buffer.from(JSON.stringify({ version: 1, authority, issuedAt, expiresAt: issuedAt + COOKIE_DAYS * 86400000 }), "utf8"),
    );
    const sig = b64url(crypto.createHmac("sha256", sessionSecret()).update(body).digest());
    const name = "dsh-auth-" + b64url(crypto.createHash("sha256").update(authority).digest());
    return { authority, cookie: `${name}=v1.${body}.${sig}` };
}

export function baseUrl() {
    return `http://127.0.0.1:${discoverPort()}`;
}

export function auth() {
    return mintCookie(discoverPort());
}

export async function call(endpoint, args, attempt = 0) {
    const port = discoverPort();
    const { cookie } = mintCookie(port);
    const rpcId = crypto.randomUUID();
    const res = await fetch(`http://127.0.0.1:${port}/api/${endpoint}`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ type: "client-request", rpcId, method: endpoint, payload: { args } }),
    });
    if (res.status === 401 || res.status === 403) {
        if (attempt < 1) {
            cached.at = 0;
            return call(endpoint, args, attempt + 1);
        }
        throw new Error(`host rejected the session cookie (HTTP ${res.status})`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${endpoint}`);
    const full = await res.json();
    if (full.type !== "server-response" || full.rpcId !== rpcId) throw new Error(`invalid response for ${endpoint}`);
    if (!full.result.ok) {
        const err = full.result.error;
        throw Object.assign(new Error(`${err.code}: ${err.message}`), { code: err.code });
    }
    return full.result.value;
}