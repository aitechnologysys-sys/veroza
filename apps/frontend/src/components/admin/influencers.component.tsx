'use client';

import React, { FC, useCallback, useRef, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import clsx from 'clsx';
import copy from 'copy-to-clipboard';
import { capitalize } from 'lodash';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { initials } from '@gitroom/frontend/components/billing/invitation.card';
import { RewardProgress } from '@gitroom/frontend/components/admin/influencer.progress';
import {
  InfluencerForm,
  InfluencerSummary,
} from '@gitroom/frontend/components/admin/influencer.form';

interface InfluencerList {
  influencers: InfluencerSummary[];
  lateChecks: number;
  lateSince: string | null;
}

interface Customer {
  id: string;
  name: string | null;
  tier: string | null;
  period: 'MONTHLY' | 'YEARLY' | null;
  status: 'trial' | 'waiting' | 'counted' | 'closed';
  countedAt: string | null;
  countsOn: string | null;
  closedReason: string | null;
}

interface InfluencerDetails extends InfluencerSummary {
  customers: Customer[];
  rewards: {
    step: number;
    amount: number | null;
    currency: string | null;
    givenAt: string | null;
  }[];
}

const FIRST_CUSTOMERS = 5;
const PANEL = 'rounded-[16px] border border-newBorder';
const MUTED = 'text-newTextColor/70';
// Phones show the name and the count; the rest is in the panel below.
const WIDE_ONLY = '[@media(max-width:700px)]:hidden';
const ALMOST_THERE = 2;

const useLoad = <T,>(url: string | null) => {
  const fetch = useFetch();
  return useSWR<T>(
    url,
    async () => {
      const res = await fetch(url!);
      if (!res.ok) {
        throw new Error('Failed to load');
      }
      return res.json();
    },
    { revalidateOnFocus: false }
  );
};

const date = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

const money = (cents: number, currency: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(
    cents / 100
  );

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

// Who needs attention first: a free month to give, then the closest to one.
const byAttention = (a: InfluencerSummary, b: InfluencerSummary) =>
  Number(b.active) - Number(a.active) ||
  Number(!!b.freeMonthsWaiting) - Number(!!a.freeMonthsWaiting) ||
  a.toNextFreeMonth - b.toNextFreeMonth;

const nextStep = (influencer: InfluencerSummary) => {
  if (!influencer.active) return 'Code is off';
  if (influencer.yearLimitReached && influencer.freeMonthsWaiting) {
    return 'Yearly limit reached, the rest is given in January';
  }
  if (influencer.freeMonthsWaiting) {
    return `${plural(
      influencer.freeMonthsWaiting,
      'free month'
    )} waiting to be given`;
  }
  return `${influencer.toNextFreeMonth} more to next free month`;
};

const customerStatus = (customer: Customer) => {
  switch (customer.status) {
    case 'counted':
      return {
        label: `Counted ${date(customer.countedAt!)}`,
        className: 'bg-okSoft text-okText',
      };
    case 'waiting':
      return {
        label: `Counts on ${date(customer.countsOn!)}`,
        className: 'bg-warnSoft text-warnText',
      };
    case 'closed':
      return {
        label: 'Ended early, not counted',
        className: clsx(MUTED, '!px-0'),
      };
    default:
      return { label: 'In trial', className: 'bg-newTextColor/10' };
  }
};

const Skeleton: FC<{ rows: number }> = ({ rows }) => (
  <div role="status" aria-label="Loading" className={clsx(PANEL, 'p-[24px]')}>
    {Array.from({ length: rows }, (_, index) => (
      <div
        key={index}
        className="mb-[16px] h-[36px] animate-pulse rounded-[8px] bg-newTextColor/10 last:mb-0"
      />
    ))}
  </div>
);

const LoadFailed: FC<{ what: string; retry: () => void }> = ({
  what,
  retry,
}) => (
  <div role="alert" className={clsx(PANEL, 'p-[24px] text-[14px]')}>
    <div className="mb-[16px]">We couldn&apos;t load {what}.</div>
    <Button secondary onClick={retry}>
      Try again
    </Button>
  </div>
);

const COLUMNS =
  'grid grid-cols-[minmax(170px,1fr)_110px_72px_72px_72px_76px_100px] items-center gap-[8px] px-[16px] [@media(max-width:700px)]:grid-cols-[minmax(0,1fr)_76px]';

const InfluencerTable: FC<{
  influencers: InfluencerSummary[];
  selectedId: string;
  onSelect: (id: string) => void;
}> = ({ influencers, selectedId, onSelect }) => (
  <div className={clsx(PANEL, 'overflow-x-auto')}>
    <div
      role="table"
      aria-label="Influencers"
      className="min-w-[740px] [@media(max-width:700px)]:min-w-0"
    >
      <div
        role="row"
        className={clsx(COLUMNS, MUTED, 'h-[44px] text-[13px] font-[500]')}
      >
        <div role="columnheader">Influencer</div>
        <div role="columnheader" className={WIDE_ONLY}>
          Code
        </div>
        {['Discount', 'In trial', 'Waiting', 'Counted', 'Free months'].map(
          (label) => (
            <div
              key={label}
              role="columnheader"
              className={clsx('text-end', label !== 'Counted' && WIDE_ONLY)}
            >
              {label}
            </div>
          )
        )}
      </div>
      {influencers.map((influencer) => (
        <div
          key={influencer.id}
          role="row"
          onClick={() => onSelect(influencer.id)}
          className={clsx(
            COLUMNS,
            'min-h-[66px] cursor-pointer border-t border-newBorder py-[10px] text-[14px] tabular-nums transition-colors',
            influencer.id === selectedId
              ? 'bg-newTextColor/[0.07]'
              : 'hover:bg-boxHover'
          )}
        >
          <div role="cell" className="min-w-0">
            <button
              type="button"
              aria-pressed={influencer.id === selectedId}
              className="block max-w-full truncate rounded-[4px] text-start text-[15px] font-[600] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-btnPrimary"
            >
              {influencer.name}
            </button>
            <div
              className={clsx(
                'text-[13px]',
                influencer.freeMonthsWaiting
                  ? 'text-warnText'
                  : influencer.active &&
                    influencer.toNextFreeMonth <= ALMOST_THERE
                  ? 'w-fit rounded-[6px] bg-accentSoft px-[6px] font-[500] text-accentText'
                  : MUTED
              )}
            >
              {nextStep(influencer)}
            </div>
          </div>
          <div
            role="cell"
            className={clsx(
              'truncate font-mono text-[13px]',
              WIDE_ONLY,
              !influencer.active && 'text-newTextColor/70 line-through'
            )}
          >
            {influencer.code}
          </div>
          <div role="cell" className={clsx('text-end', WIDE_ONLY)}>
            {influencer.percent}%
          </div>
          <div role="cell" className={clsx('text-end', WIDE_ONLY)}>
            {influencer.trial}
          </div>
          <div role="cell" className={clsx('text-end', WIDE_ONLY)}>
            {influencer.waiting}
          </div>
          <div role="cell" className="text-end font-[600]">
            {influencer.counted}
            <span
              aria-hidden
              className="ms-[10px] hidden text-newTextColor/50 [@media(max-width:700px)]:inline"
            >
              ›
            </span>
          </div>
          <div role="cell" className={clsx('text-end', WIDE_ONLY)}>
            {influencer.freeMonths}
          </div>
        </div>
      ))}
    </div>
  </div>
);

const InfluencerPanel: FC<{ id: string; onEdit: () => void }> = ({
  id,
  onEdit,
}) => {
  const toaster = useToaster();
  const [showAll, setShowAll] = useState(false);
  const { data, error, mutate } = useLoad<InfluencerDetails>(
    `/admin/influencers/${id}`
  );

  if (error) {
    return <LoadFailed what="this influencer" retry={() => mutate()} />;
  }
  if (!data) {
    return <Skeleton rows={6} />;
  }

  const link = `${window.location.origin}/auth?invite=${data.code}`;
  const customers = showAll
    ? data.customers
    : data.customers.slice(0, FIRST_CUSTOMERS);

  return (
    <section aria-label={data.name} className={clsx(PANEL, 'p-[24px]')}>
      <div className="flex items-center gap-[16px] [@media(max-width:700px)]:items-start">
        <div
          aria-hidden
          className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full bg-newTextColor text-[15px] font-[600] uppercase text-newBgColorInner"
        >
          {initials(data.name)}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-[20px] [@media(max-width:700px)]:text-[18px] font-[600] leading-[1.25]">
            {data.name}
          </h2>
          <div className={clsx('text-balance text-[13px]', MUTED)}>
            {data.percent}% off. Free at {data.firstRewardAt}, then every{' '}
            {data.rewardEvery}.
          </div>
        </div>
        <Button secondary onClick={onEdit}>
          Edit
        </Button>
      </div>

      <RewardProgress influencer={data} />

      <div className="mt-[20px] flex items-center gap-[12px] [@media(max-width:700px)]:flex-col [@media(max-width:700px)]:items-stretch">
        <div
          title={link}
          className="min-w-0 flex-1 truncate font-mono text-[13px]"
        >
          {link.replace(/^https?:\/\//, '')}
        </div>
        <Button
          secondary
          onClick={() => {
            copy(link);
            toaster.show('Link copied', 'success');
          }}
        >
          Copy link
        </Button>
      </div>

      <h3 className="mt-[28px] pb-[10px] text-[15px] font-[600]">Customers</h3>
      {!data.customers.length && (
        <p className={clsx('text-[14px]', MUTED)}>
          Nobody has used this code yet. Send {data.name} the link above to
          share.
        </p>
      )}
      <ul>
        {customers.map((customer) => {
          const status = customerStatus(customer);
          return (
            <li
              key={customer.id}
              className="flex items-center justify-between gap-[12px] border-t border-newBorder py-[12px]"
            >
              <div className="min-w-0">
                <div className="truncate text-[14px] font-[500]">
                  {customer.name || 'Deleted workspace'}
                </div>
                <div className={clsx('text-[13px]', MUTED)}>
                  {customer.tier
                    ? [
                        capitalize(customer.tier),
                        customer.period?.toLowerCase(),
                      ]
                        .filter(Boolean)
                        .join(', ')
                    : 'No plan now'}
                </div>
              </div>
              <span
                className={clsx(
                  'shrink-0 rounded-[6px] px-[8px] py-[3px] text-[13px] font-[500]',
                  status.className
                )}
              >
                {status.label}
              </span>
            </li>
          );
        })}
      </ul>
      {!showAll && data.customers.length > FIRST_CUSTOMERS && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="h-[40px] text-[14px] font-[600] underline underline-offset-4"
        >
          Show all {data.customers.length} customers
        </button>
      )}

      <h3 className="mt-[24px] pb-[10px] text-[15px] font-[600]">
        Free months
      </h3>
      {!data.rewards.length ? (
        <p className={clsx('text-[14px]', MUTED)}>
          None yet. The first one comes at {data.firstRewardAt} counted
          customers.
        </p>
      ) : (
        <ul>
          {data.rewards.map((reward) => (
            <li
              key={reward.step}
              className="flex justify-between gap-[12px] border-t border-newBorder py-[12px] text-[14px] tabular-nums"
            >
              <span className="whitespace-nowrap">
                Free month {reward.step}
              </span>
              <span
                className={clsx('text-end', !reward.givenAt && 'text-warnText')}
              >
                {reward.givenAt
                  ? `${money(reward.amount!, reward.currency!)} credit, ${date(
                      reward.givenAt
                    )}`
                  : 'Waiting'}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!!data.freeMonthsWaiting && (
        <p className={clsx('mt-[8px] text-[13px]', MUTED)}>
          {data.yearLimitReached
            ? 'They reached 12 free months this year. The rest is given in January.'
            : "Given at the next daily check, once they're paying for a plan."}
        </p>
      )}
    </section>
  );
};

export const InfluencersComponent: FC = () => {
  const user = useUser();
  const { openModal } = useModals();
  const { mutate: mutateAny } = useSWRConfig();
  const { data, error, mutate } = useLoad<InfluencerList>(
    user?.isSuperAdmin ? '/admin/influencers' : null
  );
  const [chosenId, setChosenId] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const select = (id: string) => {
    setChosenId(id);
    // The panel is below the table on narrow screens.
    if (window.matchMedia('(max-width: 1300px)').matches) {
      panel.current?.scrollIntoView();
    }
  };

  const openForm = useCallback(
    (influencer?: InfluencerSummary) =>
      openModal({
        title: influencer ? `Edit ${influencer.name}` : 'Add influencer',
        size: '520px',
        children: (close) => (
          <InfluencerForm
            influencer={influencer}
            close={close}
            onSaved={(id) => {
              setChosenId(id);
              mutate();
              mutateAny(`/admin/influencers/${id}`);
            }}
          />
        ),
      }),
    [mutate, mutateAny, openModal]
  );

  if (!user?.isSuperAdmin) {
    return <div>You do not have access to this page.</div>;
  }
  if (error) {
    return <LoadFailed what="the influencers" retry={() => mutate()} />;
  }
  if (!data) {
    return <Skeleton rows={5} />;
  }

  const influencers = [...data.influencers].sort(byAttention);
  const selected =
    influencers.find(({ id }) => id === chosenId) || influencers[0];
  const sum = (key: 'counted' | 'waiting' | 'trial' | 'freeMonths') =>
    influencers.reduce((total, influencer) => total + influencer[key], 0);

  return (
    <div className="mx-auto w-full max-w-[1280px] text-newTextColor">
      <div className="mb-[24px] flex items-center justify-between gap-[16px] [@media(max-width:700px)]:flex-col [@media(max-width:700px)]:items-start">
        <div>
          <h1 className="text-[28px] font-[600] leading-[1.2]">Influencers</h1>
          {!!influencers.length && (
            <p className={clsx('mt-[6px] text-[14px]', MUTED)}>
              {plural(sum('counted'), 'paying customer')} counted,{' '}
              {sum('waiting')} waiting out their 30 days, {sum('trial')} in
              trial. {plural(sum('freeMonths'), 'free month')} earned. Updated
              once a day, closest to a free month first.
            </p>
          )}
        </div>
        {!!influencers.length && (
          <Button onClick={() => openForm()}>Add influencer</Button>
        )}
      </div>

      {!!data.lateChecks && (
        <div
          role="alert"
          className="mb-[24px] rounded-[12px] bg-warnSoft px-[16px] py-[12px] text-[14px] text-warnText"
        >
          The daily check is late: {plural(data.lateChecks, 'customer')} not
          checked since {date(data.lateSince!)}. Look at the orchestrator logs.
          Free months are given once it runs again.
        </div>
      )}

      {!selected ? (
        <div
          className={clsx(
            PANEL,
            'flex flex-col items-center px-[24px] py-[64px] text-center'
          )}
        >
          <h2 className="font-serif text-[24px]">Add your first influencer</h2>
          <p
            className={clsx(
              'mb-[24px] mt-[8px] max-w-[440px] text-[14px]',
              MUTED
            )}
          >
            They get a code and a link to share. You see who signs up with it,
            and they earn free months when those customers stay.
          </p>
          <Button onClick={() => openForm()}>Add influencer</Button>
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)_410px] items-start gap-[24px] tablet:!grid-cols-1 mobile:!grid-cols-1">
          <InfluencerTable
            influencers={influencers}
            selectedId={selected.id}
            onSelect={select}
          />
          <div ref={panel} className="min-w-0 scroll-mt-[16px]">
            <InfluencerPanel
              key={selected.id}
              id={selected.id}
              onEdit={() => openForm(selected)}
            />
          </div>
        </div>
      )}
    </div>
  );
};
