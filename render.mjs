const ESC = "\x1b[";

export class Screen {
    #rows = 24;
    #cols = 80;
    #lines = [];
    #status = "";
    #input = "";

    start() {
        this.#rows = process.stdout.rows || 24;
        this.#cols = process.stdout.columns || 80;
        process.stdout.write(`${ESC}?1049h${ESC}?25L`);
        process.stdout.on("resize", () => {
            this.#rows = process.stdout.rows || 24;
            this.#cols = process.stdout.columns || 80;
            this.draw();
        });
    }

    stop() {
        process.stdout.write(`${ESC}?25h${ESC}?1049L`);
    }

    append(line) {
        this.#lines.push(line);
        this.draw();
    }

    setStatus(text) {
        this.#status = text;
        this.draw();
    }
    
    setInput(text) {
        this.#input = text;
        this.draw();
    }

    draw() {
        // todo: reserve 2 rows for status and input and clip transcript to the rest,
        // move with ESC[<row> and clear with ESC[2K. 
        // never write newline at the buttom or the terminal scrolls and frame tears
    }
}