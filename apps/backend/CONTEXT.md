# Logdash Backend — Credentials & Access

The backend (`apps/backend`, NestJS) is the thing reachable at `https://api.logdash.io`.
This glossary exists because there are **three distinct credentials** that all get
casually called "the API key" — and conflating them has already caused one security
hole. Keep them separate in speech and in code.

## Language

### Credentials

**Personal API Key** (prefix `ldp_`):
A user-owned, named, revocable credential that acts **as that user**. It is scoped
(what kinds of data it can touch) and access-restricted (which clusters/projects it
can reach), but can never exceed what the owning user can do *right now*. This is the
credential the `ld` CLI and the future MCP server present. New in this work order.
_Avoid_: "the API key", "token", "personal token".

**Ingest Key** (new prefix `ldi_`; legacy keys have no prefix):
A **write-only** credential embedded in client SDKs and sent on every log/metric write, via the HTTP header `project-api-key`.
It identifies a domain or a project, never a person, and must **never** grant account-level access.
It comes in two kinds.
The **domain key** is one per domain (`GET /clusters/:clusterId/ingest-key`), and the `app` field of each log and metric picks the app; an app name that is new to the domain becomes a project on its first write, up to the plan's project limit.
The **service key** is one per project, the original kind, and ignores `app`.
A Personal API Key can fetch the domain key only with `clusters:write`, because an ingest key lets its holder write data.
Mongo holds a SHA-256 `valueHash`, which every lookup uses, and an AES-256-GCM `encryptedValue`, which only serves to show the key again.
The encryption key comes from `PERSONAL_API_KEY_HMAC_SECRET`: without that secret ingest still works, but no existing key can be shown.
_Avoid_: "the API key", "project key" (it's the *ingest* key specifically).

**Session Token** (JWT):
A 7-day bearer token minted at login (GitHub/Google). Carries the user `id` and a session
id (`sid`), and implies full access to everything that user owns. Used by the web app.
Renewal keeps the `sid`, so `POST /auth/logout` revokes every token of that session.
A successful account claim revokes the anonymous session that was sent and starts a new one.
_Avoid_: "auth token", "bearer" (all three are bearers).

### Authorization concepts

**Scope**:
What *kind* of resource a Personal API Key may touch, and at what level
(`none` / `read` / `write` / `delete`, where each level includes the ones below it and
no resource can go above its `MAX_GRANT`). Enforced **only** for Personal API Keys;
Session Tokens are implicitly all-access. Example: `logs:read`, `monitors:delete`.

**Access restriction**:
*Which* clusters or projects a Personal API Key may reach. Only ever **narrows** the
owner's live membership — never grants. If the owner loses membership, the key loses
that reach the same instant.

**Reach** (of a Personal API Key):
The live intersection: `owner's current membership ∩ key's scope ∩ key's access
restriction`. Recomputed on every request — nothing is pinned at creation time.

### Product surfaces

**Overview** (REST noun; the CLI verb is `status`):
A cheap, aggregated *verdict* — "is my stuff OK right now?" — over a time window (default 1h):
error counts, monitor up/down, and whether data is still flowing (last log/metric received).
A verdict, not a row dump. Exposed at `GET /overview`, `GET /clusters/:clusterId/overview`,
`GET /projects/:projectId/overview`. The `ld` CLI maps bare `ld` and `ld status` onto it.
_Avoid_: "tldr" (jargon; collides with the tldr-pages tool), "dashboard", "summary".

**CLI authorization** (the `ld login` flow):
A device-authorization handoff that mints a [[#credentials|Personal API Key]] for the CLI
without a localhost callback. Two codes, never conflated: the **device code** is the
high-entropy secret the CLI holds and polls with (the only thing that can retrieve the key);
the **user code** is the short, glanceable handle carried in the magic link and shown in both
the terminal and the consent modal so the human can confirm they match. Approval happens in
the browser (session-authenticated) via the auto-opened consent modal. See ADR-0003.
_Avoid_: "OAuth flow" (no token exchange / consent-grant protocol), "callback flow".

## Example dialogue

> **Dev:** A customer's ingest key leaked from their mobile app. Blast radius?
> **Domain:** Just *writes* — into that one project for a service key, or into any app of
> that domain for a domain key, which can also add apps up to the plan's limit.
> An **Ingest Key** can't read anything and can't touch the account. That's the whole
> point of keeping it separate from a **Personal API Key**.
>
> **Dev:** And if someone leaks their `ldp_` key?
> **Domain:** That's worse — it acts *as them*, across their **reach**. But they revoke
> it from the dashboard and it's dead within seconds. And if it was a scoped CLI key,
> the leak is bounded to, say, read-only logs on one cluster — not their whole account.
