import { wrap, width, fit } from "./screen.mjs";
import { renderMarkdown }from "./format.mjs";

const RESET = "\x1b[0m";
const HEADER = "\x1b[7m";
const DIM = "\x1b[2m";
const USER = "\x1b[1;36m";
const TOOL = "\x1b[2m";
const SYS = "\x1b[33m";
const MAX_COMPOSER_ROWS = 6;

const STYLE = { user: USER, tool: TOOL, system: SYS, assistant: "" };
const PREFIX = { user: "> ", tool: "· ", system: "! ", assistant: "  " };

export function layoutComposer(input, caret, cols, maxRows = MAX_COMPOSER_ROWS) {
    const cap = Math.max(1, cols - 2);
    const lines = [];
    let line = "";
    let lineW = 0;
    let row = 0;
    let caretRow = 0;
    let caretCol = 2;
    const at = Math.min(Math.max(caret, 0), input.length);
    for (let i =0; i< input.length;) {
        if (i === at) {
            caretRow = row;
            caretCol = lineW + 2;
        }
        const cp = input.codePointAt(i);
        const ch = String.fromCodePoint(cp);
        if (ch === "\n") {
            lines.push(line);
            line = "";
            lineW = 0;
            row++;
            i++;
            continue;
        }
        if (ch === "\r") {
            i++;
            continue;
        }
        const cw = width(ch);
        if (lineW + cw > cap) {
            lines.push(line);
            line = "";
            lineW = 0;
            row++;
        }
        line += ch;
        lineW += cw;
        i += ch.length;
    }
    if (at === input.length) {
        caretRow = row;
        caretCol = lineW + 2;
    }
    lines.push(line);

    const window = Math.max(1, maxRows);
    let start = 0;
    if (lines.length > window) start = Math.min(caretRow - window + 1, lines.length - window);
    start = Math.max(0, start);
    return {
        lines: lines.slice(start, start + window),
        caretRow: caretRow - start,
        caretCol,
    };
}

export class View {
    header = { project: "", title: "", model: ""};
    status = "";
    blocks = [];
    input = "";
    caret = 0;
    scroll = 0;
    bodyHeight = 1;
    #cache = new WeakMap();

    add(kind, text) {
        const block = {kind, text};
        this.blocks.push(block);
        return block;
    }

    setText(block, text) {
        if (block.text === text) return;
        block.text = text;
        this.#cache.delete(block);
    }

    appendText(block, delta) {
        this.setText(block, block.text + delta);
    }

    clear() {
        this.blocks = [];
        this.scroll = 0;
        this.#cache = new WeakMap();
    }

    scrollBy(n) {
        this.scroll += n;
        if (this.scroll < 0) this.scroll = 0;
    }

    page(dir) {
        this.scrollBy(dir * Math.max(1, this.bodyHeight - 2));
    }

    bottom() {
        this.scroll = 0;
    }

    #blockLines(block, cols) {
        const cached = this.#cache.get(block);
        if (cached && cached.cols === cols && cached.text === block.text) return cached.lines;
        const inner = Math.max(4, cols - 2);
        const style = STYLE[block.kind] ?? "";
        const prefix = PREFIX[block.kind] ?? "  ";
        const body = block.kind === "assistant" ? renderMarkdown(block.text ?? "", inner) : wrap(block.text ?? "", inner);
        const lines = body.map((line, i) => style + (i === 0 ? prefix : "  ") + line + (style ? RESET : ""));
        this.#cache.set(block, {cols, text: block.text, lines});
        return lines;
    }

    #body(cols) {
        const out = [];
        for (const block of this.blocks) {
            if (out.length) out.push("");
            out.push(...this.#blockLines(block, cols));
        }
        return out;
    }

    #headerRow(cols) {
        const bits = [this.header.project, this.header.title, this.header.model].filter(Boolean);
        const text = " " + bits.join("  ·  ");
        const pad = Math.max(0, cols - width(text));
        return HEADER + fit(text, cols) + " ".repeat(pad) + RESET;
    }

    #statusRow(cols) {
        const left = " " + this.status;
        const right = this.scroll > 0 ? `↑ ${this.scroll} ` : "";
        const gap = Math.max(1, cols - width(left) - width(right));
        return DIM + fit(left + " ".repeat(gap) + right, cols) + RESET;
    }

    // -> { rows, cursor } with cursor 0-based, or null when hidden.
    render(cols, rows) {
        const w = Math.max(10, cols);
        const h = Math.max(4, rows);
        const composer = layoutComposer(this.input, this.caret, w, Math.min(MAX_COMPOSER_ROWS, h - 3));
        const composerRows = composer.lines.length;
        const bodyH = Math.max(1, h - 2 - composerRows);
        this.bodyHeight = bodyH;
        const body = this.#body(w);
        const maxScroll = Math.max(0, body.length - bodyH);
        this.scroll = Math.min(Math.max(this.scroll, 0), maxScroll);
        const start = Math.max(0, body.length - bodyH - this.scroll);
        const visible = body.slice(start, start + bodyH);
        while (visible.length < bodyH) visible.push("");

        const prompt = composer.lines.map((line, i) => (i === 0 ? "> " : "  ") + line);

        return {
            rows: [this.#headerRow(w), ...visible, this.#statusRow(w), ...prompt],
            cursor: {
                row: 1 + bodyH + 1 + composer.caretRow,
                col: composer.caretCol,
            },
        };
    }
}