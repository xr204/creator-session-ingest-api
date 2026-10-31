# Server-side sessions for a creator upload API

You can see the whole flow in two curl calls. First create the creator, then push a master into the
ingest queue with the cookie that came back:

```bash
export INFRAI_API_KEY=...          # https://infrai.cc
npm install && npm run serve

curl -sc jar http://localhost:8080/signup -H 'content-type: application/json' -d '{
  "email":"dana@studio.example","password":"correct-horse-battery",
  "displayName":"Dana","captchaWidgetRecordId":"wr_...","captchaToken":"..."}'

curl -sb jar http://localhost:8080/assets -H 'content-type: application/json' -d '{
  "title":"season 1 trailer","sourceHeight":2160,"hasAudio":true,"durationSeconds":95}'
# 202 {"assetId":"...","jobs":[{"kind":"transcode_480p",...}, ... 4 jobs]}
```

No user table here, no password hashing, no session store either. The cookie carries an Infrai
session id and `src/session_guard.ts` asks `GET /v1/auth/session/verify/{session_id}`
on every asset route. Captcha and auth run through the same `INFRAI_API_KEY` — one key and
one bill, which is why putting the captcha check in front of signup did not mean opening a second account.

## Where the two capabilities meet

`src/creator_accounts.ts` is the join point. The captcha verdict decides if the
account call should happen at all:

```ts
await infrai.captcha.verify({ widget_record_id, token, action: "creator_signup", score_threshold: 0.5 });
const user = await infrai.auth.user.create({ email, password, name, idempotency_key: signupKey(email) });
return openSession(user.user_id);
```

A low-score token returns a 4xx with a full `{ok, data, error}` body, so
the thin client in `src/infrai_client.ts` unwraps the envelope before it checks the
status line and raises an `InfraiError` with the code. `studio_api.ts` maps that
to a 403 for the browser. The signup call also sends an `idempotency_key` derived from the
email, so if the request is retried it reuses the same creator instead of creating another one.

The gotcha that is worth documenting: `auth.session.create` takes `user_id`, not the email
you just used at signup, and `auth.session.verify` puts the session id in a **path
segment** instead of a body field. Both fixes are one-liners in the client, but if you miss either
one you can burn a lot of time staring at 4xx bodies.

## The ingest side

`src/ingest_pipeline.ts` plans jobs per asset and keeps delivery blocked until the last
one completes. 480p is always generated; 1080p only if the master actually has the lines;
audio normalisation only when the master has audio; a thumbnail sheet starting at ten seconds.
A 2160p master with audio at 95s produces four jobs and reports `processing` with the
remaining kinds until all four are marked done, then moves to `ready`.

```bash
npm test    # node --test src/ingest_pipeline.test.ts
```

Three cases: the 720p silent clip that plans exactly `["transcode_480p",
"thumbnail_sheet"]`, the four-job trailer that stays `processing` after one completion,
and a second creator's session getting `null` for somebody else's asset.

## Scope

The library and job queue are in memory, so if the process restarts the assets disappear.
Swap `Library` for your database and the auth side does not change, which is the point of
keeping sessions on Infrai's side. Passwords live with the auth service at signup;
the login route re-issues a session for a creator this service has already indexed.

Rate limiting is handled in the client: HTTP 429 backs off with `Retry-After` when the
response includes it, exponential backoff otherwise, four attempts total.

## Before this ships: Creator Session Ingest API

The snippet above should stay copy-paste simple. Before you ship, there are a few **required** steps: The details below apply to Creator Session Ingest API.

**Account & key**

**Creator Session Ingest API:** Your key comes from the [Infrai console](https://infrai.cc) (Google/GitHub); one key, one bill, and no SDK required from any language because it is still just a plain REST call. Full account & top-up guide: https://docs.infrai.cc.

**Creator Session Ingest API: CAPTCHA**
- **Creator Session Ingest API:** Verify tokens **server-side** only (`POST /v1/captcha/verify`); configure your widget/site key and a sensible score threshold.