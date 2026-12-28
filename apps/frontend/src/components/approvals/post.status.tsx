'use client';

import { FC } from 'react';
import clsx from 'clsx';
import { State } from '@prisma/client';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  ApprovalLabel,
  getApprovalLabel,
  PostWithApproval,
} from '@gitroom/frontend/components/approvals/approval.label';

const LOOKS: Record<State, string> = {
  QUEUE: 'border-glassLine text-newTextColor',
  DRAFT: 'border-dashed border-glassMuted text-glassMuted',
  PUBLISHED: 'border-transparent bg-glassCard text-glassMuted',
  ERROR: 'border-transparent bg-red-600 text-white',
};

// The one word that says where a post stands: what the client said when they
// were asked, else the state of the post itself.
export const PostStatus: FC<{
  post: PostWithApproval & { error?: string | null };
  compact?: boolean;
  onApproval?: () => void;
}> = ({ post, compact, onApproval }) => {
  const t = useT();
  if (getApprovalLabel(post)) {
    return <ApprovalLabel post={post} compact={compact} onClick={onApproval} />;
  }

  const text = {
    QUEUE: t('scheduled', 'Scheduled'),
    DRAFT: t('draft', 'Draft'),
    PUBLISHED: t('published', 'Published'),
    ERROR: t('error', 'Error'),
  }[post.state];

  return (
    <span
      {...(post.state === 'ERROR' && {
        'data-tooltip-id': 'tooltip',
        'data-tooltip-class-name': '!max-w-[400px] break-words',
        'data-tooltip-content':
          post.error || 'An error occurred while publishing this post',
      })}
      className={clsx(
        'max-w-full truncate rounded-full border py-[2px] text-[12px] leading-[14px] font-[500]',
        compact ? 'px-[6px]' : 'px-[8px]',
        LOOKS[post.state]
      )}
    >
      {text}
    </span>
  );
};
