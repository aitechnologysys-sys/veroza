# Automation switch-off (December 2026)

**For:** the founders and any developer who touches posting, the API, the agent or
YouTube.
**Short version:** to pass Google's YouTube verification, we switched off every
feature that let software (rather than a person in the editor) read YouTube data,
publish, or download video. The code is still in the repository. Each feature
sits behind an environment flag that is **off unless its value is exactly
`true`**. Before you turn any of them back on, read [section 6](#6-the-youtube-rule--read-before-re-enabling-anything).

Line numbers below refer to branch `fix/disable-automation-surfaces` with the
webhook platform exclusion (section 3.4) applied on top of commit `610dd8a7`. They will drift as the code changes; the file paths and function
names are the stable reference.

---

## 1. Why we did this

### What Google asked for

Google is reviewing our use of YouTube API Services for Cloud project
**121358387338**. They held the review until four policy points were true. In
plain words:

| Policy | What it means for us |
|---|---|
| **III.I.15** | No API, connector, MCP server or outside agent may read YouTube data or act on YouTube through Postaryx. |
| **III.I.2** | Every YouTube upload must come from the user, in our editor, one at a time. Nothing may publish to YouTube on its own. |
| **III.C.3** | The user must clearly approve each action taken on their YouTube channel. No background or repeating actions. |
| **III.E.1** | We must not download, copy or store YouTube video content. |

Our audit of `main` (at `bbf63d33`) found seven features that broke one or more
of these. They are listed in section 2.

### What was decided

- Switch the features off **for every platform**, not just YouTube. That was
  simpler to prove and to test than per-platform exceptions.
- Enforce it **on the server**. Hiding the UI is not enough.
- **Do not delete code.** Each feature is behind a flag so it can return later,
  with a YouTube exclusion (section 6).

### Dates, branches and commits

| Item | Value |
|---|---|
| Work done | 15 December 2026 |
| Approved plan | `~/.claude-bracu/plans/crispy-cooking-naur.md` (outside the repo) |
| Deploy steps | `youtube-production-checklist.md`, section "Deploy: automation off" (outside the repo, next to `veroza/`) |
| veroza branch | `fix/disable-automation-surfaces` (pushed; PR, merge and deploy: TODO) |
| Landing branch | `fix/no-youtube-automation` in `landing-postaryx` (committed locally; push and publish: TODO) |
| Production deploy date | TODO |
| `pos_` grants revoked on | TODO (see section 3.3) |
| nginx block installed on | TODO (see section 3.2) |
| Reply sent to Google on | TODO |

veroza commits, oldest first:

| Commit | What |
|---|---|
| `27801ecc` | Flag helper, `.env.example` block, `docs/automation-feature-flags.md` |
| `e75cb7cc` | Public API: `/public/v1` and `/enterprise` mounted only with the flag |
| `0b28e72c` | MCP server and its widget routes only with the flag |
| `2ffccb8b` | Third-party OAuth provider and `pos_` tokens only with the flag |
| `66a4a8b7` | API key works, shows and rotates only while the public API or MCP is on |
| `c52e21f5` | In-app AI agent routes and `/public/agent` only with the flag |
| `97e8d607` | Outgoing webhooks and `/webhooks` only with the flag |
| `4e2ff83f` | Repeating posts only with the flag (write, calendar, workflows) |
| `e5aba7d1` | Clipping (YouTube video download) only with the flag |
| `9204440e` | Frontend: hide agent, webhooks, apps and repeat UI unless flags are on |
| `b2d13e2a` | Guard test: only the post editor can schedule or publish |
| `c6345e7d` | Test typing fix |
| `610dd8a7` | Postgres e2e test with flags off and on |

Landing commits (local, not yet pushed): `68682d8` (homepage), `f107d40`
(legal), `656d592` (docs).

---

## 2. Every automation feature we had (before)

### 2.1 Public API (and API keys, and `EnterpriseController`)

- **What it did:** a REST API at `/public/v1/*`. Scripts and tools such as n8n,
  Make or Zapier could list channels, upload media, create and schedule posts,
  change a post's status (draft to scheduled), change post settings, read
  analytics, start clipping, and call provider "triggers".
- **Who could use it:** anyone holding the workspace's API key (shown in
  Settings, "Agents / Dev" tab), or a third-party `pos_` OAuth token (2.3). Paid
  tiers with `public_api` in the plan.
- **Platforms:** all connected channels, YouTube included.
- **Also:** `EnterpriseController` (`/enterprise/*`) authenticates with the same
  API key. It can create users, return a channel-connect URL and delete
  channels. The `/enterprise/url` flow also sent the API key to a caller-supplied
  `webhookUrl` after a channel connected
  (`apps/backend/src/api/routes/no.auth.integrations.controller.ts:306-324`).
- **Why Google objects:** software, not a person in our editor, could upload to
  YouTube and read YouTube data (III.I.15, III.I.2).
- **Code:** `apps/backend/src/public-api/routes/v1/public.integrations.controller.ts`
  (create post `:146-230`, settings `:621-628`, status `:636-643`,
  integration trigger `:682`); auth in
  `apps/backend/src/services/auth/public.auth.middleware.ts:39-52`.

### 2.2 MCP server (and widgets, SSE/message transports, `.well-known` metadata)

- **What it did:** a Model Context Protocol server, so AI assistants (Claude,
  ChatGPT, others) could connect to a Postaryx workspace and use the agent's
  tools: list channels, schedule posts, change settings, delete posts, upload,
  generate media, clip videos.
- **Routes:** `/mcp`, `/mcp/:key`, `/mcp-oauth`, `/mcp-oauth-claude`,
  `/mcp-oauth-chatgpt`, `/mcp-oauth-dynamic`, `/sse/:key`, `/message/:key`, and
  OAuth discovery at `/.well-known/oauth-protected-resource`,
  `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration`
  and `/.well-known/openai-apps-challenge`. Widgets at `/media-widget` and
  `/clipping-widget`.
- **Who could use it:** anyone with the API key, or an MCP OAuth token.
- **Platforms:** all, YouTube included.
- **Why Google objects:** an outside agent could act on YouTube (III.I.15).
- **Code:** `libraries/nestjs-libraries/src/chat/start.mcp.ts` (`startMcp` at
  `:50`, auth at `:59-63`, `.well-known` at `:290-330`, `/mcp` at `:394`, key
  routes using `getOrgByApiKey` at `:457` and `:501`); tools in
  `libraries/nestjs-libraries/src/chat/tools/tool.list.ts`.

### 2.3 Third-party OAuth provider (OAuth apps, `pos_` tokens, approved apps)

- **What it did:** Postaryx acted as an OAuth provider. A developer registered an
  "OAuth app" (Settings, Apps). A user approved it at `/oauth/authorize`, and the
  app received a `pos_...` access token that worked on the public API and MCP.
  "Approved Apps" in Settings listed and revoked those grants. Dynamic client
  registration (`/oauth/register`) let MCP clients register themselves.
- **Who could use it:** any developer; any user who clicked "approve".
- **Platforms:** whatever the token's workspace had connected, YouTube included.
- **Why Google objects:** a third party gets standing access to YouTube data and
  actions (III.I.15).
- **Code:** controllers `OAuthController`, `OAuthAppController`,
  `ApprovedAppsController`, `OAuthAuthorizedController` (mounted in
  `apps/backend/src/api/api.module.ts:84-93`); token lookup
  `libraries/nestjs-libraries/src/database/prisma/oauth/oauth.service.ts:782`
  (`getOrgByOAuthToken`) and `:758` (`getSelfHostedByAccessToken`). Data in
  tables `OAuthApp`, `OAuthAuthorization`, `OAuthSelfHostedAuthorization`.

### 2.4 AI agent (`/agents`, `/copilot/agent`, `/public/agent`, and the agent's tools)

- **What it did:** a full AI chat at `/agents` in the app. Unlike the editor's
  writing helper, it ran the Mastra agent with tools that could **schedule
  posts**, change post settings, **delete posts**, upload, generate media and
  start clipping, without the user opening the editor. `/public/agent` let an
  outside caller with `AGENT_API_KEY` send text that the agent graph turned into
  entries in the "popular posts" library (`PopularPosts` table,
  `libraries/nestjs-libraries/src/agent/agent.graph.insert.service.ts:107`); it
  did not schedule or publish anything itself.
- **Who could use it:** any logged-in user (agent); anyone with `AGENT_API_KEY`
  (`/public/agent`, an outside agent feeding our content library).
- **Platforms:** all, YouTube included.
- **Why Google objects:** an AI agent could publish or delete on YouTube without
  the user approving each upload in the editor (III.I.15, III.I.2, III.C.3).
- **Code:** `apps/backend/src/api/routes/copilot.controller.ts` (`/agent` `:81`,
  `/:thread/list` `:140`, `/list` `:160`);
  `apps/backend/src/api/routes/public.controller.ts:60` (`/public/agent`);
  scheduling tool
  `libraries/nestjs-libraries/src/chat/tools/integration.schedule.post.ts:256`;
  settings tool `libraries/nestjs-libraries/src/chat/tools/post.settings.tool.ts:75`;
  delete tool `libraries/nestjs-libraries/src/chat/tools/delete.post.tool.ts`.

### 2.5 Outgoing webhooks

- **What it did:** after a post published, Postaryx POSTed the post (content,
  platform URL, channel) to URLs the user configured (Settings, Webhooks).
- **Who could use it:** paid tiers with `webhooks` in the plan
  (`user.tier.webhooks`).
- **Platforms:** all, YouTube included, so YouTube video URLs and metadata went
  to third-party endpoints.
- **Why Google objects:** YouTube data leaves Postaryx to an arbitrary third
  party (III.I.15).
- **Code:** `apps/orchestrator/src/activities/post.activity.ts:540`
  (`sendWebhooks`); payload from `getPostByForWebhookId`
  (`libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts:1191`);
  routes in `WebhookController`.

### 2.6 Repeat posts / "evergreen recycling" (`intervalInDays`)

- **What it did:** "Repeat Post Every" in the editor (day, week, month...). After
  each publish, the post's Temporal workflow started the next occurrence itself,
  with `postNow: true`, forever.
- **Who could use it:** any user.
- **Platforms:** all, YouTube included: the same video re-uploaded on a cycle.
- **Why Google objects:** uploads that the user did not approve one by one
  (III.I.2, III.C.3).
- **Code:** column `Post.intervalInDays`; saved in `posts.repository.ts:716`;
  calendar expansion `posts.repository.ts:252-283`; the repeat branch in all 12
  `apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.0.1.ts` ...
  `v1.1.2.ts` (for example `post.workflow.v1.1.2.ts:720`).

### 2.7 YouTube clipping / download

- **What it did:** paste a YouTube link; Postaryx downloaded the video through
  Oxylabs, found short highlights with AI, rendered clips and saved them as
  drafts.
- **Who could use it:** any user, through the agent, MCP, the public API, or the
  clipping routes.
- **Platforms:** source was **YouTube only**: the URL check at
  `libraries/nestjs-libraries/src/database/prisma/clipping/clipping.service.ts:151`
  accepts only `youtube.com` / `youtu.be`. Download at `:429` and `:677`
  (`via: 'oxylabs'`).
- **Why Google objects:** downloading YouTube content (III.E.1). It also made our
  privacy policy's "not an unofficial YouTube downloading service" untrue.

### 2.8 Landing site, pricing, docs and legal text

Before `fix/no-youtube-automation`, `landing-postaryx` advertised:

- Homepage cards "Auto-actions" ("auto-post, auto-like, and auto-comment") and
  "Webhooks & automations" ("wire Postaryx into n8n, Make or Zapier") in
  `lib/site.ts`; "human- and agent-driven" in
  `components/sections/ai-features.tsx`; "API, webhooks, Zapier and n8n" in the
  unrendered `components/features.tsx`.
- Pricing: "2 / 10 / 30 / Unlimited webhooks" and "Evergreen recycling".
- FAQ "Can I automate Postaryx?" answering "Yes. Webhooks..., RSS
  auto-posting..., plugs...".
- Meta description "...and automations".
- Docs: a published Webhooks page, "The agent" section, "Repeating a post",
  Approved Apps, RSS described as auto-publishing.
- Terms 1.21 "If the Service exposes an API, webhook, automation interface...",
  Terms 1.7 "APIs, automation hooks"; Privacy and Security mentioning "client
  secrets of applications registered against Postaryx"; Data Deletion
  mentioning "webhooks, approved apps".

---

## 3. What we switched off (after)

### 3.1 The flags

All flags are read by one helper,
`libraries/helpers/src/utils/feature.flags.ts` (names at `:21-28`,
`whenEnabled` at `:57`, client values at `:61`). A flag is on **only** when its
value is exactly the string `true`. Unset, `TRUE`, `1` or `yes` all mean off.
The frontend gets the values at request time from the server layouts
(`featureFlagsForClient()`, for example `apps/frontend/src/app/(app)/layout.tsx:122`)
through `VariableContextComponent`
(`libraries/react-shared-libraries/src/helpers/variable.context.tsx:40-102`,
default all off).

| Feature | Env flag | Default | Server-side enforcement | UI hidden | nginx rule (`postaryx-block-automation.conf`) |
|---|---|---|---|---|---|
| Public API + `/enterprise` | `POSTARYX_ENABLE_PUBLIC_API` | off | `public.api.module.ts:18` controllers and `:44` middleware via `whenEnabled`; `api.module.ts:120` `EnterpriseController` | "Agents / Dev" tab: `settings.component.tsx:103` and `:243` (also needs `SHOW_DEVELOPER_PORTAL` and tier `public_api`) | `^~ /api/public/v1/`, `^~ /api/enterprise/` |
| MCP server + widgets | `POSTARYX_ENABLE_MCP` | off | `main.ts:75-76` (`startMcp` only when on); widgets `api.module.ts:97`, `:161-167` | same "Agents / Dev" tab | `^~ /api/mcp`, `^~ /api/sse/`, `^~ /api/message/`, `^~ /api/.well-known/`, `^~ /api/media-widget`, `^~ /api/clipping` (also covers `/clipping-widget`) |
| API key | on if public API **or** MCP is on | off | `organization.service.ts:64-70` (`getOrgByApiKey` returns null); `users.controller.ts:116` (`publicApi: ''`), `:248-250` (rotate returns 404); `no.auth.integrations.controller.ts:309` (no key sent to `webhookUrl`) | key not shown | `= /api/user/api-key/rotate` |
| Third-party OAuth provider | `POSTARYX_ENABLE_OAUTH_APPS` | off | `api.module.ts:84-93` (four controllers); `oauth.service.ts:786` (`pos_` tokens resolve to nothing), `:759` (self-hosted relay) | Apps tab `settings.component.tsx:128`, `:252`; `/oauth/authorize` 404 `apps/frontend/src/app/(app)/oauth/authorize/page.tsx:12-13` | `^~ /api/oauth/`, `^~ /api/user/oauth-app`, `^~ /api/user/approved-apps`, `^~ /oauth/authorize` |
| AI agent | `POSTARYX_ENABLE_AI_AGENT` | off | `copilot.controller.ts:47` `requireAiAgent()` at `:88`, `:146`, `:163` (404); `public.controller.ts:64` | Agents menu `top.menu.tsx:63`; `/agents` 404 `apps/frontend/src/app/(app)/(site)/agents/layout.tsx:16-17` | `^~ /api/copilot/agent`, `= /api/copilot/list`, `~ ^/api/copilot/[^/]+/list$`, `= /api/public/agent`, `^~ /agents` → 302 `/launches` |
| Outgoing webhooks | `POSTARYX_ENABLE_WEBHOOKS` (+ `POSTARYX_WEBHOOKS_EXCLUDE`, 3.4) | off | `api.module.ts:77` (`WebhookController`); `post.activity.ts:544` (`sendWebhooks` returns before reading or sending); `:571-579` (excluded or unknown platform: nothing sent) | Webhooks tab `settings.component.tsx:113`, `:205`; excluded channels hidden in the picker `webhooks/webhooks.tsx:146`, `:166`, `:293` | none needed for sends (they leave from the server); routes are unmounted |
| Repeat posts | `POSTARYX_ENABLE_REPEAT_POSTS` | off | `posts.service.ts:1171-1172` (400 "Repeating posts are not available"); `posts.repository.ts:716` (interval never stored); `posts.repository.ts:252-259` (calendar shows a repeating post once); `post.activity.ts:92` (`reanchorInterval` returns no interval), `:131` (`isRepeatPostEnabled` activity); every `post.workflow.v1.*.ts` repeat branch guarded by `patched(REPEAT_POST_FLAG) && isRepeatPostEnabled()` (`v1.1.2.ts:720`; marker in `repeat.post.flag.ts`) | Repeat control `manage.modal.tsx:478`, `:728`, `:1132`, `:1290`, `:1350`; `add.edit.modal.tsx:200` | none (not reachable from outside) |
| Clipping | `POSTARYX_ENABLE_CLIPPING` | off | `api.module.ts:72` (`ClippingController`); `clipping.service.ts:184` (`startClipping` 404), `:403`, `:662`, `:778` (workflow steps stop with `ClippingStop`); `upload.factory.ts:64` (`clippingEnabled()` also gates the clipping tools, widget and ingest) | no UI outside the agent/MCP | `^~ /api/clipping` |

Frontend paths above are under `apps/frontend/src/components/` unless written in
full.

### 3.2 The nginx block (defence in depth, before and after the deploy)

File `/etc/nginx/snippets/postaryx-block-automation.conf` on the production
host, included in the **443** `server` block of
`/etc/nginx/sites-available/postaryx-app.conf` above `location /`:

```nginx
location ^~ /api/public/v1/      { return 404; }
location =  /api/public/agent    { return 404; }
location ^~ /api/mcp             { return 404; }   # /mcp, /mcp/<key>, /mcp-oauth*
location ^~ /api/sse/            { return 404; }
location ^~ /api/message/        { return 404; }
location ^~ /api/.well-known/    { return 404; }
location ^~ /api/oauth/          { return 404; }
location ^~ /api/user/oauth-app  { return 404; }
location ^~ /api/user/approved-apps { return 404; }
location =  /api/user/api-key/rotate { return 404; }
location ^~ /api/enterprise/     { return 404; }
location ^~ /api/copilot/agent   { return 404; }
location =  /api/copilot/list    { return 404; }
location ~  ^/api/copilot/[^/]+/list$ { return 404; }
location ^~ /api/clipping        { return 404; }   # also /api/clipping-widget
location ^~ /api/media-widget    { return 404; }
location ^~ /agents              { return 302 /launches; }
location ^~ /oauth/authorize     { return 404; }
```

Social login uses `/api/auth/oauth/*` and is **not** affected by
`^~ /api/oauth/`. Installed on: TODO.

### 3.3 What happened to existing data

| Data | What we did | Why |
|---|---|---|
| `pos_` grants (`OAuthAuthorization`) | **Revoked** at deploy, after a `pg_dump`. Date: TODO. | Tokens issued before the switch-off must not work even if a flag is turned on later. |
| OAuth apps (`OAuthApp`) | Kept. | Harmless without grants and without the flag. |
| Repeat intervals (`Post.intervalInDays`) | **Kept, dormant.** No data change. | The calendar shows such a post once; workflows skip the next occurrence. |
| Webhooks (`Webhooks` table) | **Kept in the database; sends off.** | Lets a future re-enable (for non-YouTube) restore users' settings. |
| Clipping jobs (`Clipping`) | Kept. Any job still running stops at its next step (`ClippingStop`). | No download happens after the flag is off. |
| API keys (`Organization.apiKey`) | Kept, not usable, not shown. | Re-enabling the flag makes them work again (see section 5). |

The revoke SQL, run once at deploy:

```sql
BEGIN;
UPDATE "OAuthAuthorization" SET "revokedAt" = now(), "accessToken" = NULL
WHERE "revokedAt" IS NULL;
COMMIT;
-- check: SELECT count(*) FROM "OAuthAuthorization" WHERE "revokedAt" IS NULL;  -- must be 0
```

### 3.4 Per-platform exclusion for webhooks (`POSTARYX_WEBHOOKS_EXCLUDE`)

Added after the switch-off so webhooks can come back for other platforms while
YouTube stays out.

- **What it is:** a comma-separated list of provider identifiers
  (`Integration.providerIdentifier`, for example `youtube,tiktok`).
  Case-insensitive; spaces are trimmed; blanks and repeats are ignored.
- **YouTube is not hard-coded.** Only what is written in the list is excluded.
  Production must keep `youtube` in it. `.env.example:388` sets
  `POSTARYX_WEBHOOKS_EXCLUDE=youtube`.
- **Parsing:** one shared helper,
  `libraries/helpers/src/utils/platform.exclusions.ts`
  (`parsePlatformList`, `excludedPlatforms`, `isPlatformExcluded`,
  `isWebhookExcludedPlatform`). Another feature gets its own list by adding a
  key to `PLATFORM_EXCLUSIONS` there.
- **Sending:** `sendWebhooks` (`apps/orchestrator/src/activities/post.activity.ts:571-579`)
  sends nothing when the published post is on an excluded platform. It also
  sends nothing when the post or its platform cannot be found: it fails closed.
- **Picker:** the webhook form hides channels on excluded platforms, including
  ones already saved on an existing webhook
  (`apps/frontend/src/components/webhooks/webhooks.tsx:146-166`, `:293`). The
  list reaches the browser as `features.webhooksExclude`
  (`featureFlagsForClient`, `feature.flags.ts:61`). Saved webhooks now return
  each channel's `providerIdentifier`
  (`libraries/nestjs-libraries/src/database/prisma/webhooks/webhooks.repository.ts:33`)
  so the form can tell.
- **Startup warning:** when `POSTARYX_ENABLE_WEBHOOKS="true"` and `youtube` is
  not in the list, the backend (`apps/backend/src/main.ts:81`) and the
  orchestrator (`apps/orchestrator/src/main.ts:24`) log, at every start:
  `Webhooks are enabled for YouTube – this breaks YouTube API policy III.I.15`
  (`automationPolicyWarnings` in `feature.flags.ts:82`).
- **Tests:** `libraries/helpers/src/utils/platform.exclusions.spec.ts` (parsing),
  `libraries/helpers/src/utils/feature.flags.spec.ts` (warning appears when
  youtube is missing, quiet otherwise),
  `apps/orchestrator/src/activities/post.activity.webhooks.spec.ts` (excluded
  platform sends nothing, others send, unknown or missing post sends nothing),
  and the guard test (section 6.3).


---

## 4. What still works, and why it is allowed

| Feature | What happens | Why it passes Google's rules |
|---|---|---|
| **Scheduling by the user** | `POST /posts` from the editor (`apps/backend/src/api/routes/posts.controller.ts:204-248`, creation method `WEB`) and moving a post on the calendar (`PUT /posts/:id/date`, `:296`). | The user writes, reviews and confirms each post in our editor. Scheduling a single upload for a time the user picked is the user's own action (III.I.2). |
| **Editor AI writing helper** | `/copilot/chat` (`copilot.controller.ts:59`) and `/copilot/credits` (`:128`). | It only fills the editor with suggested text. The user still edits and clicks publish. It has no publishing tools. |
| **RSS → drafts** | Each new feed item becomes a **draft** (`libraries/nestjs-libraries/src/database/prisma/autopost/autopost.service.ts:279`, `type: 'draft'`) at the channel's next free slot. | Drafts never publish. The user opens each one and publishes it (III.I.2, III.C.3). |
| **Post generator** | `POST /posts/generator/draft` → `generatePostsDraft` (`posts.service.ts:1468`, `type: 'draft'` at `:1511`). | Drafts only. |
| **Plugs** | Auto-repost and auto-plug comment, only on X, Bluesky, LinkedIn Page and Threads (`@Plug` in `x.provider.ts`, `bluesky.provider.ts`, `linkedin.page.provider.ts`, `threads.provider.ts` under `libraries/nestjs-libraries/src/integrations/social/`). | `youtube.provider.ts` has no plugs, so nothing likes, comments or reposts on YouTube. Google's rules cover YouTube only. |
| **Clipping results already saved** | Existing clip drafts stay (`clipping.service.ts:989`, `type: 'draft'`). | No new download happens. |

The guard test (`apps/backend/src/automation.guard.spec.ts`) checks this list:
it fails if any new code path can create, schedule or publish a post that is
not one of the above or behind a flag.

---

## 5. How to bring a feature back

**Read section 6 first.** For YouTube, re-enabling any of these as they are
today would break the policies in section 1.

### General steps (same for every flag)

1. **Set the variable.** In production the app container reads `.env.prod`
   through `env_file` (`docker-compose.yaml:43-44`). Add for example
   `POSTARYX_ENABLE_WEBHOOKS="true"` there. (For `pnpm dev`, use `.env`.)
2. **Recreate the container.** `env_file` is read only when the container is
   created, so `restart` is **not** enough:
   ```bash
   docker compose -p postaryx-prod up -d --force-recreate postaryx
   ```
   One container runs backend, frontend and orchestrator (pm2), so this covers
   all three.
3. **Remove the matching nginx lines** from
   `/etc/nginx/snippets/postaryx-block-automation.conf` (table in 3.1), then:
   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```
4. **Update the landing site** (`landing-postaryx`) before announcing anything.
   The YouTube statement in `lib/site.ts` (`youtubeStatement`), Privacy 8.7 and
   Terms 1.10.5 must stay true.
5. **Verify** with the curl and tests listed for the flag.

### 5.1 Public API (`POSTARYX_ENABLE_PUBLIC_API`)

- **nginx:** remove `/api/public/v1/` and `/api/enterprise/`; also
  `/api/user/api-key/rotate` (the key comes back with this flag).
- **UI that returns on its own:** the API key in `/user/self`; the "Agents / Dev"
  settings tab, **only if** `SHOW_DEVELOPER_PORTAL` is also on and the plan has
  `public_api`.
- **Manual work:** the YouTube exclusion (6.2). Published docs for the API
  (`content/docs/public-api/`) are not published on the landing site; to
  publish them, add the folder to `source.config.ts` and remove YouTube from
  `content/docs/public-api/providers/youtube.mdx` and examples.
- **Side effects:** existing API keys work again immediately. Consider rotating
  all keys first. `/enterprise/url` will again send the key to a
  `webhookUrl`.
- **Landing text to change:** Terms 1.21 ("does not currently offer a public
  API..."), the docs, pricing if it is a paid feature.
- **Verify:**
  ```bash
  curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: <key>" http://127.0.0.1:4007/api/public/v1/integrations   # 200
  npx jest -w 1 apps/backend/src/automation.flags.wiring.spec.ts libraries/nestjs-libraries/src/database/prisma/organizations/organization.api-key.spec.ts
  ```

### 5.2 MCP (`POSTARYX_ENABLE_MCP`)

- **nginx:** remove `/api/mcp`, `/api/sse/`, `/api/message/`, `/api/.well-known/`,
  `/api/media-widget`. Keep `/api/clipping` unless clipping is also returning.
- **UI:** same as 5.1 (the tab shows if public API **or** MCP is on).
- **Manual work:** the toolset exclusion (6.2). Today MCP loads the full tool
  list (`chat/tools/tool.list.ts`), including scheduling, settings and delete
  tools; they were never filtered, only unreachable.
- **Side effects:** API keys work again (MCP accepts them). `pos_` tokens still
  fail unless 5.3 is also on.
- **Landing text:** Terms 1.21, docs (`content/docs/mcp/` is unpublished).
- **Verify:** `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4007/api/.well-known/oauth-protected-resource` (not 404); connect an MCP client with a test workspace.

### 5.3 Third-party OAuth apps (`POSTARYX_ENABLE_OAUTH_APPS`)

- **nginx:** remove `/api/oauth/`, `/api/user/oauth-app`,
  `/api/user/approved-apps`, `/oauth/authorize`.
- **UI:** the Apps tab and `/oauth/authorize` return on their own.
- **Side effects:** **grants revoked at deploy do not come back.** Every user has
  to approve each app again. Tokens are only useful if 5.1 or 5.2 is also on.
- **Manual work:** the consent screen at `/oauth/authorize` must say the app
  gets no YouTube access, and token scopes must exclude YouTube (6.2).
- **Landing text:** Privacy (security measures list) and the Security page:
  "client secrets of applications registered against Postaryx" was removed
  from both; Data Deletion ("approved apps" was removed); Terms 1.21.
- **Verify:** `npx jest -w 1 libraries/nestjs-libraries/src/database/prisma/oauth/oauth.flag.spec.ts`; e2e (below).

### 5.4 AI agent (`POSTARYX_ENABLE_AI_AGENT`)

- **nginx:** remove the three `/api/copilot/...` lines, `/api/public/agent` and
  `/agents`.
- **UI:** the Agents menu item and `/agents` return on their own.
- **Manual work:** the toolset exclusion (6.2). `/public/agent` also needs
  `AGENT_API_KEY`; leave that unset unless needed.
- **Side effects:** old agent threads become visible again.
- **Landing text:** homepage AI section ("AI helps you draft text and
  images...") and FAQ; docs `composer/ai-and-imports.mdx` ("The agent" section
  was removed); `where-things-live.mdx` (Agent row was removed).
- **Verify:** `curl` a logged-in `POST /api/copilot/agent` (not 404); wiring spec.

### 5.5 Outgoing webhooks (`POSTARYX_ENABLE_WEBHOOKS`)

- **nginx:** nothing to remove (no rule; the route is unmounted in code).
- **UI:** the Webhooks tab returns for plans with `tier.webhooks`.
- **Before turning it on:** confirm `.env.prod` has
  `POSTARYX_WEBHOOKS_EXCLUDE=youtube` (plus any other platform whose terms
  forbid sharing its data). The YouTube exclusion is already built (3.4); it
  only works if the list says so.
- **After the recreate:** check the logs of both services. If you see
  `Webhooks are enabled for YouTube – this breaks YouTube API policy III.I.15`,
  turn the flag off again and fix the list:
  ```bash
  docker logs postaryx 2>&1 | grep -F 'III.I.15'   # must print nothing
  ```
- **Side effects:** **existing webhooks start firing again immediately** for the
  next published post on a non-excluded platform. A webhook set to "All
  integrations" keeps skipping excluded platforms. Consider telling users, or
  clearing old rows, first.
- **Landing text:** pricing (webhook counts were removed from all four plans in
  `lib/site.ts`); docs page `content/docs/general/automations/_webhooks.mdx`
  (rename without `_` and add back to `meta.json`); settings and
  where-things-live docs; Terms 1.21; Data Deletion "webhooks".
- **Verify:** `npx jest -w 1 apps/orchestrator/src/activities/post.activity.webhooks.spec.ts libraries/helpers/src/utils/platform.exclusions.spec.ts`; publish a non-YouTube test post to a request bin (it arrives) and a YouTube test post (nothing arrives); open Settings, Webhooks, and check no YouTube channel is offered.

### 5.6 Repeat posts (`POSTARYX_ENABLE_REPEAT_POSTS`)

- **nginx:** nothing.
- **UI:** the Repeat control returns in the editor (desktop and mobile).
- **Side effects:**
  - **Stopped chains do not resume.** A repeating post whose workflow skipped the
    next occurrence while the flag was off has no workflow waiting. Only posts
    saved or published after the flag is on will repeat.
  - Old dormant intervals reappear on the calendar as repeating, even though
    nothing will publish them. Decide whether to clear `intervalInDays` on those
    rows or re-save them.
- **Manual work:** refuse an interval on YouTube posts (6.2).
- **Landing text:** pricing ("Evergreen recycling" was removed from Pro); docs
  `composer/scheduling.mdx` ("Repeating a post" removed),
  `calendar/moving-posts.mdx` ("Recurring posts" removed),
  `composer/overview.mdx` (footer row).
- **Verify:**
  ```bash
  npx jest -w 1 apps/orchestrator/src/workflows/post-workflows/repeat.post.flag.spec.ts apps/orchestrator/src/activities/post.activity.repeat.spec.ts libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.repeat.spec.ts
  ```
  Never remove the `patched(REPEAT_POST_FLAG)` calls: running workflows depend
  on them to replay.

### 5.7 Clipping (`POSTARYX_ENABLE_CLIPPING`)

- **Do not re-enable as it is.** The source is YouTube only
  (`clipping.service.ts:151`) and it downloads the video. That is exactly what
  III.E.1 forbids. It can only return after the source is changed to uploads or
  non-YouTube platforms whose terms allow it.
- **nginx:** remove `/api/clipping`.
- **UI:** none outside the agent/MCP.
- **Landing text:** Privacy 8.7 still says Postaryx is not a YouTube downloading
  service; that must stay true.
- **Verify:** `npx jest -w 1 libraries/nestjs-libraries/src/database/prisma/clipping/clipping.flag.spec.ts`.

### Tests that cover all flags

```bash
npx jest -w 1 libraries/helpers/src/utils/feature.flags.spec.ts apps/backend/src/automation.flags.wiring.spec.ts apps/backend/src/automation.guard.spec.ts
# Against a throwaway Postgres with the schema pushed:
DB_E2E_DATABASE_URL=postgresql://.../yt_e2e_tmp npx jest -w 1 automation.flags.e2e
```

---

## 6. The YouTube rule — read before re-enabling anything

**Any feature that comes back must exclude YouTube completely.** That means:

- No API, MCP, agent, OAuth-app or webhook access to YouTube data or actions.
- Every YouTube upload is created, reviewed and published by the user in the
  editor, one at a time. No repeats, no agent-created posts, no API-created
  posts.
- No downloading of YouTube content, ever.

Re-enabling a feature without its YouTube exclusion risks losing Google
verification, and with it every YouTube connection our users have. Our public
statement (homepage `#youtube`, Privacy 8.7, Terms 1.10.5, and the FAQ) promises
exactly this. Do not change that text unless the product changes with it.

### 6.1 How to recognise YouTube

A channel is YouTube when `Integration.providerIdentifier === 'youtube'`
(`libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts:65`).
Use the shared exclusion helper,
`libraries/helpers/src/utils/platform.exclusions.ts`, rather than comparing
strings in each place: add a key for the feature to `PLATFORM_EXCLUSIONS` (for
example `publicApi: 'POSTARYX_PUBLIC_API_EXCLUDE'`), check it with
`isPlatformExcluded`, put `youtube` in the new variable in `.env.example` and
`.env.prod`, and extend `automationPolicyWarnings` in `feature.flags.ts` so the
service warns at startup when the feature is on and `youtube` is missing.
Webhooks (3.4) are the worked example.

### 6.2 Where to add the exclusion

| Feature | Where | What to do |
|---|---|---|
| Public API | `public.integrations.controller.ts`: `GET /integrations` (`:320`), `POST /posts` (`:146`), `PUT /posts/:id/settings` (`:621`), `PUT /posts/:id/status` (`:636`), `/integration-trigger/:id` (`:682`), analytics and upload routes | Leave YouTube channels out of lists; reject with 403 any request that names a YouTube integration or a post on one. Check the stored post's integration, not only the request body. |
| MCP and agent | `libraries/nestjs-libraries/src/chat/load.tools.service.ts:33-34` (tool filtering) and each tool in `chat/tools/` | `integration.list.tool.ts`: drop YouTube channels. `integration.schedule.post.ts` (`:182-256`), `post.settings.tool.ts`, `delete.post.tool.ts`, `integration.trigger.tool.ts`, `posts.list.tool.ts`: refuse YouTube integrations and posts. Better still: give the agent draft-only scheduling (save as `type: 'draft'`). Leave clipping tools out (`upload.factory.ts:60-64`). |
| `/public/agent` | `public.controller.ts:60-74` → `AgentGraphInsertService` | It only writes to the popular-posts library. Keep it that way: it must never read YouTube data or create posts for a YouTube channel. |
| OAuth apps | `oauth.service.ts` (token issue and `getOrgByOAuthToken` at `:782`) and `/oauth/authorize` | Tokens only reach the public API and MCP, so the exclusions above protect YouTube. Add "no YouTube access" to the consent screen. |
| Webhooks | **Done** (3.4): `post.activity.ts:571-579` and `webhooks/webhooks.tsx` | Keep `youtube` in `POSTARYX_WEBHOOKS_EXCLUDE`. Nothing else to build. |
| Repeat posts | `posts.service.ts:1171` (`createPost`) and `post.activity.ts` (`reanchorInterval`, `isRepeatPostEnabled`) | Reject `inter` when any post in the request targets YouTube; in the workflow, skip the repeat when the post is YouTube. Hide the Repeat control when a YouTube channel is selected (`manage.modal.tsx`). |
| Clipping | `clipping.service.ts:151` | YouTube sources must never be accepted. See 5.7. |

### 6.3 The guard test

`apps/backend/src/automation.guard.spec.ts` lists every call that can create,
schedule or publish a post (`ALLOWED`, `:33`). It fails when one is added,
removed or moved. If your change adds a caller:

1. Decide which kind it is: a user action in the editor, a drafts-only caller,
   or a flag-gated caller (and then also YouTube-excluded).
2. Add it to `ALLOWED` with a written `why`. Never widen the regex or delete an
   assertion to make it pass.
3. Run it: `npx jest -w 1 apps/backend/src/automation.guard.spec.ts`.

It also holds the webhook exclusion in place (`describe('webhook platform
exclusion ...')`, `:134`): `sendWebhooks` must check the flag, then the
exclusion, before any `fetch`; it must be the only place a webhook is sent;
`.env.example` must list `youtube` in `POSTARYX_WEBHOOKS_EXCLUDE`; both services
must log the startup warning; and the webhook picker must filter excluded
platforms.

Add a test for each YouTube exclusion: with the flag on, a YouTube request is
refused and a non-YouTube one works.

---

## 7. Rollback

| What | How |
|---|---|
| **Whole veroza change** | Redeploy the previous image tag: set `POSTARYX_IMAGE_TAG=<previous>` and `docker compose -p postaryx-prod up -d postaryx`. Safe for Temporal: old code ignores the `repeat-post-flag` markers. Note: this brings every automation back, for YouTube too. Keep the nginx block in place if you do this. |
| **One feature** | Set its flag to `true` in `.env.prod`, recreate the container (section 5). Do the YouTube exclusion first. |
| **The nginx block** | Remove the `include snippets/postaryx-block-automation.conf;` line, then `sudo nginx -t && sudo systemctl reload nginx`. Keep it in place after the deploy as defence in depth. |
| **Landing site** | Vercel instant rollback to the previous deployment, or `git revert` the three commits on `landing-postaryx` and redeploy. |
| **Revoked `pos_` grants** | Not reversible without restoring the `pg_dump` taken before the revoke. Restoring would also roll back all other data, so in practice users re-approve apps. |
| **Stopped repeat chains** | Not reversible. They do not resume when the flag returns. |

---

## 8. Checklist: before re-enabling a feature

- [ ] I have read section 6 and the feature excludes YouTube in every path in 6.2.
- [ ] The feature's `*_EXCLUDE` variable lists `youtube` in `.env.prod`, and the startup logs show no `III.I.15` warning.
- [ ] There is a test showing YouTube is refused with the flag on, and the guard test passes.
- [ ] Any new publish/schedule caller is in `ALLOWED` with a written reason.
- [ ] `tsc` (backend, orchestrator, frontend) and `npx jest -w 1` pass.
- [ ] The flag is set to exactly `true` in `.env.prod`, and the container was recreated (not just restarted).
- [ ] Only the matching nginx lines were removed; `nginx -t` passed before reload.
- [ ] Landing text (homepage, pricing, docs, Terms 1.21, Privacy, Data Deletion) is updated, and the YouTube statement is still true.
- [ ] Side effects handled: users told to re-approve apps / old webhooks reviewed / dormant repeat intervals decided / API keys rotated.
- [ ] Verified on production with curl (route answers) and in the app (UI appears).
- [ ] The date and commit are recorded in section 1 of this document.
