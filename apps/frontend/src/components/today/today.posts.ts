import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { Integration, Post, PostApprovalStatus } from '@prisma/client';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';
import { isHeldBack } from '@gitroom/frontend/components/approvals/approval.history';
import { getApprovalLabel } from '@gitroom/frontend/components/approvals/approval.label';

dayjs.extend(isoWeek);

export type TodayPost = Post & {
  integration: Integration;
  approval?: {
    status: PostApprovalStatus;
    version?: number;
    token?: string | null;
    note?: string | null;
  } | null;
};

export const STATUSES = [
  'approved',
  'scheduled',
  'waiting',
  'changes',
  'draft',
  'published',
  'error',
] as const;
export type Status = (typeof STATUSES)[number];

export const postDate = (post: TodayPost): dayjs.Dayjs =>
  fromUtc(post.publishDate);

// The client can't answer these: the team has to save the post again
export const getProblem = ({
  state,
  approval,
}: TodayPost): 'not-out' | 'not-saved' | null => {
  if (!approval || state === 'PUBLISHED') {
    return null;
  }
  if (isHeldBack({ state, status: approval.status })) {
    return 'not-out';
  }
  return approval.status === 'SAVING' ? 'not-saved' : null;
};

export const postStatus = (post: TodayPost): Status => {
  if (getProblem(post)) {
    return 'changes';
  }
  const label = getApprovalLabel(post);
  if (label === 'approved' || label === 'waiting') {
    return label;
  }
  if (label) {
    return 'changes';
  }
  return (
    {
      QUEUE: 'scheduled',
      DRAFT: 'draft',
      PUBLISHED: 'published',
      ERROR: 'error',
    } as const
  )[post.state];
};

const byDate = (a: TodayPost, b: TodayPost) =>
  postDate(a).valueOf() - postDate(b).valueOf();

// posts: this week and the days after it. needsClient: everything a client
// has to answer or asked to change, and what got stuck on the way there, also
// from before this week.
export const sortToday = (
  posts: TodayPost[],
  needsClient: TodayPost[],
  now: dayjs.Dayjs
) => {
  const sorted = [...posts].sort(byDate);
  const asked = [...needsClient].sort(byDate);
  const monday = now.startOf('isoWeek');

  return {
    waiting: asked.filter((p) => postStatus(p) === 'waiting'),
    changes: asked.filter((p) => postStatus(p) === 'changes'),
    today: sorted.filter(
      (p) =>
        p.state !== 'DRAFT' &&
        !getProblem(p) &&
        postDate(p).isSame(now, 'day')
    ),
    week: Array.from({ length: 7 }, (_, i) => {
      const day = monday.add(i, 'day');
      return {
        day,
        isToday: day.isSame(now, 'day'),
        statuses: sorted
          .filter((p) => postDate(p).isSame(day, 'day'))
          .map(postStatus),
      };
    }),
    next: sorted.filter(
      (p) =>
        p.state === 'QUEUE' &&
        ['scheduled', 'approved'].includes(postStatus(p)) &&
        postDate(p).isAfter(now.endOf('day'))
    ),
  };
};
