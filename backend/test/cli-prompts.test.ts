import assert from "node:assert/strict";
import { PassThrough, Readable } from "node:stream";
import test from "node:test";
import { promptHidden, promptVisible } from "../src/cli/prompts.js";

class MockTerminal extends Readable {
  isTTY = true;
  isRaw = false;
  rawModes: boolean[] = [];

  override _read(): void {}

  setRawMode(mode: boolean): this {
    this.isRaw = mode;
    this.rawModes.push(mode);
    return this;
  }
}

test("hidden prompt restores terminal mode and pauses input after a password", async () => {
  const input = new MockTerminal();
  let output = "";
  const outputStream = new PassThrough();
  outputStream.on("data", (chunk: Buffer) => { output += chunk.toString(); });
  const result = promptHidden("Password: ", input, outputStream);
  input.emit("data", "secret");
  input.emit("data", "\r");

  assert.equal(await result, "secret");
  assert.equal(input.isRaw, false);
  assert.equal(input.readableFlowing, false);
  assert.deepEqual(input.rawModes, [true, false]);
  assert.equal(output, "Password: \n");
  assert.equal(input.listenerCount("data"), 0);
});

test("hidden prompt exits cleanly on cancellation, EOF, and input errors", async (t) => {
  for (const [label, event, errorMessage] of [
    ["cancellation", ["data", "\u0003"], "Credential setup cancelled."],
    ["end of input", ["end"], "Input ended before the password was entered."],
    ["input error", ["error", new Error("terminal failed")], "terminal failed"],
  ] as const) {
    await t.test(label, async () => {
      const input = new MockTerminal();
      const output = new PassThrough();
      const result = promptHidden("Password: ", input, output);
      input.emit(event[0]!, event[1]);

      await assert.rejects(result, new RegExp(errorMessage.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.equal(input.isRaw, false);
      assert.equal(input.readableFlowing, false);
      assert.equal(input.listenerCount("data"), 0);
      assert.equal(input.listenerCount("end"), 0);
      assert.equal(input.listenerCount("error"), 0);
    });
  }
});

test("visible prompt pauses input after closing readline", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const result = promptVisible("Username: ", input as Readable, output);
  input.write("incorrect\n");

  assert.equal(await result, "incorrect");
  assert.equal(input.readableFlowing, false);
});
