import argon2 from "argon2";
import { randomUUID } from "node:crypto";
import { MoreThan, type DataSource } from "typeorm";
import { AppError } from "../domain/errors.js";
import { AdminAccount, RefreshSession } from "../database/entities.js";
import { hashToken, issueTokens, newSessionId, refreshExpiresAt, verifyRefreshToken, type IssuedTokens, type TokenConfig } from "./tokens.js";

export class AuthenticationService {
  constructor(
    private readonly accounts: DataSource,
    private readonly tokenConfig: TokenConfig,
  ) {}

  async login(username: string, password: string): Promise<{ account: Pick<AdminAccount, "id" | "username">; tokens: IssuedTokens }> {
    const repository = this.accounts.getRepository(AdminAccount);
    const account = await repository.findOneBy({ username });
    if (!account || !(await argon2.verify(account.passwordHash, password))) {
      throw new AppError(401, "UNAUTHORIZED", "Username or password is incorrect.");
    }
    const tokens = await this.createSession(account.id);
    return { account: { id: account.id, username: account.username }, tokens };
  }

  async refresh(token: string): Promise<IssuedTokens> {
    const claims = verifyRefreshToken(token, this.tokenConfig);
    const tokenHash = hashToken(token);
    const newId = newSessionId();
    const tokens = issueTokens(claims.sub, newId, this.tokenConfig);
    await this.accounts.transaction(async (manager) => {
      const sessions = manager.getRepository(RefreshSession);
      const current = await sessions.findOneBy({
        id: claims.jti,
        accountId: claims.sub,
        tokenHash,
        expiresAt: MoreThan(new Date()),
      });
      if (!current) {
        throw new AppError(401, "UNAUTHORIZED", "Refresh token was already used or revoked.");
      }
      const deleted = await sessions.delete({ id: current.id, tokenHash });
      if (deleted.affected !== 1) {
        throw new AppError(401, "UNAUTHORIZED", "Refresh token was already used or revoked.");
      }
      await sessions.insert({
        id: newId,
        accountId: claims.sub,
        tokenHash: hashToken(tokens.refreshToken),
        expiresAt: refreshExpiresAt(),
        createdAt: new Date(),
      });
    });
    return tokens;
  }

  async logout(token: string): Promise<void> {
    const claims = verifyRefreshToken(token, this.tokenConfig);
    await this.accounts.getRepository(RefreshSession).delete({
      id: claims.jti,
      accountId: claims.sub,
      tokenHash: hashToken(token),
    });
  }

  async accountForToken(accountId: string): Promise<AdminAccount> {
    const account = await this.accounts.getRepository(AdminAccount).findOneBy({ id: accountId });
    if (!account) {
      throw new AppError(401, "UNAUTHORIZED", "Administrator account no longer exists.");
    }
    return account;
  }

  private async createSession(accountId: string): Promise<IssuedTokens> {
    const sessionId = newSessionId();
    const tokens = issueTokens(accountId, sessionId, this.tokenConfig);
    await this.accounts.getRepository(RefreshSession).insert({
      id: sessionId,
      accountId,
      tokenHash: hashToken(tokens.refreshToken),
      expiresAt: refreshExpiresAt(),
      createdAt: new Date(),
    });
    return tokens;
  }
}

export async function makeAccount(
  username: string,
  password: string,
): Promise<AdminAccount> {
  assertValidPassword(password);
  return Object.assign(new AdminAccount(), {
    id: randomUUID(),
    username,
    passwordHash: await argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    }),
    createdAt: new Date(),
  });
}

export function assertValidPassword(password: string): void {
  if (Array.from(password).length < 12 || Buffer.byteLength(password, "utf8") > 256) {
    throw new AppError(400, "VALIDATION_ERROR", "Password must be between 12 and 256 UTF-8 bytes.");
  }
}
