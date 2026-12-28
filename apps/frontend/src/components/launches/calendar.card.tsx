'use client';

import React, { FC, memo, ReactNode, useCallback } from 'react';
import clsx from 'clsx';
import dayjs from 'dayjs';
import { useDrag } from 'react-dnd';
import { Integration, Post, State, Tags } from '@prisma/client';
import {
  getApprovalLabel,
  PostWithApproval,
} from '@gitroom/frontend/components/approvals/approval.label';
import { PostStatus } from '@gitroom/frontend/components/approvals/post.status';
import { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { CreationMethodBadge } from '@gitroom/frontend/components/launches/creation.method.badge';
import { isUSCitizen } from '@gitroom/frontend/components/launches/helpers/isuscitizen.utils';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';
import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';
import {
  useFeatures,
  useVariables,
} from '@gitroom/react/helpers/variable.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

const Action: FC<{
  label: string;
  onClick: () => void;
  children: ReactNode;
}> = ({ label, onClick, children }) => (
  <button
    type="button"
    aria-label={label}
    onClick={onClick}
    className="p-[3px] rounded-full hover:bg-btnPrimary hover:text-white focus-visible:bg-btnPrimary focus-visible:text-white"
  >
    {children}
  </button>
);

export const CalendarItem: FC<{
  date: dayjs.Dayjs;
  isBeforeNow: boolean;
  editPost: () => void;
  duplicatePost: () => void;
  copyDebugJson?: () => void;
  deletePost: () => void;
  statistics: () => void;
  missingRelease?: () => void;
  openPost: () => void;
  openApproval: () => void;
  integrations: Integrations[];
  state: State;
  display: 'day' | 'week' | 'month';
  showTime?: boolean;
  post: Post & {
    integration: Integration;
    approval?: PostWithApproval['approval'];
    picture?: string | null;
    tags: {
      tag: Tags;
    }[];
  };
}> = memo((props) => {
  const t = useT();
  const {
    editPost,
    statistics,
    duplicatePost,
    copyDebugJson,
    post,
    date,
    isBeforeNow,
    state,
    display,
    deletePost,
    showTime,
    missingRelease,
    openPost,
    openApproval,
  } = props;
  const approvalLabel = getApprovalLabel(post);
  const { disableXAnalytics } = useVariables();
  const { repeatPosts } = useFeatures();
  const user = useUser();
  const showCreationMethodBadge =
    user?.impersonate &&
    post.creationMethod &&
    post.creationMethod !== 'UNKNOWN';
  const preview = useCallback(() => {
    window.open(`/p/` + post.id + '?share=true', '_blank');
  }, [post]);
  const [{ opacity }, dragRef] = useDrag(
    () => ({
      type: 'post',
      item: {
        id: post.id,
        interval: !!post.intervalInDays,
        date,
      },
      collect: (monitor) => ({
        opacity: monitor.isDragging() ? 0 : 1,
      }),
    }),
    []
  );
  const hasLink =
    (state === 'PUBLISHED' || state === 'ERROR') &&
    // a repeat's link points at its first copy, so it's hidden while repeats run
    !(repeatPosts && post.intervalInDays) &&
    post.releaseURL?.startsWith('http');
  const hasStatistics =
    post.releaseId &&
    !(post.integration.providerIdentifier === 'x' && disableXAnalytics);
  const isWide = display === 'day';
  const isMonth = display === 'month';

  return (
    <div
      // @ts-ignore
      ref={dragRef}
      className={clsx(
        'group relative w-full rounded-[14px] bg-glassCard text-newTextColor text-start',
        state === 'ERROR' && 'ring-1 ring-red-500'
      )}
      style={{
        opacity,
      }}
    >
      {showCreationMethodBadge && (
        <div className="absolute -bottom-[4px] -right-[4px] z-10">
          <CreationMethodBadge
            creationMethod={post.creationMethod}
            ringColor="var(--new-bgColor)"
          />
        </div>
      )}
      <div
        onClick={editPost}
        className={clsx(
          'cursor-pointer w-full overflow-hidden rounded-[14px]',
          isWide
            ? 'flex items-center gap-[12px] p-[12px]'
            : 'flex flex-col gap-[6px] p-[8px]',
          isMonth && 'mobile:p-[4px] mobile:items-center',
          // a post that waits for someone stays readable after its time
          isBeforeNow && !approvalLabel && '!grayscale'
        )}
      >
        {post.picture && !isMonth && (
          <img
            src={post.picture}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className={clsx(
              'object-cover',
              isWide
                ? 'order-last w-[48px] h-[48px] rounded-[10px]'
                : '-mt-[8px] -mx-[8px] w-[calc(100%+16px)] max-w-none h-[56px]'
            )}
          />
        )}
        <div className="flex items-center gap-[8px] min-w-0">
          <div className="relative shrink-0">
            <img
              className="w-[22px] h-[22px] rounded-full object-cover"
              src={post.integration.picture! || '/no-picture.jpg'}
              alt=""
              draggable={false}
            />
            <img
              className="w-[12px] h-[12px] rounded-full absolute -bottom-[2px] -end-[3px]"
              src={`/icons/platforms/${post.integration?.providerIdentifier}.png`}
              alt=""
              draggable={false}
            />
          </div>
          <div className={clsx('min-w-0 flex', isMonth && 'mobile:hidden')}>
            <PostStatus
              post={post}
              compact={!isWide}
              onApproval={openApproval}
            />
          </div>
        </div>
        <div
          className={clsx(
            'min-w-0 flex flex-col gap-[4px]',
            isWide && 'flex-1',
            isMonth && 'mobile:hidden'
          )}
        >
          {/* The keyboard's way in. Not a <button>: Firefox can't drag a card by one */}
          <div
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                editPost();
              }
            }}
            className={clsx(
              'break-words',
              isWide
                ? 'line-clamp-1 text-[14px] leading-[20px]'
                : 'text-[13px] leading-[18px]',
              !isWide && (isMonth ? 'line-clamp-1' : 'line-clamp-2')
            )}
          >
            {/* Approved, but nobody scheduled it */}
            {approvalLabel === 'approved' &&
              state === 'DRAFT' &&
              t('draft', 'Draft') + ': '}
            {stripHtmlValidation('none', post.content, false, true, false) ||
              t('no_content', 'no content')}
          </div>
          {!!post.tags.length && (
            <div className="flex items-center gap-[6px] text-[12px] leading-[16px] text-glassMuted">
              <span
                className="w-[8px] h-[8px] shrink-0 rounded-full"
                style={{ backgroundColor: post.tags[0].tag.color }}
              />
              <span className="truncate">
                {post.tags.map((p) => p.tag.name).join(', ')}
              </span>
            </div>
          )}
        </div>
        {showTime && (
          <div className="text-glassMuted text-[13px] whitespace-nowrap">
            {fromUtc(post.publishDate).format(
              isUSCitizen() ? 'hh:mm A' : 'HH:mm'
            )}
          </div>
        )}
      </div>
      {/* at the bottom: the client's answer above it stays clickable */}
      <div
        className={clsx(
          'absolute z-[17] bottom-[6px] end-[6px] max-w-[calc(100%-12px)] hidden group-hover:flex group-focus-within:flex flex-wrap justify-end p-[2px] rounded-[14px] bg-glassOn text-glassOnText',
          // it would cover the whole card, where a tap opens the post
          isMonth && 'mobile:!hidden'
        )}
      >
        {copyDebugJson && (
          <Action
            label={t('copy_debug_json', 'Copy Debug JSON')}
            onClick={copyDebugJson}
          >
            <CopyDebug />
          </Action>
        )}
        {hasLink && (
          <Action label={t('open_post', 'Open Post')} onClick={openPost}>
            <OpenPost />
          </Action>
        )}
        {hasStatistics && (post.releaseId !== 'missing' || missingRelease) && (
          <Action
            label={t('post_statistics', 'Post Statistics')}
            onClick={
              post.releaseId === 'missing' ? missingRelease! : statistics
            }
          >
            <Statistics />
          </Action>
        )}
        <Action label={t('preview_post', 'Preview Post')} onClick={preview}>
          <Preview />
        </Action>
        <Action
          label={t('duplicate_post', 'Duplicate Post')}
          onClick={duplicatePost}
        >
          <Duplicate />
        </Action>
        <Action label={t('delete_post', 'Delete Post')} onClick={deletePost}>
          <DeletePost />
        </Action>
      </div>
    </div>
  );
});

const CopyDebug = () => {
  const t = useT();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      data-tooltip-id="tooltip"
      data-tooltip-content={t('copy_debug_json', 'Copy Debug JSON')}
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
};
const Duplicate = () => {
  const t = useT();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="15"
      height="15"
      viewBox="0 0 32 32"
      fill="none"
      data-tooltip-id="tooltip"
      data-tooltip-content={t('duplicate_post', 'Duplicate Post')}
    >
      <path
        d="M27 5H9C8.46957 5 7.96086 5.21071 7.58579 5.58579C7.21071 5.96086 7 6.46957 7 7V9H5C4.46957 9 3.96086 9.21071 3.58579 9.58579C3.21071 9.96086 3 10.4696 3 11V25C3 25.5304 3.21071 26.0391 3.58579 26.4142C3.96086 26.7893 4.46957 27 5 27H23C23.5304 27 24.0391 26.7893 24.4142 26.4142C24.7893 26.0391 25 25.5304 25 25V23H27C27.5304 23 28.0391 22.7893 28.4142 22.4142C28.7893 22.0391 29 21.5304 29 21V7C29 6.46957 28.7893 5.96086 28.4142 5.58579C28.0391 5.21071 27.5304 5 27 5ZM23 11V13H5V11H23ZM23 25H5V15H23V25ZM27 21H25V11C25 10.4696 24.7893 9.96086 24.4142 9.58579C24.0391 9.21071 23.5304 9 23 9H9V7H27V21Z"
        fill="currentColor"
      />
    </svg>
  );
};
const Preview = () => {
  const t = useT();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="15"
      height="15"
      viewBox="0 0 32 32"
      fill="none"
      data-tooltip-id="tooltip"
      data-tooltip-content={t('preview_post', 'Preview Post')}
    >
      <path
        d="M30.9137 15.595C30.87 15.4963 29.8112 13.1475 27.4575 10.7937C24.3212 7.6575 20.36 6 16 6C11.64 6 7.67874 7.6575 4.54249 10.7937C2.18874 13.1475 1.12499 15.5 1.08624 15.595C1.02938 15.7229 1 15.8613 1 16.0012C1 16.1412 1.02938 16.2796 1.08624 16.4075C1.12999 16.5062 2.18874 18.8538 4.54249 21.2075C7.67874 24.3425 11.64 26 16 26C20.36 26 24.3212 24.3425 27.4575 21.2075C29.8112 18.8538 30.87 16.5062 30.9137 16.4075C30.9706 16.2796 31 16.1412 31 16.0012C31 15.8613 30.9706 15.7229 30.9137 15.595ZM16 24C12.1525 24 8.79124 22.6012 6.00874 19.8438C4.86704 18.7084 3.89572 17.4137 3.12499 16C3.89551 14.5862 4.86686 13.2915 6.00874 12.1562C8.79124 9.39875 12.1525 8 16 8C19.8475 8 23.2087 9.39875 25.9912 12.1562C27.1352 13.2912 28.1086 14.5859 28.8812 16C27.98 17.6825 24.0537 24 16 24ZM16 10C14.8133 10 13.6533 10.3519 12.6666 11.0112C11.6799 11.6705 10.9108 12.6075 10.4567 13.7039C10.0026 14.8003 9.88377 16.0067 10.1153 17.1705C10.3468 18.3344 10.9182 19.4035 11.7573 20.2426C12.5965 21.0818 13.6656 21.6532 14.8294 21.8847C15.9933 22.1162 17.1997 21.9974 18.2961 21.5433C19.3924 21.0892 20.3295 20.3201 20.9888 19.3334C21.6481 18.3467 22 17.1867 22 16C21.9983 14.4092 21.3657 12.884 20.2408 11.7592C19.1159 10.6343 17.5908 10.0017 16 10ZM16 20C15.2089 20 14.4355 19.7654 13.7777 19.3259C13.1199 18.8864 12.6072 18.2616 12.3045 17.5307C12.0017 16.7998 11.9225 15.9956 12.0768 15.2196C12.2312 14.4437 12.6122 13.731 13.1716 13.1716C13.731 12.6122 14.4437 12.2312 15.2196 12.0769C15.9956 11.9225 16.7998 12.0017 17.5307 12.3045C18.2616 12.6072 18.8863 13.1199 19.3259 13.7777C19.7654 14.4355 20 15.2089 20 16C20 17.0609 19.5786 18.0783 18.8284 18.8284C18.0783 19.5786 17.0609 20 16 20Z"
        fill="currentColor"
      />
    </svg>
  );
};
const OpenPost = () => {
  const t = useT();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      data-tooltip-id="tooltip"
      data-tooltip-content={t('open_post', 'Open Post')}
    >
      <path
        d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2Zm6.93 6h-2.95a15.65 15.65 0 0 0-1.38-3.56A8.03 8.03 0 0 1 18.93 8ZM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96ZM4.26 14C4.1 13.36 4 12.69 4 12s.1-1.36.26-2h3.38c-.08.66-.14 1.32-.14 2s.06 1.34.14 2H4.26Zm.82 2h2.95c.32 1.25.78 2.45 1.38 3.56A7.99 7.99 0 0 1 5.08 16Zm2.95-8H5.08a7.99 7.99 0 0 1 4.33-3.56A15.65 15.65 0 0 0 8.03 8ZM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96ZM14.34 14H9.66c-.09-.66-.16-1.32-.16-2s.07-1.35.16-2h4.68c.09.65.16 1.32.16 2s-.07 1.34-.16 2Zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8.03 8.03 0 0 1-4.33 3.56ZM16.36 14c.08-.66.14-1.32.14-2s-.06-1.34-.14-2h3.38c.16.64.26 1.31.26 2s-.1 1.36-.26 2h-3.38Z"
        fill="currentColor"
      />
    </svg>
  );
};
const Statistics = () => {
  const t = useT();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="15"
      height="15"
      viewBox="0 0 32 32"
      fill="none"
      data-tooltip-id="tooltip"
      data-tooltip-content={t('post_statistics', 'Post Statistics')}
    >
      <path
        d="M28 25H27V5C27 4.73478 26.8946 4.48043 26.7071 4.29289C26.5196 4.10536 26.2652 4 26 4H19C18.7348 4 18.4804 4.10536 18.2929 4.29289C18.1054 4.48043 18 4.73478 18 5V10H12C11.7348 10 11.4804 10.1054 11.2929 10.2929C11.1054 10.4804 11 10.7348 11 11V16H6C5.73478 16 5.48043 16.1054 5.29289 16.2929C5.10536 16.4804 5 16.7348 5 17V25H4C3.73478 25 3.48043 25.1054 3.29289 25.2929C3.10536 25.4804 3 25.7348 3 26C3 26.2652 3.10536 26.5196 3.29289 26.7071C3.48043 26.8946 3.73478 27 4 27H28C28.2652 27 28.5196 26.8946 28.7071 26.7071C28.8946 26.5196 29 26.2652 29 26C29 25.7348 28.8946 25.4804 28.7071 25.2929C28.5196 25.1054 28.2652 25 28 25ZM20 6H25V25H20V6ZM13 12H18V25H13V12ZM7 18H11V25H7V18Z"
        fill="currentColor"
      />
    </svg>
  );
};

const DeletePost = () => {
  const t = useT();
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      data-tooltip-id="tooltip"
      data-tooltip-content={t('delete_post', 'Delete Post')}
    >
      <path
        d="M15 10V18H9V10H15ZM14 4H9.9L8.9 5H6V7H18V5H15L14 4ZM17 8H7V18C7 19.1 7.9 20 9 20H15C16.1 20 17 19.1 17 18V8Z"
        fill="currentColor"
      />
    </svg>
  );
};
