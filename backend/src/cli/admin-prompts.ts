import { stdout } from "node:process";
import { assertValidPassword } from "../auth/service.js";
import { AppError } from "../domain/errors.js";
import { promptHidden, promptVisible } from "./prompts.js";

type Prompt = (label: string) => Promise<string>;
type Write = (message: string) => unknown;

export interface AdminCredentials {
  username: string;
  password: string;
}

export async function promptAdminCredentials(
  index: number,
  existingUsernames: string[],
  askVisible: Prompt = promptVisible,
  askHidden: Prompt = promptHidden,
  write: Write = (message) => stdout.write(message),
): Promise<AdminCredentials> {
  let username = "";
  while (true) {
    username = (await askVisible(`Administrator ${index} username: `)).trim().toLowerCase();
    if (!/^[a-zA-Z0-9._-]{3,80}$/.test(username)) {
      write("Usernames must be 3-80 letters, digits, dots, underscores, or hyphens. Try again.\n");
      continue;
    }
    if (existingUsernames.some((existing) => existing.toLowerCase() === username)) {
      write("Administrator usernames must be distinct. Choose another username.\n");
      continue;
    }
    break;
  }

  while (true) {
    const password = await askHidden(`Administrator ${index} password (12+ characters): `);
    try {
      assertValidPassword(password);
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== "VALIDATION_ERROR") throw error;
      write(`${error.message} Try again.\n`);
      continue;
    }

    const confirmation = await askHidden("Confirm password: ");
    if (password !== confirmation) {
      write("The passwords did not match. Try again.\n");
      continue;
    }
    return { username, password };
  }
}
