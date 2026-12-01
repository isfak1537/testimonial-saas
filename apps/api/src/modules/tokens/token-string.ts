import { hashToken, newSessionToken } from "../auth/session-token.js";

/** FR-TOK-02. The prefix lets secret scanners recognise a leaked token. */
export const TOKEN_PREFIX = "tsk_";

export function newApiToken(): string {
  return `${TOKEN_PREFIX}${newSessionToken()}`;
}

export { hashToken as hashApiToken };

export function lastFour(token: string): string {
  return token.slice(-4);
}
