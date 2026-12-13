import { baseUrl, key, } from "./transport.mjs";

export class Mux {
    #ws;
    #streams = new Map();
    #nextId = 1;
    #opened;

    constructor() {
        const url = `${baseUrl().replace(/^http/, "ws")}/api/remote.mux?k=${key()}`;
        this.#ws = new WebSocket(url);
        this.#opened = new Promise((resolve, reject) => {
            this.#ws.addEventListener("open", resolve);
            this.#ws.addEventListener("error", () => reject(new Error("mux connect failed")));
        });
        this.#ws.addEventListener("message", (event) => this.#onMessage(event));
        this.#ws.addEventListener("close", () => {
            for (const handlers of this.#streams.values()) handlers.onClose?.();
            this.#streams.clear();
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

    #onMessage(event) {
        if (typeof event.data !== "string") return;
        let msg;
        try {
            msg = JSON.parse(event.data);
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