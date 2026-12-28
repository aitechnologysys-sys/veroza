import { createHash } from 'crypto';
import { BadRequestException } from '@nestjs/common';
import { PostApprovalStatus, State } from '@prisma/client';
import {
  postContentPlainText,
  sanitizePostContent,
} from '@gitroom/helpers/utils/sanitize.post.content';

export type SaveType = 'draft' | 'schedule' | 'now' | 'update';

export interface PostPart {
  content?: string;
  image?: { id?: string; path?: string }[];
}

export interface SavePlan {
  saveAs: SaveType;
  // The content is new to the client: raise the version and ask with this status
  ask?: 'WAITING' | 'NOT_ASKED';
  // The content is the same, only the status moves
  status?: PostApprovalStatus;
  turnOff?: boolean;
}

export const PICK_A_NEW_TIME =
  'The time of this post already passed. Pick a new time to schedule it.';

// The settings a reader of the published post sees next to its text. The client
// page shows them too, so nobody approves a title they never saw.
const SHOWN_SETTINGS = [
  'title',
  'subtitle',
  'article_title',
  'subject',
  'url',
  'link',
  'callToActionUrl',
  'carousel_name',
  'eventTitle',
  'eventStartDate',
  'eventStartTime',
  'eventEndDate',
  'eventEndTime',
  'offerCouponCode',
  'offerRedeemUrl',
  'offerTerms',
];

export const shownSettings = (
  settings: Record<string, any> | undefined
): string[] => {
  const communities = Array.isArray(settings?.subreddit)
    ? settings.subreddit.map((s: any) => s?.value)
    : [];
  return [settings, ...communities]
    .flatMap((source) => SHOWN_SETTINGS.map((key) => source?.[key]))
    .filter((value): value is string => typeof value === 'string' && !!value);
};

const readable = (content: string) => {
  const html = sanitizePostContent(content || '');
  // Paragraphs would run together in the plain text
  const text = postContentPlainText(
    html.replace(/<\/p>|<br\s*\/?>/g, (end) => `\n${end}`)
  ).trim();
  const links = [...html.matchAll(/(?:href|src)="([^"]*)"/g)].map((m) => m[1]);
  return { text, links };
};

// What the client approves. Leaves out what changes without a real edit: the
// markup around the text, refreshed media paths, tags, dates, other settings.
export const contentFingerprint = (
  parts: PostPart[],
  settings: Record<string, any> | undefined
) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        parts.map((part) => ({
          ...readable(part.content || ''),
          media: (part.image || []).map((media) => media.id || media.path),
        })),
        shownSettings(settings),
      ])
    )
    .digest('hex');

const isOutOrDue = (post: { state: State; publishDate: Date }, now: Date) =>
  post.state === 'PUBLISHED' ||
  (post.state === 'QUEUE' && post.publishDate <= now);

// Decides how a save goes through when a client's yes may be needed.
export const planSave = ({
  type,
  needsApproval,
  repeats,
  approval,
  current,
  fingerprint,
  date,
  now,
}: {
  type: SaveType;
  // undefined: an old browser tab or another caller, keep what is there
  needsApproval?: boolean;
  repeats?: boolean;
  approval?: { status: PostApprovalStatus; fingerprint: string } | null;
  current?: { state: State; publishDate: Date } | null;
  fingerprint: string;
  date: Date;
  now: Date;
}): SavePlan => {
  const active = approval && approval.status !== 'OFF' ? approval : null;

  // Taking a live post back to draft would let it go out a second time
  if (type === 'update' && current && isOutOrDue(current, now)) {
    // Overdue but not out yet: it may still be picked up with the new text
    if (
      active &&
      current.state === 'QUEUE' &&
      active.fingerprint !== fingerprint
    ) {
      throw new BadRequestException(PICK_A_NEW_TIME);
    }
    return { saveAs: type };
  }

  if (!(needsApproval ?? !!active)) {
    return { saveAs: type, ...(active ? { turnOff: true } : {}) };
  }

  // Later repeats would publish edits the client never saw
  if (repeats) {
    throw new BadRequestException(
      'A repeating post cannot wait for client approval. Turn off the repeat or the approval.'
    );
  }

  if (type === 'now') {
    throw new BadRequestException(
      'This post needs client approval, so it cannot be posted right away. Schedule it instead.'
    );
  }

  if (
    !active ||
    active.status === 'SAVING' ||
    active.fingerprint !== fingerprint
  ) {
    const alreadyAsked = !!active && active.status !== 'NOT_ASKED';
    return {
      saveAs: 'draft',
      ask: type === 'schedule' || alreadyAsked ? 'WAITING' : 'NOT_ASKED',
    };
  }

  const approved = active.status === 'APPROVED' || active.status === 'MISSED';
  if (type === 'schedule') {
    if (!approved) {
      // Writing the state of a post that is a draft already could undo an
      // approval that arrives during this save
      return {
        saveAs: current?.state === 'DRAFT' ? 'update' : 'draft',
        status: 'WAITING',
      };
    }
    if (date <= now) {
      throw new BadRequestException(PICK_A_NEW_TIME);
    }
    return { saveAs: 'schedule', status: 'APPROVED' };
  }

  if (approved) {
    // A row that is still to be created would start out scheduled, and a post
    // that is live already would go out again
    return { saveAs: type === 'update' && !current ? 'draft' : type };
  }
  // The post is a draft already. Leaving its state alone keeps an approval that
  // arrives during this save. A row that is still to be created has no state to
  // leave alone, and would start out scheduled.
  return { saveAs: current ? 'update' : 'draft' };
};
