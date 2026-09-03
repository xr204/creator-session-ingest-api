import { createHash } from "node:crypto";
import { infrai } from "./infrai_client.ts";

/** email → user_id, the studio's own creator index. Infrai holds the credential. */
const creators = new Map<string, string>();

export function userIdFor(email: string): string | undefined {
  return creators.get(email.toLowerCase());
}

/** Same email replayed → same key, so a retried signup never mints a second creator. */
function signupKey(email: string): string {
  return `signup_${createHash("sha256").update(email.toLowerCase()).digest("hex").slice(0, 32)}`;
}

export interface SignupInput {
  email: string;
  password: string;
  displayName: string;
  captchaWidgetRecordId: string;
  captchaToken: string;
  ip?: string;
}

export interface SessionHandle {
  userId: string;
  sessionId: string;
  expiresAt?: string;
}

/**
 * The handoff: the captcha result decides whether the account call happens at all.
 * A rejected token never reaches auth — the studio answers 403 and no creator is created.
 */
export async function signup(input: SignupInput): Promise<SessionHandle> {
  await infrai.captcha.verify({
    widget_record_id: input.captchaWidgetRecordId,
    token: input.captchaToken,
    action: "creator_signup",
    ip: input.ip,
    score_threshold: 0.5,
  });

  const user = await infrai.auth.user.create({
    email: input.email,
    password: input.password,
    name: input.displayName,
    idempotency_key: signupKey(input.email),
  });
  creators.set(input.email.toLowerCase(), user.user_id);

  return openSession(user.user_id);
}

export interface LoginInput {
  email: string;
  captchaWidgetRecordId: string;
  captchaToken: string;
  ip?: string;
}

/** Login runs the same gate, then hands the known user_id to the session call. */
export async function login(input: LoginInput): Promise<SessionHandle | null> {
  const userId = userIdFor(input.email);
  if (!userId) return null;

  await infrai.captcha.verify({
    widget_record_id: input.captchaWidgetRecordId,
    token: input.captchaToken,
    action: "creator_login",
    ip: input.ip,
    score_threshold: 0.5,
  });

  return openSession(userId);
}

async function openSession(userId: string): Promise<SessionHandle> {
  const session = await infrai.auth.session.create({ user_id: userId, method: "password" });
  return { userId, sessionId: session.session_id, expiresAt: session.expires_at };
}
