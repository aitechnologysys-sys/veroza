'use client';

import { FC, ReactNode, useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import clsx from 'clsx';
import copy from 'copy-to-clipboard';
import { uniqBy } from 'lodash';
import { useSWRConfig } from 'swr';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { HeaderSlot } from '@gitroom/frontend/components/new-layout/header.slot';
import { PostStatus } from '@gitroom/frontend/components/approvals/post.status';
import { clientLink } from '@gitroom/frontend/components/approvals/approval.send';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { isUSCitizen } from '@gitroom/frontend/components/launches/helpers/isuscitizen.utils';
import {
  CalendarContext,
  useCalendar,
  useNow,
} from '@gitroom/frontend/components/launches/calendar.context';
import { usePostActions } from '@gitroom/frontend/components/launches/calendar';
import { analyticsChannels } from '@gitroom/frontend/components/platform-analytics/platform.analytics';
import { AnalyticsCard } from '@gitroom/frontend/components/platform-analytics/render.analytics';
import {
  getProblem,
  postDate,
  sortToday,
  Status,
  STATUSES,
  TodayPost,
} from '@gitroom/frontend/components/today/today.posts';
import {
  useChannelNumbers,
  useNeedsClient,
  useTodayPosts,
} from '@gitroom/frontend/components/today/use.today';

const COLORS: Record<Status, string> = {
  approved: 'bg-statusApproved',
  scheduled: 'bg-statusScheduled',
  waiting: 'bg-statusWaiting',
  changes: 'bg-statusChanges',
  draft: 'border-[1.5px] border-glassMuted',
  published: 'bg-statusPublished',
  error: 'bg-red-600',
};

// A dot per post; a very full day ends in thin ones
const MOST_CAPSULES = 12;

const clock = () => (isUSCitizen() ? 'h:mm A' : 'HH:mm');
const dayAndTime = () =>
  isUSCitizen() ? 'ddd, MMM D, h:mm A' : 'ddd D MMM, HH:mm';

const useText = () => {
  const t = useT();
  return (post: TodayPost) =>
    stripHtmlValidation('none', post.content, false, true, false) ||
    t('no_content', 'no content');
};

const usePlanHasNoApprovals = () => {
  const user = useUser();
  const { billingEnabled } = useVariables();
  return billingEnabled && !user?.tier?.client_approvals;
};

const Panel: FC<{ title?: string; className?: string; children: ReactNode }> = ({
  title,
  className,
  children,
}) => (
  <section
    className={clsx(
      'glass flex flex-col min-w-0 rounded-[24px] p-[24px] mobile:p-[16px]',
      className
    )}
  >
    {!!title && (
      <h2 className="text-[16px] leading-[24px] font-[500]">{title}</h2>
    )}
    {children}
  </section>
);

const Chevron: FC<{ className?: string }> = ({ className }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
    className={className}
  >
    <path
      d="M4 6L8 10L12 6"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const Quiet: FC<{ children: ReactNode }> = ({ children }) => (
  <p className="flex-1 flex items-center justify-center text-center text-balance min-h-[96px] text-[14px] text-glassMuted">
    {children}
  </p>
);

const Skeleton: FC<{ rows: number }> = ({ rows }) => (
  <div aria-busy="true" className="flex flex-col gap-[12px] mt-[16px]">
    {Array.from({ length: rows }, (_, i) => (
      <div
        key={i}
        className="h-[48px] rounded-[14px] bg-glassCard animate-pulse motion-reduce:animate-none"
      />
    ))}
  </div>
);

const Avatar: FC<{ post: TodayPost }> = ({ post }) => (
  <div className="relative shrink-0">
    <img
      className="w-[36px] h-[36px] rounded-full object-cover"
      src={post.integration.picture || '/no-picture.jpg'}
      alt=""
    />
    <img
      className="w-[16px] h-[16px] rounded-full absolute -bottom-[3px] -end-[4px]"
      src={`/icons/platforms/${post.integration.providerIdentifier}.png`}
      alt=""
    />
  </div>
);

const Row: FC<{ post: TodayPost; note: ReactNode; time?: string }> = ({
  post,
  note,
  time,
}) => {
  const { editPost, openApproval } = usePostActions();
  const t = useT();
  const textOf = useText();
  const problem = getProblem(post);
  const problemText =
    problem &&
    {
      'not-out': t(
        'today_not_out',
        'Did not go out, the client had not said yes. Open it, pick a new time and press “Update”.'
      ),
      'not-saved': t(
        'today_not_saved',
        'The last save did not finish. Open the post and save it again.'
      ),
    }[problem];
  return (
    <li className="flex items-center gap-[14px] min-h-[64px] border-t border-glassLine first:border-t-0">
      {time && (
        <time className="min-w-[44px] shrink-0 text-[14px] text-glassMuted tabular-nums">
          {time}
        </time>
      )}
      <Avatar post={post} />
      <button
        type="button"
        onClick={editPost(post)}
        className="flex-1 min-w-0 min-h-[44px] text-start hover:underline"
      >
        <span className="block truncate text-[14px] leading-[20px] font-[500]">
          {textOf(post)}
        </span>
        {problemText && (
          <span className="block text-[13px] leading-[18px]">
            {problemText}
          </span>
        )}
        <span className="block truncate text-[13px] leading-[18px] text-glassMuted">
          {note}
        </span>
      </button>
      {problemText ? (
        // "Waiting" or "No answer" would be wrong here
        <PostStatus
          post={{ ...post, state: 'ERROR', approval: null, error: problemText }}
        />
      ) : (
        <PostStatus post={post} onApproval={openApproval(post)} />
      )}
    </li>
  );
};

const Rows: FC<{ children: ReactNode; className?: string }> = ({
  children,
  className,
}) => <ul className={clsx('flex flex-col', className)}>{children}</ul>;

const Step: FC<{
  label: string;
  back?: boolean;
  disabled: boolean;
  onClick: () => void;
}> = ({ label, back, disabled, onClick }) => (
  <button
    type="button"
    aria-label={label}
    disabled={disabled}
    onClick={onClick}
    className="w-[40px] h-[40px] rounded-full flex items-center justify-center border border-white/40 enabled:hover:bg-white/10 disabled:opacity-40 transition-colors"
  >
    <Chevron className={back ? 'rotate-90' : '-rotate-90'} />
  </button>
);

const WaitingPanel: FC<{ posts?: TodayPost[] }> = ({ posts }) => {
  const t = useT();
  const user = useUser();
  const toaster = useToaster();
  const planHasNoApprovals = usePlanHasNoApprovals();
  const { editPost } = usePostActions();
  const textOf = useText();
  const title = t('today_waiting_title', 'Waiting for a yes');
  const [step, setStep] = useState(0);
  // the list gets shorter when a client answers
  const index = Math.min(step, Math.max((posts?.length || 0) - 1, 0));
  const post = posts?.[index];

  const copyLink = useCallback(() => {
    copy(clientLink(post!.id, post!.approval?.token));
    toaster.show(t('link_copied_to_clipboard', 'Link copied to clipboard'), 'success');
  }, [post]);

  if (!posts) {
    return (
      <Panel title={title}>
        <Skeleton rows={4} />
      </Panel>
    );
  }

  if (!post) {
    return (
      <Panel title={title}>
        {planHasNoApprovals ? (
          <Quiet>
            <span>
              {t(
                'today_no_approvals',
                'Send a client a link and get a clear yes before a post goes out.'
              )}{' '}
              {['ADMIN', 'SUPERADMIN'].includes(user?.role) && (
                <Link href="/billing" className="underline text-newTextColor">
                  {t('today_see_plans', 'See the plans with client approvals')}
                </Link>
              )}
            </span>
          </Quiet>
        ) : (
          <Quiet>
            {t('today_nothing_waiting', 'No post is waiting for a client.')}
          </Quiet>
        )}
      </Panel>
    );
  }

  return (
    <section className="glass-hot flex flex-col min-w-0 min-h-[364px] rounded-[24px] p-[24px] mobile:p-[16px]">
      <div className="flex flex-wrap items-center justify-between gap-[8px] text-[13px]">
        <h2 className="h-[28px] flex items-center rounded-full bg-black/20 px-[12px] font-[500]">
          {title}
        </h2>
        {posts.length > 1 && (
          <div className="flex items-center gap-[8px]">
            <Step
              back={true}
              label={t('previous', 'Previous')}
              disabled={index === 0}
              onClick={() => setStep(index - 1)}
            />
            <span className="tabular-nums" aria-live="polite">
              {index + 1} / {posts.length}
            </span>
            <Step
              label={t('next', 'Next')}
              disabled={index === posts.length - 1}
              onClick={() => setStep(index + 1)}
            />
          </div>
        )}
      </div>
      <p className="my-[24px] text-[28px] leading-[34px] mobile:text-[24px] mobile:leading-[30px] font-[500] tracking-[-0.03em] line-clamp-3 break-words">
        {textOf(post)}
      </p>
      <div className="flex items-center gap-[14px] text-[14px]">
        <Avatar post={post} />
        <div className="min-w-0">
          <div className="truncate font-[500]">{post.integration.name}</div>
          <div className="text-[13px]">
            {postDate(post).format(dayAndTime())} · {t('version', 'Version')} {post.approval?.version || 1}
          </div>
        </div>
      </div>
      <p className="my-[16px] text-[14px] leading-[20px]">
        {t(
          'today_waiting_note',
          'If nobody answers by then, it does not go out and moves to “Needs you”.'
        )}
      </p>
      <div className="mt-auto flex flex-wrap gap-[8px] text-[14px] font-[500] child:h-[44px] child:px-[20px] child:rounded-full">
        <button
          type="button"
          onClick={copyLink}
          className="bg-white text-black hover:bg-white/90 transition-colors"
        >
          {t('today_copy_link', 'Copy the client link')}
        </button>
        <button
          type="button"
          onClick={editPost(post)}
          className="border border-white/40 hover:bg-white/10 transition-colors"
        >
          {t('open_post', 'Open post')}
        </button>
      </div>
    </section>
  );
};

const WeekPanel: FC<{ week?: ReturnType<typeof sortToday>['week'] }> = ({
  week,
}) => {
  const t = useT();
  const names: Record<Status, string> = {
    approved: t('approval_label_approved', 'Approved'),
    scheduled: t('scheduled', 'Scheduled'),
    waiting: t('approval_label_waiting', 'Waiting'),
    changes: t('today_changes', 'Needs you'),
    draft: t('draft', 'Draft'),
    published: t('published', 'Published'),
    error: t('error', 'Error'),
  };
  const all = week?.flatMap((p) => p.statuses) || [];
  const inWords = (statuses: Status[]) =>
    STATUSES.filter((status) => statuses.includes(status))
      .map(
        (status) =>
          `${names[status]} ${statuses.filter((p) => p === status).length}`
      )
      .join(', ') || '0';

  return (
    <Panel title={t('this_week', 'This week')}>
      {!week ? (
        <Skeleton rows={4} />
      ) : (
        <>
          <ol className="grid grid-cols-7 mt-[20px] text-center text-[13px]">
            {week.map(({ day, isToday, statuses }) => (
              <li
                key={day.format('YYYY-MM-DD')}
                aria-label={`${day.format('dddd D MMMM')}: ${inWords(statuses)}`}
                aria-current={isToday ? 'date' : undefined}
              >
                <div className="h-[140px] mb-[12px] flex flex-col justify-end items-center gap-[4px]">
                  {statuses.slice(0, MOST_CAPSULES).map((status, i) => (
                    <i
                      key={i}
                      className={clsx(
                        'w-[20px] flex-1 max-h-[20px] rounded-full',
                        COLORS[status]
                      )}
                    />
                  ))}
                </div>
                <div className="text-glassMuted">{day.format('ddd')}</div>
                <div
                  className={clsx(
                    'w-[28px] h-[28px] mx-auto mt-[4px] rounded-full flex items-center justify-center text-[14px] font-[500]',
                    isToday && 'bg-glassOn text-glassOnText'
                  )}
                >
                  {day.format('D')}
                </div>
              </li>
            ))}
          </ol>
          {all.length ? (
            <ul className="flex flex-wrap gap-x-[16px] gap-y-[8px] mt-[20px] text-[13px]">
              {STATUSES.filter((status) => all.includes(status)).map(
                (status) => (
                  <li key={status} className="flex items-center gap-[8px]">
                    <i
                      className={clsx(
                        'w-[10px] h-[10px] rounded-full',
                        COLORS[status]
                      )}
                    />
                    {names[status]}{' '}
                    <b className="font-[500] tabular-nums">
                      {all.filter((p) => p === status).length}
                    </b>
                  </li>
                )
              )}
            </ul>
          ) : (
            <p className="mt-[20px] text-[14px] text-glassMuted">
              {t('today_empty_week', 'Nothing planned this week yet.')}
            </p>
          )}
        </>
      )}
    </Panel>
  );
};

const NumbersPanel: FC<{ channel?: any; loading: boolean }> = ({
  channel,
  loading,
}) => {
  const t = useT();
  const { data, isLoading, error } = useChannelNumbers(channel?.id);
  const metric =
    Array.isArray(data) && data.find((p: any) => p.data?.length > 1);
  const className =
    'sm:col-span-2 min-h-[360px] order-last xl:order-none';

  if (metric) {
    return (
      <AnalyticsCard
        large={true}
        className={className}
        item={metric}
        note={`${channel.name}, ${t('last_30_days', 'last 30 days')}`}
      />
    );
  }

  return (
    <Panel title={t('analytics', 'Analytics')} className={className}>
      {loading || isLoading ? (
        <Skeleton rows={4} />
      ) : !channel ? (
        <Quiet>
          {t(
            'today_no_analytics_channel',
            'None of these channels has analytics yet.'
          )}
        </Quiet>
      ) : error ? (
        <Quiet>
          {t('today_numbers_failed', 'The numbers could not be loaded.')}
        </Quiet>
      ) : (
        <Quiet>
          {channel.name}:{' '}
          {t('today_no_numbers', 'no numbers for the last 30 days yet.')}
        </Quiet>
      )}
    </Panel>
  );
};

const Today: FC<{ customer: string }> = ({ customer }) => {
  const t = useT();
  const { disableXAnalytics } = useVariables();
  const { integrations } = useCalendar();
  const posts = useTodayPosts(customer);
  const needsClient = useNeedsClient(customer);
  const now = useNow();
  const planHasNoApprovals = usePlanHasNoApprovals();

  const sorted = useMemo(
    () =>
      posts.data && needsClient.data
        ? sortToday(posts.data, needsClient.data, now)
        : undefined,
    [posts.data, needsClient.data, now]
  );

  const channel = useMemo(
    () =>
      analyticsChannels(integrations, disableXAnalytics).find(
        (p: any) =>
          !p.disabled &&
          !p.refreshNeeded &&
          (!customer || p.customer?.id === customer)
      ),
    [integrations, customer, disableXAnalytics]
  );

  if ((posts.error || needsClient.error) && !sorted) {
    return (
      <Panel className="flex-1">
        <Quiet>
          <span>
            {t('today_failed', 'Your posts could not be loaded.')}{' '}
            <button
              type="button"
              className="underline text-newTextColor"
              onClick={() => {
                posts.mutate();
                needsClient.mutate();
              }}
            >
              {t('try_again', 'Try again')}
            </button>
          </span>
        </Quiet>
      </Panel>
    );
  }

  return (
    <>
      <HeaderSlot name="sub">
        <span className="mobile:hidden">{now.format('dddd D MMMM')}</span>
        <span className="hidden mobile:inline">{now.format('ddd D MMM')}</span>
        {!!sorted && (
          <span className="mobile:hidden">
            {' · '}
            {t('today_going_out', 'Going out today')}: {sorted.today.length}
            {(!planHasNoApprovals || !!sorted.waiting.length) && (
              <>
                {' · '}
                {t('today_waiting_count', 'Waiting for a client')}:{' '}
                {sorted.waiting.length}
              </>
            )}
          </span>
        )}
      </HeaderSlot>
      <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 auto-rows-min gap-[16px] mobile:gap-[12px]">
        <WaitingPanel posts={sorted?.waiting} />
        <Panel title={t('today_going_out', 'Going out today')}>
          {!sorted ? (
            <Skeleton rows={4} />
          ) : (
            <>
              {sorted.today.length ? (
                <Rows className="max-h-[320px] overflow-y-auto scrollbar scrollbar-thumb-glassLine scrollbar-track-transparent">
                  {sorted.today.map((post) => (
                    <Row
                      key={`${post.id}-${post.publishDate}`}
                      post={post}
                      time={postDate(post).format(clock())}
                      note={post.integration.name}
                    />
                  ))}
                </Rows>
              ) : (
                <Quiet>
                  {t('today_nothing_today', 'Nothing goes out today.')}
                </Quiet>
              )}
              {!!sorted.changes.length && (
                <>
                  <h2 className="mt-[24px] text-[16px] leading-[24px] font-[500]">
                    {t('today_changes', 'Needs you')}
                  </h2>
                  <Rows className="max-h-[260px] overflow-y-auto scrollbar scrollbar-thumb-glassLine scrollbar-track-transparent">
                    {sorted.changes.map((post) => (
                      <Row
                        key={post.id}
                        post={post}
                        note={
                          post.approval?.note
                            ? `“${post.approval.note}”`
                            : `${post.integration.name}, ${postDate(
                                post
                              ).format(dayAndTime())}`
                        }
                      />
                    ))}
                  </Rows>
                </>
              )}
            </>
          )}
        </Panel>
        <WeekPanel week={sorted?.week} />
        <NumbersPanel channel={channel} loading={!sorted} />
        <Panel title={t('today_next', 'Next up')}>
          {!sorted ? (
            <Skeleton rows={4} />
          ) : sorted.next.length ? (
            <Rows>
              {sorted.next.slice(0, 4).map((post) => (
                <Row
                  key={`${post.id}-${post.publishDate}`}
                  post={post}
                  note={postDate(post).format(dayAndTime())}
                />
              ))}
            </Rows>
          ) : (
            <Quiet>
              {t(
                'today_nothing_next',
                'Nothing is scheduled after today for the next two weeks.'
              )}
            </Quiet>
          )}
        </Panel>
      </div>
    </>
  );
};

export const TodayComponent: FC = () => {
  const t = useT();
  const { mutate } = useSWRConfig();
  const { data: integrations, isLoading } = useIntegrationList();
  const [customer, setCustomer] = useState('');
  const calendar = useCalendar();

  // what the post actions of the calendar need when there is no calendar
  const context = useMemo(
    () => ({
      ...calendar,
      integrations: integrations || [],
      reloadCalendarView: () => {
        mutate(
          (key) => typeof key === 'string' && key.startsWith('/posts-')
        );
      },
    }),
    [calendar, integrations]
  );
  const clients: { id: string; name: string }[] = uniqBy(
    (integrations || [])
      .map((p: any) => p.customer)
      .filter((p: any) => p?.name),
    (p: any) => p.id
  );

  if (!isLoading && !integrations?.length) {
    return (
      <Panel className="flex-1">
        <div className="flex-1 flex flex-col items-center justify-center gap-[16px] text-center">
          <p className="text-[24px] leading-[32px] font-[500] tracking-[-0.02em]">
            {t('no_channels', 'No channels yet')}
          </p>
          <p className="text-[14px] text-glassMuted max-w-[420px]">
            {t(
              'today_no_channels',
              'Connect a channel, and this page shows what goes out today and what waits for a client.'
            )}
          </p>
          <Link
            href="/launches"
            className="h-[44px] px-[20px] flex items-center rounded-full bg-btnPrimary text-white text-[14px] font-[500] hover:brightness-110 transition"
          >
            {t('today_add_channel', 'Add a channel in the calendar')}
          </Link>
        </div>
      </Panel>
    );
  }

  return (
    <CalendarContext.Provider value={context}>
      {clients.length > 1 && (
        <HeaderSlot name="tools">
          <div className="glass-control relative w-full sm:w-auto sm:max-w-[220px] text-[14px]">
            <select
              aria-label={t('today_client', 'Client')}
              value={customer}
              onChange={(e) => setCustomer(e.target.value)}
              className="appearance-none w-full h-full ps-[16px] pe-[40px] rounded-full bg-transparent truncate cursor-pointer"
            >
              <option value="" className="text-black">
                {t('all_clients', 'All clients')}
              </option>
              {clients.map((client) => (
                <option
                  key={client.id}
                  value={client.id}
                  className="text-black"
                >
                  {client.name}
                </option>
              ))}
            </select>
            <Chevron className="absolute end-[16px] pointer-events-none" />
          </div>
        </HeaderSlot>
      )}
      <Today customer={customer} />
    </CalendarContext.Provider>
  );
};
