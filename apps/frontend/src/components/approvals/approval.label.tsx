'use client';

import { FC, ReactNode } from 'react';
import clsx from 'clsx';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { PostApprovalStatus, State } from '@prisma/client';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { isHeldBack } from '@gitroom/frontend/components/approvals/approval.history';

dayjs.extend(utc);

export interface PostWithApproval {
  id: string;
  state: State;
  publishDate: string | Date;
  approval?: { status: PostApprovalStatus } | null;
}

const heldBack = ({ state, approval }: PostWithApproval) =>
  !!approval && isHeldBack({ state, status: approval.status });

type Label = 'waiting' | 'no-answer' | 'changes' | 'approved' | 'missed';

export const getApprovalLabel = (post: PostWithApproval): Label | null => {
  if (post.state === 'PUBLISHED') {
    return null;
  }
  // Any other failure has nothing to do with the client
  if (post.state === 'ERROR' && !heldBack(post)) {
    return null;
  }
  switch (post.approval?.status) {
    case 'SAVING':
    case 'WAITING':
      return dayjs.utc(post.publishDate).isAfter(dayjs())
        ? 'waiting'
        : 'no-answer';
    case 'CHANGES':
      return 'changes';
    case 'APPROVED':
      return 'approved';
    case 'MISSED':
      return 'missed';
    default:
      return null;
  }
};

const icon = (path: ReactNode) => (
  <svg
    aria-hidden="true"
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="shrink-0"
  >
    {path}
  </svg>
);

const clock = icon(<path d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" />);
const warning = icon(
  <path d="M12 9v4M12 17h.01M10.3 4 2.6 17.5A2 2 0 0 0 4.300 20.500h15.400a2 2 0 0 0 1.700-3L13.700 4a2 2 0 0 0-3.400 0z" />
);

const LOOKS: Record<Label, { icon: ReactNode; color: string }> = {
  waiting: { icon: clock, color: 'bg-warnText text-newBgColorInner' },
  'no-answer': { icon: warning, color: 'bg-warnSoft text-warnText' },
  missed: { icon: warning, color: 'bg-accentSoft text-accentText' },
  changes: {
    icon: icon(
      <path d="M21 12a8 8 0 0 1-8 8H4l2.300-3A8 8 0 1 1 21 12z" />
    ),
    color: 'bg-accentSoft text-accentText',
  },
  approved: {
    icon: icon(<path d="m5 12.500 4.500 4.500L19 7.500" />),
    color: 'bg-okSoft text-okText',
  },
};

export const ApprovalLabel: FC<{
  post: PostWithApproval;
  // For the narrow cards of the week and month: only "Waiting" has room for its icon
  compact?: boolean;
  onClick?: () => void;
}> = ({ post, compact, onClick }) => {
  const t = useT();
  const label = getApprovalLabel(post);
  if (!label) {
    return null;
  }

  const [text, meaning] = {
    waiting: [
      t('approval_label_waiting', 'Waiting'),
      t('approval_tip_waiting', 'Waiting for your client to approve'),
    ],
    'no-answer': [
      t('approval_label_no_answer', 'No answer'),
      t('approval_tip_no_answer', 'Your client did not answer in time'),
    ],
    changes: [
      t('approval_label_changes', 'Changes'),
      t('approval_tip_changes', 'Your client asked for changes'),
    ],
    approved: [
      t('approval_label_approved', 'Approved'),
      t('approval_tip_approved', 'Your client approved this post'),
    ],
    missed: [
      t('approval_label_missed', 'Missed'),
      t('approval_tip_missed', 'Approved too late: pick a new time'),
    ],
  }[label];

  return (
    <button
      type="button"
      data-tooltip-id="tooltip"
      data-tooltip-content={meaning}
      onClick={(e) => {
        // The card behind it opens the editor
        e.stopPropagation();
        onClick?.();
      }}
      className={clsx(
        'max-w-full inline-flex items-center gap-[4px] rounded-[6px] py-[3px] text-[12px] leading-[14px] font-[600] text-start cursor-pointer hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-btnPrimary',
        compact ? 'px-[4px]' : 'px-[6px]',
        LOOKS[label].color,
        // Its time has passed
        (label === 'missed' || label === 'no-answer') &&
          'ring-1 ring-inset ring-current'
      )}
    >
      {(!compact || label === 'waiting') && LOOKS[label].icon}
      <span className="truncate">{text}</span>
    </button>
  );
};
