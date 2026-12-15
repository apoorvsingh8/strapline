import { createInterface } from "node:readline";

/** Asks a question on the terminal. When hidden is true the typed characters are not echoed. */
export function ask(question: string, opts: { hidden?: boolean; defaultValue?: string } = {}): Promise<string> {
  const suffix = opts.defaultValue ? " [" + opts.defaultValue + "]" : "";
  return new Promise((resolve) => {
    const stdout = process.stdout;
    const rl = createInterface({ input: process.stdin, output: stdout, terminal: Boolean(process.stdin.isTTY) });
    if (opts.hidden && process.stdin.isTTY) {
      let muted = false;
      const anyRl = rl as unknown as { _writeToOutput: (s: string) => void };
      const original = anyRl._writeToOutput.bind(rl);
      anyRl._writeToOutput = (s: string) => {
        if (!muted) original(s);
      };
      rl.question(question + suffix + ": ", (answer) => {
        stdout.write("\n");
        rl.close();
        resolve(answer.trim() || opts.defaultValue || "");
      });
      muted = true;
      return;
    }
    rl.question(question + suffix + ": ", (answer) => {
      rl.close();
      resolve(answer.trim() || opts.defaultValue || "");
    });
  });
}
