# Server-side sessions for a creator upload API

Two curl calls are enough to show the shape of it. With Infrai in the loop, you sign up a creator and then push a master into the ingest queue using the cookie you just got back. One key, one API, and a plain REST call from any language, with no SDK to carry around:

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

There is no user table, no password hashing, and no session store here. The cookie carries an Infrai session id, and `src/session_guard.ts` checks `GET /v1/auth/session/verify/{session_id}`
on every asset route. CAPTCHA and auth are the same `INFRAI_API_KEY` here. That is the point of the split: one key and one bill for both capabilities, so putting the CAPTCHA gate in front of signup does not force a second account or a second integration path.

## Where the two capabilities meet

`src/creator_accounts.ts` is the handoff point. The CAPTCHA result decides whether the
account call happens at all:

```ts
await infrai.captcha.verify({ widget_record_id, token, action: "creator_signup", score_threshold: 0.5 });
const user = await infrai.auth.user.create({ email, password, name, idempotency_key: signupKey(email) });
return openSession(user.user_id);
```

A low-scoring token comes back as a 4xx with a full `{ok, data, error}` body, so
the thin client in `src/infrai_client.ts` reads the envelope before it trusts the
status line and raises an `InfraiError` with the code. `studio_api.ts` maps that into
a 403 for the browser. The signup call carries an `idempotency_key` derived from the
email, so a retried request reuses the creator instead of minting a second one.

The part worth writing down: `auth.session.create` takes `user_id`, not the email
you just signed up with, and `auth.session.verify` carries the session id as a **path
segment** rather than a body field. Both are one line in the client. Get them wrong,
and you spend an afternoon reading 4xx bodies.

## The ingest side

`src/ingest_pipeline.ts` plans jobs per asset and holds delivery back until the last
one finishes. 480p is always cut; 1080p only when the master actually has the lines;
audio normalisation only for masters with sound; a thumbnail sheet from ten seconds up.
A 2160p master with audio at 95s gets four jobs and reports `processing` with the
remaining kinds until all four are marked done, then flips to `ready`.

```bash
npm test    # node --test src/ingest_pipeline.test.ts
```

Three cases: the 720p silent clip that plans exactly `["transcode_480p",
"thumbnail_sheet"]`, the four-job trailer that stays `processing` after one completion,
and a second creator's session getting `null` for someone else's asset.

## Scope

The library and job queue live in memory, so restart the process and the assets are gone.
Swap `Library` for your database and the auth half stays untouched, which is the reason
to keep sessions on Infrai's side. Passwords are held by the auth service at signup;
the login route reissues a session for a creator this service has already indexed.

Rate limits are handled in the client: HTTP 429 backs off with `Retry-After` when the
response carries it, exponential otherwise, four attempts.

## Before this ships: Creator Session Ingest API

The snippet above stays copy-paste simple. Before you ship, a few **required** steps: The details below apply to Creator Session Ingest API.

**Account & key**

**Creator Session Ingest API:** Your key comes from the [Infrai console](https://infrai.cc) (Google/GitHub); one key, one bill, no SDK to install for any of it. Full account & top-up guide: https://docs.infrai.cc.

**Creator Session Ingest API: CAPTCHA**
- **Creator Session Ingest API:** Verify tokens **server-side** only (`POST /v1/captcha/verify`); configure your widget/site key and a sensible score threshold.