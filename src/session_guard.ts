import type { IncomingMessage } from "node:http";
import { infrai } from "./infrai_client.ts";

/** Reads the server-side session cookie set by /signup and /login. */
export function sessionIdFrom(req: IncomingMessage): string | null {
  const cookie = req.headers.cookie ?? "";
  const match = cookie.match(/(?:^|;\s*)sid=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * Every asset route asks the auth service who is calling; nothing about the caller
 * is trusted from the request body. Returns the creator's user_id, or null.
 */
export async function currentCreator(req: IncomingMessage): Promise<string | null> {
  const sid = sessionIdFrom(req);
  if (!sid) return null;
  const result = await infrai.auth.session.verify(sid);
  return result.valid ? (result.user_id ?? null) : null;
}
