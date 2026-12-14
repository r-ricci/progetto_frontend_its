import assert from "node:assert/strict";
import test from "node:test";
import { promptAdminCredentials } from "../src/cli/admin-prompts.js";

test("admin bootstrap retries invalid and duplicate usernames, weak passwords, and mismatched confirmations", async () => {
  const usernames = ["Bad Name", "admin1", "Admin2"];
  const passwords = [
    "short",
    "correct-password-1",
    "does-not-match",
    "correct-password-2",
    "correct-password-2",
  ];
  const messages: string[] = [];
  let usernamePrompts = 0;
  let passwordPrompts = 0;

  const result = await promptAdminCredentials(
    2,
    ["admin1"],
    async () => usernames[usernamePrompts++] ?? "",
    async () => passwords[passwordPrompts++] ?? "",
    (message) => messages.push(message),
  );

  assert.deepEqual(result, { username: "admin2", password: "correct-password-2" });
  assert.equal(usernamePrompts, 3);
  assert.equal(passwordPrompts, 5);
  assert.match(messages.join(""), /Usernames must be/);
  assert.match(messages.join(""), /must be distinct/);
  assert.match(messages.join(""), /12 and 256 UTF-8 bytes/);
  assert.match(messages.join(""), /did not match/);
});

test("admin bootstrap does not retry when terminal input is cancelled", async () => {
  let attempts = 0;

  await assert.rejects(
    promptAdminCredentials(
      1,
      [],
      async () => {
        attempts += 1;
        throw new Error("Credential setup cancelled.");
      },
      async () => "",
      () => undefined,
    ),
    /Credential setup cancelled/,
  );
  assert.equal(attempts, 1);
});
