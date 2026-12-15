import http from "node:http";
import crypto from "node:crypto";
import { baseUrl, auth } from "./host.mjs";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function frame(opcode, payload) {
    const len = payload.length;
    let head;
    if (len < 126) {
        head = Buffer.from([0x80 | opcode, 0x80 | len]);
    } else if (len < 65536) {
        head = Buffer.alloc(4);
        head[0] = 0x80 | opcode;
        head[1] = 0x80 | 126;
        head.writeUInt16BE(len, 2);
    } else {
        head = Buffer.alloc(10);
        head[0] = 0x80 | opcode;
        head[1] = 0x80 | 127;
        head.writeBigUInt64BE(BigInt(len), 2);
    }
    const mask = crypto.randomBytes(4);
    const body = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) body[i] = payload[i] ^ mask[i & 3];
    return Buffer.concat([head, mask, body]);
}

class Socket {
    onmessage = () => {};
    onclose = () => {};
    #socket;
    #buf = Buffer.alloc(0);
    #frag = [];
    #closed = false;

    constructor(socket, head) {
        this.#socket = socket;
        if (head?.length) this.#buf = head;
        socket.on("data", (chunk) => this.#read(chunk));
        socket.on("close", () => this.#shutdown());
        socket.on("error", () => this.#shutdown());
        if (this.#buf.length) this.#drain();
    }

    send(text) {
        if (!this.#closed) this.#socket.write(frame(0x1, Buffer.from(text, "utf8")));
    }

    close() {
        if (this.#closed) return;
        this.#closed = true;
        try {
            this.#socket.write(frame(0x8, Buffer.from([0x03, 0xe8])));
        } catch {
            /* already gone */
        }
        this.#socket.end();
        this.onclose();
    }

    #shutdown() {
        if (this.#closed) return;
        this.#closed = true;
        this.onclose();
    }

    #read(chunk) {
        this.#buf = Buffer.concat([this.#buf, chunk]);
        this.#drain();
    }

    #drain() {
        for (;;) {
            const buf = this.#buf;
            if (buf.length < 2) return;
            const fin = (buf[0] & 0x80) !== 0;
            const opcode = buf[0] & 0x0f;
            const masked = (buf[1] & 0x80) !== 0;
            let len = buf[1] & 0x7f;
            let off = 2;
            if (len === 126) {
                if (buf.length < 4) return;
                len = buf.readUInt16BE(2);
                off = 4;
            } else if (len === 127) {
                if (buf.length < 10) return;
                len = Number(buf.readBigUInt64BE(2));
                off = 10;
            }
            let mask = null;
            if (masked) {
                if (buf.length < off + 4) return;
                mask = buf.subarray(off, off + 4);
                off += 4;
            }
            if (buf.length < off + len) return;
            let payload = buf.subarray(off, off + len);
            if (mask) {
                const copy = Buffer.allocUnsafe(len);
                for (let i = 0; i < len; i++) copy[i] = payload[i] ^ mask[i & 3];
                payload = copy;
            }
            this.#buf = buf.subarray(off + len);

            if (opcode === 0x8) {
                this.close();
                return;
            }
            if (opcode === 0x9) {
                this.#socket.write(frame(0xa, payload));
                continue;
            }
            if (opcode === 0xa) continue;
            if (opcode === 0x0) {
                this.#frag.push(Buffer.from(payload));
            } else {
                this.#frag = [Buffer.from(payload)];
                if (!fin) continue;
            }
            if (!fin) continue;
            const text = Buffer.concat(this.#frag).toString("utf8");
            this.#frag = [];
            if (text) this.onmessage(text);
        }
    }
}

function upgrade(rawUrl, headers) {
    const url = new URL(rawUrl);
    const key = crypto.randomBytes(16).toString("base64");
    const expected = crypto.createHash("sha1").update(key + GUID).digest("base64");
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: url.hostname,
            port: url.port || 80,
            path: url.pathname + url.search,
            headers: {
                ...headers,
                host: url.host,
                connection: "Upgrade",
                upgrade: "websocket",
                "sec-websocket-version": "13",
                "sec-websocket-key": key,
            },
        });
        req.on("upgrade", (res, socket, head) => {
            if (res.headers["sec-websocket-accept"] !== expected) {
                socket.destroy();
                reject(new Error("mux handshake failed: bad sec-websocket-accept"));
                return;
            }
            resolve(new Socket(socket, head));
        });
        req.on("response", (res) => reject(new Error(`mux connect failed: HTTP ${res.statusCode}`)));
        req.on("error", (err) => reject(new Error(`mux connect failed: ${err.code ?? err.message}`)));
        req.end();
    });
}

export class Mux {
    #ws;
    #streams = new Map();
    #nextId = 1;
    #opened;

    constructor() {
        const { cookie } = auth();
        this.#opened = upgrade(`${baseUrl()}/api/remote.mux`, { cookie }).then((ws) => {
            ws.onmessage = (text) => this.#onMessage(text);
            ws.onclose = () => {
                for (const handlers of this.#streams.values()) handlers.onClose?.();
                this.#streams.clear();
            };
            this.#ws = ws;
        });
    }

    open() {
        return this.#opened;
    }

    stream(endpoint, args, handlers = {}) {
        const streamId = `s${this.#nextId++}`;
        this.#streams.set(streamId, handlers);
        this.#ws.send(JSON.stringify({ type: "open", streamId, endpoint, payload: { args } }));
        return streamId;
    }

    cancel(streamId) {
        this.#ws.send(JSON.stringify({ type: "cancel", streamId }));
        this.#streams.delete(streamId);
    }

    close() {
        this.#ws.close();
    }

    #onMessage(text) {
        let msg;
        try {
            msg = JSON.parse(text);
        } catch {
            return;
        }
        const handlers = msg.streamId ? this.#streams.get(msg.streamId) : undefined;
        if (msg.type === "item") handlers?.onItem?.(msg.value);
        else if (msg.type === "end") {
            this.#streams.delete(msg.streamId);
            handlers?.onEnd?.();
        } else if (msg.type === "error") handlers?.onError?.(msg);
        else handlers?.onOther?.(msg);
    }
}