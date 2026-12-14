# Automation and third-party access flags

Postaryx keeps the upstream Postiz code for its public API, MCP server, OAuth
provider, AI agent, webhooks, repeating posts and clipping, but switches each
of them off unless an env variable turns it on. This is a deliberate divergence
from upstream.

## Why

Google's YouTube API Services review (project 121358387338) asked whether any
API, webhook, connector or outside AI agent can reach YouTube, and whether the
user approves every YouTube upload. The Developer Policies forbid:

- an API service that gives third parties access to YouTube data or actions
  (III.I.15);
- acting without the user's prior, specific and express consent (III.I.2), or
  taking final control over what is published away from the user (III.C.3);
- downloading YouTube audiovisual content (III.E.1).

These features are off for **every** platform, not only YouTube. Turning one on
again needs a YouTube exclusion first, and the landing site and privacy policy
must still be true afterwards. The site says, in its homepage section `#youtube`
and in Privacy 8.7: "YouTube is never automated. Postaryx offers no API,
webhook, connector or AI agent access to YouTube data or actions. Every YouTube
upload is created, reviewed and published by you in the Postaryx editor.
Postaryx never likes, comments or reposts on YouTube."

## The flags

Each is read by `libraries/helpers/src/utils/feature.flags.ts`. A flag is on
only when its variable is the literal string `true`; unset, empty or anything
else is off. Never read these variables directly: import the helper.

| Variable | What it turns on | Where it is enforced when off |
|---|---|---|
| `POSTARYX_ENABLE_PUBLIC_API` | `/public/v1/*`, `/enterprise/*` (API-key routes) | Controllers not mounted (`public.api.module.ts`, `api.module.ts`) |
| `POSTARYX_ENABLE_MCP` | `/mcp`, `/mcp/:key`, `/mcp-oauth*`, `/sse/:id`, `/message/:id`, the MCP `/.well-known/*` documents, `/media-widget`, `/clipping-widget` | `startMcp` returns before registering anything (`main.ts`); widget controllers not mounted |
| `POSTARYX_ENABLE_OAUTH_APPS` | `/oauth/*` (register, authorize, token, userinfo), `/user/oauth-app*`, `/user/approved-apps*`, `pos_` tokens | Controllers not mounted; `pos_` tokens rejected by the public-API middleware and the MCP auth; `/oauth/authorize` page 404s; Settings hides the Apps tab |
| `POSTARYX_ENABLE_AI_AGENT` | `/copilot/agent`, `/copilot/list`, `/copilot/:thread/list`, `/public/agent`, the `/agents` pages | Routes return 404; Agents menu item hidden; `/agents` pages 404 |
| `POSTARYX_ENABLE_WEBHOOKS` | `/webhooks/*`, the webhook sent after a post publishes | Controller not mounted; `sendWebhooks` activity returns without sending; Settings hides the Webhooks tab |
| `POSTARYX_ENABLE_REPEAT_POSTS` | Posts with `intervalInDays` | Saving a repeat interval is rejected (400); post workflows do not start the next occurrence (`patched('repeat-post-flag')` + the `isRepeatPostEnabled` activity); the calendar shows only the original post; the composer hides Repeat |
| `POSTARYX_ENABLE_CLIPPING` | `/clipping/*`, the clipping tools, the clipping workflow | Controller not mounted; `ClippingService.startClipping` throws; tools not offered; the workflow stops at its first step |

### Per-platform exclusions

A feature that is on still skips the platforms in its exclusion list. The lists
are parsed by one helper, `libraries/helpers/src/utils/platform.exclusions.ts`:
comma-separated provider identifiers (`Integration.providerIdentifier`),
case-insensitive, spaces trimmed. Nothing is excluded unless it is written in
the list; YouTube is not hard-coded.

| Variable | Feature | Effect |
|---|---|---|
| `POSTARYX_WEBHOOKS_EXCLUDE` | Outgoing webhooks | `sendWebhooks` sends nothing for a post on a listed platform (or whose platform is unknown); the webhook channel picker hides those channels. Production value: `youtube`. |

If `POSTARYX_ENABLE_WEBHOOKS="true"` and `youtube` is not in
`POSTARYX_WEBHOOKS_EXCLUDE`, the backend and the orchestrator log at every start:
`Webhooks are enabled for YouTube – this breaks YouTube API policy III.I.15`.

The organization API key is only returned by `/user/self`, and can only be
rotated, while the public API or MCP is on. Tools that create, change or delete
posts are left out of the agent and MCP toolsets unless the agent or MCP is on.

Still on, because none of them can publish without the user:

- `/copilot/chat`: the writing helper inside the post editor. It can only fill
  the editor.
- RSS autopost: creates drafts only (`autopost.service.ts`).
- `/posts/generator`: creates drafts only.
- Plugs: X, Bluesky, LinkedIn Page and Threads only (auto-repost and
  auto-reply). YouTube has no plug, and Postaryx's YouTube scopes cannot like
  or comment.

A test, `apps/backend/src/automation.guard.spec.ts`, fails if any new code path
can create, schedule or publish a post without being in its allowlist.

## Turning one on

Set the variable to `true` in the production `.env` and restart the container.
The data behind each feature was kept, so it comes back as it was, with two
exceptions:

- Repeat chains that were stopped while the flag was off do not resume. Only
  posts saved afterwards repeat.
- Third-party OAuth grants revoked at the deploy that introduced these flags
  stay revoked; apps have to be authorized again.

Before turning any of these on, add the YouTube exclusion, update the landing
site and privacy policy, and check the YouTube verification answers still hold.

## Rolling back

Redeploying an image from before these flags brings every feature back at
once. The workflow change is replay-safe in both directions: old code ignores
the `repeat-post-flag` marker.
