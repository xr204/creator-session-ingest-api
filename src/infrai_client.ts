/**
 * One key, one bill: signup captcha and server-side sessions come from the same
 * INFRAI_API_KEY, so there is no second credential to provision for the next capability.
 * Sign up at https://infrai.cc — $2 of credit, pay-per-use, no minimum.
 */
const BASE_URL = "https://api.infrai.cc/v1";

export interface Envelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message?: string };
  metadata?: Record<string, unknown>;
}

export class InfraiError extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = "InfraiError";
    this.code = code;
    this.status = status;
  }
}

function apiKey(): string {
  const key = process.env.INFRAI_API_KEY;
  if (!key) throw new Error("INFRAI_API_KEY is not set in the environment");
  return key;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let attempt = 0;
  for (;;) {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey()}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

    if (res.status === 429 && attempt < 4) {
      const retryAfter = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2 ** attempt * 500);
      attempt += 1;
      continue;
    }

    // Decode the envelope first: a business decision arrives as 4xx with a full body,
    // and the caller is expected to act on `error.code` rather than on the status line.
    const text = await res.text();
    let env: Envelope<T>;
    try {
      env = JSON.parse(text) as Envelope<T>;
    } catch {
      throw new InfraiError("TRANSPORT", res.status, `non-JSON response (${res.status})`);
    }
    if (!env.ok) {
      throw new InfraiError(env.error?.code ?? "UNKNOWN", res.status, env.error?.message ?? "request rejected");
    }
    return env.data as T;
  }
}

export const infrai = {
  captcha: {
    /** POST /v1/captcha/verify */
    verify: (input: {
      widget_record_id: string;
      token: string;
      vendor?: string;
      ip?: string;
      action?: string;
      score_threshold?: number;
    }) => call<{ success: boolean; score?: number }>("POST", "/v1/captcha/verify", input),
  },
  auth: {
    user: {
      /** POST /v1/auth/user/create — idempotency_key makes a retried signup safe. */
      create: (input: { email: string; password?: string; name?: string; idempotency_key?: string }) =>
        call<{ user_id: string; email: string }>("POST", "/v1/auth/user/create", input),
    },
    session: {
      /** POST /v1/auth/session/create — takes user_id, not the email. */
      create: (input: { user_id: string; method?: string; idempotency_key?: string }) =>
        call<{ session_id: string; refresh_token?: string; expires_at?: string }>(
          "POST",
          "/v1/auth/session/create",
          input,
        ),
      /** GET /v1/auth/session/verify/{session_id} — session id travels in the path. */
      verify: (sessionId: string) =>
        call<{ valid: boolean; user_id?: string }>(
          "GET",
          `/v1/auth/session/verify/${encodeURIComponent(sessionId)}`,
        ),
    },
  },
};
