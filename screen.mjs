const ESC = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

export function strip(s) {
    return s.replace(ESC, "");
}

function cpWidth(cp) {
    if (cp === 0) return 0;
    if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
    if (cp >= 0x0300 && cp <= 0x036f) return 0;
    if (cp >= 0x1ab0 && cp <= 0x1aff) return 0;
    if (cp >= 0x1dc0 && cp <= 0x1dff) return 0;
    if (cp >= 0x200b && cp <= 0x200f) return 0;
    if (cp === 0x200d || cp === 0xfeff) return 0;
    if (cp >= 0xfe00 && cp <= 0xfe0f) return 0;
    if (cp >= 0xfe20 && cp <= 0xfe2f) return 0;
    if (
        (cp >= 0x1100 && cp <= 0x115f) ||
        (cp >= 0x2e80 && cp <= 0xa4cf) ||
        (cp >= 0xac00 && cp <= 0xd7a3) ||
        (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0xfe30 && cp <= 0xfe4f) ||
        (cp >= 0xff00 && cp <= 0xff60) ||
        (cp >= 0xffe0 && cp <= 0xffe6) ||
        (cp >= 0x1f300 && cp <= 0x1faff) ||
        (cp >= 0x20000 && cp <= 0x3fffd)
    ) return 2;
    return 1;
}

export function width(s) {
    let w = 0;
    for (const ch of strip(s)) w += cpWidth(ch.codePointAt(0));
    return w;
}

export function fit(s, max) {
    if (max <= 0) return "";
    let out = "";
    let w = 0;
    for (let i = 0; i < s.length; ) {
        ESC.lastIndex = i;
        const m = ESC.exec(s);
        if (m && m.index === i) {
            out += m[0];
            i += m[0].length;
            continue;
        }
        const cp = s.codePointAt(i);
        const ch = String.fromCodePoint(cp);
        const cw = cpWidth(cp);
        if (w + cw > max) break;
        out += ch;
        w += cw;
        i += ch.length;
    }
    return w < width(s) ? out + "\x1b[0m" : out;
}

function activeStyle(s) {
    let style = "";
    for (const m of s.matchAll(ESC)) {
        if (m[0] === "\x1b[0m") style = "";
        else if (m[0].includes("m")) style += m[0];
    }
    return style;
}

const TOKEN = /\x1b\[[0-9;?]*[ -/]*[@-~]|[^\s\x1b]+|\s+/g;

export function wrap(text, max) {
    if (max < 1) return [""];
    const lines = [];
    for (const para of String(text).split("\n")) {
        const start = lines.length;
        const tokens = para.match(TOKEN) ?? [];
        let line = "";
        let col = 0;
        const push = () => {
            lines.push(line.replace(/\s+$/, ""));
            line = "";
            col = 0;
        };
        for (const token of tokens) {
            if (/^\s+$/.test(token)) {
                if (col === 0) continue;
                if (col + 1 > max) push();
                else {
                    line += " ";
                    col += 1;
                }
                continue;
            }
            const tw = width(token);
            if (col + tw <= max) {
                line += token;
                col += tw;
                continue;
            }
            if (col > 0) {
                const style = activeStyle(line);
                push();
                line = style;
            }
            if (tw <= max) {
                line += token;
                col = tw;
                continue;
            }
            const style = activeStyle(line);
            let rest = token;
            while (width(rest) > 0) {
                const take = fit(rest, max);
                if (width(take) === 0) break;
                lines.push(style + take + "\x1b[0m");
                const consumed = strip(take).length;
                rest = rest.slice(consumed);
            }
            line = "";
            col = 0;
        }
        if (strip(line) !== "" || lines.length === start) lines.push(line.replace(/\s+$/, ""));
    }
    return lines;
}

export class Screen {
    #out;
    #prev = [];
    #entered = false;
    #shown = false;
    #cursor = null;

    constructor(out = process.stdout) {
        this.#out = out;
    }

    get columns() {
        return this.#out.columns || 80;
    }

    get rows() {
        return this.#out.rows || 24;
    }

    enter() {
        if (this.#entered) return;
        this.#entered = true;
        this.#prev = [];
        this.#out.write("\x1b[?1049h\x1b[?2004h\x1b[?25l");
    }

    leave() {
        if (!this.#entered) return;
        this.#entered = false;
        this.#out.write("\x1b[0m\x1b[?2004l\x1b[?25h\x1b[?1049l");
    }

    invalidate() {
        this.#prev = [];
    }

    // rows: styled strings, already wrapped. cursor: { row, col } in 0-based
    // cells, or null to hide.
    paint(rows, cursor = null) {
        const h = Math.min(this.rows, Math.max(rows.length, 1));
        const w = this.columns;
        let buf = "";
        const n = Math.max(this.#prev.length, h);
        let changed = false;
        for (let i = 0; i < n; i++) {
            const line = i < h ? fit(rows[i] ?? "", w) : "";
            const prev = this.#prev[i];
            if (prev !== undefined && line === prev) continue;
            buf += `\x1b[${i + 1};1H\x1b[2K${line}\x1b[0m`;
            this.#prev[i] = line;
            changed = true;
        }
        if (this.#prev.length > h) this.#prev.length = h;
        if (cursor) {
            const row = Math.min(Math.max(cursor.row, 0), h - 1) + 1;
            const col = Math.min(Math.max(cursor.col, 0), w - 1) + 1;
            if (changed || !this.#shown || this.#cursor?.row !== row || this.#cursor?.col !== col) {
                buf += `\x1b[${row};${col}H\x1b[?25h`;
            }
            this.#cursor = { row, col };
            this.#shown = true;
        } else if (this.#shown) {
            buf += "\x1b[?25l";
            this.#shown = false;
            this.#cursor = null;
        }
        if (buf) this.#out.write(buf);
    }
}