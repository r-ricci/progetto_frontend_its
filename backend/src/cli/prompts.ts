import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import type { Readable, Writable } from "node:stream";
import { AppError } from "../domain/errors.js";

type PromptInput = Readable & {
  isTTY?: boolean;
  isRaw?: boolean;
  setRawMode?: (mode: boolean) => unknown;
};

export async function promptHidden(
  label: string,
  input: PromptInput = stdin,
  output: Writable = stdout,
): Promise<string> {
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    throw new AppError(500, "INTERNAL_ERROR", "Password setup requires an interactive terminal.");
  }

  output.write(label);
  const previousRawMode = input.isRaw ?? false;
  input.setRawMode(true);
  input.setEncoding("utf8");

  return new Promise((resolve, reject) => {
    let value = "";
    let settled = false;
    const cleanup = () => {
      input.removeListener("data", onData);
      input.removeListener("end", onEnd);
      input.removeListener("error", onError);
      try {
        input.setRawMode?.(previousRawMode);
      } finally {
        input.pause();
      }
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      try {
        cleanup();
        output.write("\n");
      } catch (cleanupError) {
        reject(cleanupError);
        return;
      }
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: string | Buffer) => {
      for (const character of String(chunk)) {
        if (character === "\u0003") {
          finish(new Error("Credential setup cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          finish();
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
        } else if (character >= " ") {
          value += character;
        }
      }
    };
    const onEnd = () => finish(new Error("Input ended before the password was entered."));
    const onError = (error: Error) => finish(error);

    input.on("data", onData);
    input.once("end", onEnd);
    input.once("error", onError);
    input.resume();
  });
}

export async function promptVisible(
  label: string,
  input: PromptInput = stdin,
  output: Writable = stdout,
): Promise<string> {
  const prompt = readline.createInterface(input, output);
  try {
    return await prompt.question(label);
  } finally {
    prompt.close();
    input.pause();
  }
}
