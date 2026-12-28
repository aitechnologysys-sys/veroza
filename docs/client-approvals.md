# Client approvals

A post can wait for a client. With "Needs client approval" switched on, a scheduled
post stays off the schedule until the client approves it on its preview link
(`/p/<post id>?token=<token>`), without an account. This is ours, upstream Postiz has no approvals.

Plans: Team, Pro and Ultimate (`client_approvals` in `pricing.ts`), and everyone when
billing is off. A post that already waits keeps its approval after a downgrade.

## The one idea

**A waiting post is an ordinary `DRAFT`** with a `PostApproval` row next to it. Drafts
have never been published, so the publishing workflows, the calendar and the public API
did not have to learn a new state. Approving turns the draft into `QUEUE` and starts the
usual workflow. If the app is rolled back, waiting posts are just drafts.

| `PostApproval.status` | Meaning | `Post.state` |
|---|---|---|
| `NOT_ASKED` | Switched on, but saved as a draft | `DRAFT` |
| `SAVING` | A new version is being written. Only exists inside the transaction of a save, so nobody sees it, except on posts an older version left behind | unchanged until the save is done |
| `WAITING` | The client has to answer. Past its time, the calendar says "No answer" | `DRAFT` |
| `CHANGES` | The client asked for changes | `DRAFT` |
| `APPROVED` | Goes out at its time | `QUEUE`, or `DRAFT` when the team saved it as a draft |
| `MISSED` | Approved after its time. Never posted late: the team picks a new time | `DRAFT` |
| `OFF` | Switched off; the history stays | unchanged |

The first four are "held". `PostApprovalEvent` is the history: who, when, which version,
their note, and a copy of the text and media at that moment. The client types their own
name, so it is a record, not proof of identity.

## Rules

- **The link.** `PostApproval.token` is the secret part of the client's link. Without it
  `/p/<post id>` is a plain preview with comments, so it can go to a colleague for
  feedback. The token stays the same for every version. A signed-in teammate who opens
  the page from the app (`?share=true`) sees the approval too, but can't answer for the
  client; "Share with a client" copies the link with the token. A plain link to a post that
  waits says that it only shows the post. Tracking scripts report the address of a page, so they
  don't load on `/p/` (`skip.on.preview.tsx`), and neither does Sentry in the browser; wrap
  a new one in it too. Sentry on the servers removes the token from errors and traces
  (`redactSentryUrls`), which goes by the name `token`: keep that name. The access logs of
  nginx do contain the whole address.
- **All or nothing.** A save that asks the client again, or switches approval off, writes
  the post and its approval in one transaction (`PostApprovalService.save`). If it fails
  or the server restarts halfway, the old text, approval and publish run all stay. The
  approval is locked before the post, in the same order as a decision; keep it that way,
  or the two can block each other.
- **Names.** The client sees "The team" instead of the name of a teammate.
- **Another channel.** A yes counts for the channel it was given for.
- **No repeats.** A repeating post cannot wait for approval: later repeats would publish
  edits the client never saw.
- **Versions.** `contentFingerprint` covers the text, links, media and the settings a
  client can see (title, link and similar). A save that changes it makes a new version,
  and the client has to look again. Tags, time, bold and other
  formatting, and image descriptions are not part of it.
- **Moving** an approved post keeps the approval and adds a line to the history.
- **Changing their mind.** A client can ask for changes until the scheduled time.
- **First answer wins.** `decide` only writes when the version and status are still the
  ones the client saw; everyone else gets a 409 and is shown the current post.
- **Live posts** are never touched by an approval. Taking one back to draft could
  publish it twice.
- **Several channels** in one post are separate posts, each with its own link and answer.
- **"Post now"** is refused while the switch is on.

## What keeps an unapproved post from going out

1. `planSave` (`post.approval.rules.ts`) saves a held post as a draft, whatever was asked.
2. `beforeSchedule` and `beforeMove` (`post.approval.service.ts`) cover the ways that
   skip a save: dragging on the calendar and the status route of the public API.
3. `post.activity.ts` reads the approval once more right before publishing and refuses
   a held post. The team gets the usual "could not publish" message.

If number 3 ever refuses a post, the post is in `ERROR`: the calendar still shows the
approval label, and the client reads that the post did not go out.

`startWorkflow` goes by the state in the database, not by what its caller saw, and checks
it again after the start. Two answers at the same moment can reach it in either order.

A new way to schedule or move posts has to go through 1 or 2. Number 3 is a safety net:
it stops the post, but the team only finds out at publishing time.

## Where it lives

| Part | Where |
|---|---|
| Rules, service, tables | `libraries/nestjs-libraries/src/database/prisma/posts/post.approval.*` |
| Client routes | `GET /public/posts/:id`, `GET` and `POST /public/posts/:id/approval` in `public.controller.ts` |
| Team routes | `GET` and `POST /posts/:id/approval` in `posts.controller.ts` |
| Screens | `apps/frontend/src/components/approvals/` and `(preview)/p/[id]/page.tsx` |
| SQL | `docs/migrations/2026-12-25-post-approvals.sql` and `2026-12-27-post-approval-token.sql`, before the image |

The public preview returns a fixed list of fields (`getPublicPreview`). Add to it only
what anyone with the link may see.

## Needs reCAPTCHA in production

A client, also one signed in to an organization of their own, can only answer (or comment) when `RECAPTCHA_SITE_KEY` and
`RECAPTCHA_SECRET_KEY` are set; without them the answer is refused. The team can still
use "Mark as approved" for a yes that came some other way.

## Related change: Resend only sends from production

`email.service.ts` uses Resend only when `FRONTEND_URL` is `https://app.postaryx.com`.
Any other copy sends nothing through Resend, even with the real key set, and logs
`EMAIL IS OFF` when it starts. New accounts then skip email verification.
`EMAIL_SENDING_ENABLED` overrules the address: set it to `true` before the production
address ever changes.

## Known limits

- One link per post. A link for all posts of a client comes later.
- No message to the team when the time passes without an answer; the calendar shows it.
- Changing one of these does not ask the client again, and the client page does not show
  them: who may see the video and "made for kids" (YouTube), privacy (TikTok), the board
  (Pinterest), the post type (Instagram), alt texts and thumbnails.
- The calendar's list shows a post nobody answered for 30 days after its time, Today for
  60 days.
- "Needs you" on Today also shows a post in `ERROR` that still waits for the client or
  needs changes, and one left in `SAVING` by an old save. The client can't answer those:
  scheduling the post again asks them again.
- Today does not list `NOT_ASKED` posts; they only show as a draft in "This week".
  Repeating posts with an approval (from before they were refused) are not listed either.
- The client picker on Today starts at "All clients" on every visit, and does not follow
  the calendar's client filter.
- A link cannot be replaced by a new one yet.
- Cover images (video thumbnail, article cover on X, main image on Dev.to, Hashnode and
  WordPress) are not on the client page, and changing one does not ask the client again.
- In a post for several channels, a refusal can come after earlier channels were saved.
