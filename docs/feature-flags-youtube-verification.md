# Feature flags for YouTube verification

Written 15 Dec 2026. Feature folder: `postaryx/features/youtube-automation-off/` (issue #45).

Google won't verify our YouTube scopes while anything other than the user in the
post editor can read YouTube data or act on YouTube (YouTube API Services Developer
Policies III.I.2, III.I.15, III.C.3). Five features could, so each sits behind an env
flag that is **off unless set to the literal `"true"`**. Production leaves all five
unset.

| Flag | Off means | Where it's read |
|---|---|---|
| `PUBLIC_API_ENABLED` | No public API (`/public/v1`), no MCP server, no OAuth provider for outside apps (`/oauth/*`, Approved Apps, OAuth apps), no Enterprise API, no Swagger at `/docs`, no API key in `/user/self`, `/user/api-key/rotate` answers 404, no HubSpot connector card, no Apps tab | `apps/backend/src/api/feature.controllers.ts`, `start.mcp.ts`, `load.swagger.ts`, `users.controller.ts`, `oauth.service.ts` (`hubspotInstallUrl`), `settings.component.tsx` |
| `AI_AGENT_ENABLED` | `/copilot/agent`, `/copilot/list`, `/copilot/:thread/list` answer 404; no Agent menu entry; `/agents` redirects to `/launches`; no "AI copilots" plan line. The editor's AI writing help (`/copilot/chat`, `/copilot/credits`) stays | `copilot.controller.ts`, `top.menu.tsx`, `agents/layout.tsx`, `first.billing.component.tsx` |
| `WEBHOOKS_ENABLED` | `/webhooks` routes unmounted, `sendWebhooks` sends nothing, no Webhooks tab | `feature.controllers.ts`, `post.activity.ts`, `settings.component.tsx` |
| `REPEAT_POSTS_ENABLED` | New and edited posts get no repeat interval; a repeat chain stops at its next repeat (plugs still run); no virtual repeats on the calendar; the streak counts only real publishes; no Repeat control in the editor | `posts.service.ts`, `post.workflow.v1.1.2.ts` + `v1.0.5.ts` (`repeatPostsAllowed` behind `patched('repeat-posts-flag')`), `posts.repository.ts`, `organization.repository.ts`, `manage.modal.tsx`, `calendar.tsx` |
| `CLIPPING_ENABLED` | Stays off for good: clipping downloads YouTube videos, which YouTube's terms forbid. `UploadFactory.clippingEnabled()` is false even with every RunPod key; `/clipping` and `/clipping-widget` unmounted; no clipping plan lines or usage row | `upload.factory.ts`, `feature.controllers.ts`, billing components |
| `YOUTUBE_TREND_ENABLED` | Analytics shows YouTube's own numbers only, without our rise or fall against the days before. It is a number we calculate, and policy III.E.4.h wants permission or a clear note for that. **Before turning it on:** settle it with the Google review, and add a visible note beside it ("Calculated by Postaryx, not a YouTube metric") | `analytics.trend.ts` |

Plugs (X, LinkedIn, Bluesky, Threads) and RSS Auto Post stay on: YouTube has no plug
(`youtube.no-automation.spec.ts`), RSS only creates drafts and never for YouTube
(`autopost.drafts.spec.ts`), and the AI draft generator skips YouTube too.
The editor's writing help neither reads YouTube channels nor selects one
(`pick.platform.copilot.spec.tsx`).

## How "off" works

- **Routes:** a switched-off controller is left out of its module, and so is the
  middleware bound to it. Nest binds middleware by path even when the controller isn't
  mounted, so binding it would answer 401 where the route should not exist. Routes
  inside a controller that stays mounted use `@RequireFeature(isX)` (404).
  `apps/backend/src/api/mounted-controllers.spec.ts` pins what is mounted with the
  defaults and with every flag on, and every route reachable without a session.
- **Workflows:** Temporal workflow code can't read env, so the post workflow asks the
  `repeatPostsAllowed` activity. The check sits behind `patched('repeat-posts-flag')`,
  so histories recorded before it replay unchanged. No new workflow version.
- **Publish gate:** every workflow version publishes through `postSocialBody` in
  `post.activity.ts`, which refuses, before the provider is called:
  a YouTube post whose `creationMethod` is `API`, `CLI` or `MCP` (whatever the
  flags), and a repeat (a post with `intervalInDays` that is no longer `QUEUE`)
  while repeats are off. This covers posts queued before the deploy and repeat
  chains on workflow versions that never ask `repeatPostsAllowed`. The post ends
  in `ERROR` with the reason. It's a deny-list because an edit keeps the creation
  method and RSS drafts (`AUTOPOST`) are scheduled by the user; a YouTube post an
  API client made can only be published by creating it again in the editor.
  `post.activity.publish-gate.spec.ts` pins it.
- **Frontend:** the three server layouts pass `enabledFeatures()` into the variable
  context; components read `useFeatures()` (all off when nothing is passed).
- Flags are read when the backend starts (module lists) or per call (guards,
  activities). Changing one needs a restart of the container.

## Divergence from upstream

Upstream Postiz has none of these flags; its only related switch is `MCP_ONLY`, which
does the opposite. Under `MCP_ONLY` the public API's key check is no longer bound
either, so those calls answer 404 instead of 401.

## Rollback caveat

Rolling the orchestrator back to an image without this change is safe for new
workflows, but a running workflow that already recorded the `repeat-posts-flag`
marker fails replay on the old code. Its remaining plugs then stall. Roll forward
instead, or terminate those workflows by hand.

## At deploy

The publish gate refuses what is already queued, so nothing has to be cancelled.
Before the deploy, count what it will refuse, to know who to tell:

```sql
SELECT p."creationMethod", (p."intervalInDays" IS NOT NULL) AS repeats, count(*)
FROM "Post" p JOIN "Integration" i ON i.id = p."integrationId"
WHERE p."deletedAt" IS NULL AND p."parentPostId" IS NULL
  AND (p."intervalInDays" IS NOT NULL
       OR (i."providerIdentifier" = 'youtube'
           AND p."creationMethod" IN ('API', 'CLI', 'MCP') AND p.state = 'QUEUE'))
GROUP BY 1, 2;
```

A YouTube upload already past `postSocialPending` when the orchestrator restarts
finishes; there is no way to stop it half-uploaded.

## Turning a feature back on

Not by flipping a flag alone: YouTube is never available to these features,
approval or not. Each feature first needs a server-side "never YouTube" check,
then its flag can go on for the other platforms. Clipping stays off.

- **Repeat posts:** before setting `REPEAT_POSTS_ENABLED=true`, clear
  `intervalInDays` on the chains the gate stopped, or the calendar and streak show
  repeats that never run.
- **Public API:** before setting `PUBLIC_API_ENABLED=true`, rotate every
  organization's API key and revoke outstanding OAuth tokens, so a key or token
  issued before the switch-off doesn't come back to life.
- Restart the container after changing any flag, then check that the feature's
  routes answer again (they're listed per flag in `apps/backend/src/api/feature.controllers.ts`
  and pinned in `mounted-controllers.spec.ts`).
