import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { InfraiError } from "./infrai_client.ts";
import { signup, login, type LoginInput, type SignupInput } from "./creator_accounts.ts";
import { currentCreator } from "./session_guard.ts";
import { Library } from "./ingest_pipeline.ts";

const library = new Library();

const captchaFields = {
  captchaWidgetRecordId: z.string().min(1),
  captchaToken: z.string().min(1),
};

const SignupBody = z.object({
  email: z.string().email(),
  password: z.string().min(10),
  displayName: z.string().min(1).max(60),
  ...captchaFields,
});

const LoginBody = z.object({ email: z.string().email(), ...captchaFields });

const IngestBody = z.object({
  title: z.string().min(1).max(120),
  sourceHeight: z.number().int().min(240).max(4320),
  hasAudio: z.boolean(),
  durationSeconds: z.number().min(0.1),
});

const CompleteBody = z.object({ jobId: z.string().min(1) });

function send(res: ServerResponse, status: number, body: unknown, cookie?: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cookie) headers["Set-Cookie"] = cookie;
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function sessionCookie(sessionId: string): string {
  return `sid=${encodeURIComponent(sessionId)}; HttpOnly; SameSite=Lax; Path=/`;
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const ip = req.socket.remoteAddress ?? undefined;

  if (req.method === "POST" && url.pathname === "/signup") {
    const body = SignupBody.parse(await readJson(req)) as SignupInput;
    const session = await signup({ ...body, ip });
    return send(res, 201, { userId: session.userId, expiresAt: session.expiresAt }, sessionCookie(session.sessionId));
  }

  if (req.method === "POST" && url.pathname === "/login") {
    const body = LoginBody.parse(await readJson(req)) as LoginInput;
    const session = await login({ ...body, ip });
    if (!session) return send(res, 404, { error: "no creator with that email" });
    return send(res, 200, { userId: session.userId, expiresAt: session.expiresAt }, sessionCookie(session.sessionId));
  }

  const creator = await currentCreator(req);
  if (!creator) return send(res, 401, { error: "sign in first" });

  if (req.method === "POST" && url.pathname === "/assets") {
    const body = IngestBody.parse(await readJson(req));
    const jobs = library.ingest({
      asset_id: randomUUID(),
      owner_user_id: creator,
      title: body.title,
      source_height: body.sourceHeight,
      has_audio: body.hasAudio,
      duration_s: body.durationSeconds,
    });
    return send(res, 202, { assetId: jobs[0].asset_id, jobs });
  }

  if (req.method === "POST" && url.pathname === "/jobs/complete") {
    const body = CompleteBody.parse(await readJson(req));
    return send(res, library.complete(body.jobId) ? 200 : 404, { jobId: body.jobId });
  }

  if (req.method === "GET" && url.pathname.startsWith("/assets/")) {
    const delivery = library.delivery(url.pathname.slice("/assets/".length), creator);
    return delivery ? send(res, 200, delivery) : send(res, 404, { error: "unknown asset" });
  }

  return send(res, 404, { error: "no such route" });
}

const server = createServer((req, res) => {
  route(req, res).catch((err) => {
    if (err instanceof z.ZodError) return send(res, 400, { error: "invalid body", issues: err.issues });
    // A rejected signup attempt is the caller's answer, not a server fault.
    if (err instanceof InfraiError) return send(res, err.status >= 400 && err.status < 500 ? 403 : 502, { error: err.code });
    return send(res, 500, { error: "unexpected" });
  });
});

const port = Number(process.env.PORT ?? 8080);
server.listen(port, () => console.log(`studio api on http://localhost:${port}`));
