import { width, fit} from "./screen.mjs";

const E = "\x1b[";
const RESET = `${E}0m`;
const BOLD = `${E}1m`;
const DIM = `${E}2m`;
const ITALIC = `${E}3m`;
const CYAN = `${E}36m`;
const RULE = "-";

function inline(text) {
    let s = text;
    s = s.replace(/\[([^\]]*)\]\(([^)\s]+)\)/g, (_, label, url) => `${label} ${DIM}${url}${RESET}`);
    s = s.replace(/`([^`]*)`/g, (_, code) => `${CYAN}${code}${RESET}`);
    s = s.replace(/\*\*([^*]+)\*\*/g, (_, b) => `${BOLD}${b}${RESET}`);
    s = s.replace(/__([^_]+)__/g, (_, b) => `${BOLD}${b}${RESET}`);
    s = s.replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, (_, pre, b) => `${pre}${ITALIC}${b}${RESET}`);
    s = s.replace(/~~([^~]+)~~/g, (_, b) => `${DIM}${b}${RESET}`);
    return s;
}

function splitRow(line) {
    return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((s) => s.trim());
}

function isSeperator(cells) {
    return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function renderTable(rows, max) {
    const body = rows.filter((cells) => !isSeperator(cells));
    if (body.length === 0) return [];
    const cols = Math.max(...body.map((cells) => cells.length));
    const cells = body.map((row) => Array.from({ length: cols }, (_, i) => inline(row[i] ?? "")));
    const widths = Array.from({ length: cols}, (_, i) => Math.max(...cells.map((row) => width(row[i]))));

    const gap = 2;
    let total = widths.reduce((a, b) => a + b, 0) + gap * (cols - 1);
    while (total > max && Math.max(...widths) > 3) {
        const widest = widths.indexOf(Math.max(...widths));
        widths[widest] -= 1;
        total -= 1;
    }

    const pad = (cell, w) => (width(cell) > w ? fit(cell, w) : cell + " ".repeat(w - width(cell)));
    const out = [];
    cells.forEach((row, index) => {
        out.push((index === 0 ? BOLD : "") + row.map((cell, i) => pad(cell, widths[i])).join(" ").trimEnd() + (index === 0 ? RESET : ""));
        if (index === 0) out.push(DIM + widths.map((w) => RULE.repeat(w)).join(" ") + RESET);
    })
    return out;
}

export function renderMarkdown(text, max) {
    const limit = Math.max(8, Number(max) || 80);
    const out = [];
    let fence = null;
    let table = [];
    const flushTable = () => {
        if (table.length === 0) return;
        out.push(...renderTable(table, limit));
        table = [];
    };

    for (const raw of String(text ?? "").split("\n")) {
        const line = raw.replace(/\r$/, "");

        if (fence !== null) {
            if (/^\s*```/.test(line)) {
                fence = null;
                continue;
            }
            out.push(`  ${DIM}${line}${RESET}`);
            continue;
        }

        const opening = /^\s*```(.*)$/.exec(line);
        if (opening) {
            flushTable();
            fence = opening[1].trim() || "code";
            out.push(`${DIM}${fence}${RESET}`);
            continue;
        }
        if (/^\s*\|/.test(line)) {
            table.push(splitRow(line));
            continue;
        }
        flushTable();

        if (line.trim() === "") {
            out.push("");
            continue;
        }

        const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
        if (heading) {
            out.push(`${BOLD}${inline(heading[2])}${RESET}`);
            continue;
        }

        if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
            out.push(`${DIM}${RULE.repeat(Math.min(limit, 60))}${RESET}`);
            continue;
        }

        const quote = /^\s*>\s?(.*)$/.exec(line);
        if (quote) {
            out.push(`${DIM}│ ${inline(quote[1])}${RESET}`);
            continue;
        }

        const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
        if (bullet) {
            out.push(`${bullet[1]}- ${inline(bullet[2])}`);
            continue;
        }

        const numbered = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line);
        if (numbered) {
            out.push(`${numbered[1]}${numbered[2]}. ${inline(numbered[3])}`);
            continue;
        }

        out.push(inline(line));
    }

    flushTable();
    if (out.length === 0) out.push("");
    return out;
}