'use client';

import useSWR from 'swr';
import { useCallback, useMemo, useState } from 'react';
import { capitalize, groupBy, orderBy } from 'lodash';
import clsx from 'clsx';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import SafeImage from '@gitroom/react/helpers/safe.image';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { RenderAnalytics } from '@gitroom/frontend/components/platform-analytics/render.analytics';
import { Button } from '@gitroom/react/form/button';
import { useRouter } from 'next/navigation';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import useCookie from 'react-use-cookie';
import { HeaderSlot } from '@gitroom/frontend/components/new-layout/header.slot';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
const allowedIntegrations = [
  'facebook',
  'instagram',
  'instagram-standalone',
  'linkedin-page',
  'tiktok',
  'tiktok-business',
  'youtube',
  'gmb',
  'pinterest',
  'threads',
  'x',
];
// The channels that have analytics, in the order of the Analytics page
export const analyticsChannels = (channels: any[], withoutX?: boolean) =>
  orderBy(
    channels.filter(
      (p) =>
        allowedIntegrations.includes(p.identifier) &&
        !(p.identifier === 'x' && withoutX)
    ),
    ['type', 'disabled', 'identifier'],
    ['desc', 'asc', 'asc']
  );

export const PlatformAnalytics = () => {
  const fetch = useFetch();
  const t = useT();
  const router = useRouter();
  const { disableXAnalytics } = useVariables();

  const [current, setCurrent] = useState<string>();
  const [key, setKey] = useState(7);
  const [refresh, setRefresh] = useState(false);
  const [collapseMenu, setCollapseMenu] = useCookie('collapseMenu', '0');
  const toaster = useToaster();
  const load = useCallback(async () => {
    const { integrations } = await (await fetch('/integrations/list')).json();
    return analyticsChannels(integrations, disableXAnalytics);
  }, []);
  const { data: sortedIntegrations, isLoading } = useSWR('analytics-list', load, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    revalidateOnMount: true,
    refreshWhenHidden: false,
    refreshWhenOffline: false,
    fallbackData: [],
  });
  // by client, in the order of the calendar's channel panel
  const groups: [string, any[]][] = useMemo(
    () =>
      orderBy(
        Object.entries(
          groupBy(sortedIntegrations, (p) => p.customer?.name || '')
        ),
        [([client]) => client],
        ['asc']
      ),
    [sortedIntegrations]
  );
  const currentIntegration = useMemo(() => {
    const shown = groups.flatMap(([, channels]) => channels);
    return (
      shown.find((p) => p.id === current) ||
      shown.find((p) => !p.refreshNeeded) ||
      shown[0]
    );
  }, [current, groups]);
  const options = useMemo(() => {
    if (!currentIntegration) {
      return [];
    }
    const arr = [];
    if (
      [
        'facebook',
        'instagram',
        'instagram-standalone',
        'linkedin-page',
        'pinterest',
        'youtube',
        'threads',
        'gmb',
        'x',
        'tiktok',
        'tiktok-business',
      ].indexOf(currentIntegration.identifier) !== -1
    ) {
      arr.push({
        key: 7,
        value: t('7_days', '7 Days'),
      });
    }
    if (
      [
        'facebook',
        'instagram',
        'instagram-standalone',
        'linkedin-page',
        'pinterest',
        'youtube',
        'threads',
        'gmb',
        'x',
        'tiktok',
        'tiktok-business',
      ].indexOf(currentIntegration.identifier) !== -1
    ) {
      arr.push({
        key: 30,
        value: t('30_days', '30 Days'),
      });
    }
    if (
      ['facebook', 'linkedin-page', 'pinterest', 'youtube', 'x', 'gmb'].indexOf(
        currentIntegration.identifier
      ) !== -1
    ) {
      arr.push({
        key: 90,
        value: t('90_days', '90 Days'),
      });
    }
    return arr;
  }, [currentIntegration]);
  const keys = useMemo(() => {
    if (!currentIntegration) {
      return 7;
    }
    if (options.find((p) => p.key === key)) {
      return key;
    }
    return options[0]?.key;
  }, [key, currentIntegration]);

  if (isLoading) {
    return (
      <div className="glass p-[20px] flex flex-1 flex-col gap-[15px] items-center justify-center">
        <LoadingComponent />
      </div>
    );
  }

  if (!sortedIntegrations.length && !isLoading) {
    return (
      <div className="glass p-[20px] flex flex-col gap-[15px] flex-1 justify-center items-center text-center">
        <div>
          <img src="/peoplemarketplace.svg" />
        </div>
        <div className="text-[32px] leading-[40px] font-[500]">
          {t('can_t_show_analytics_yet', "Can't show analytics yet")}
          <br />
          {t(
            'you_have_to_add_social_media_channels',
            'You have to add Social Media channels'
          )}
        </div>
        <div className="text-[16px] text-glassMuted max-w-[640px]">
          {t('supported', 'Supported:')}
          {allowedIntegrations.map((p) => capitalize(p)).join(', ')}
        </div>
        <Button onClick={() => router.push('/launches')}>
          {t(
            'go_to_the_calendar_to_add_channels',
            'Go to the calendar to add channels'
          )}
        </Button>
      </div>
    );
  }
  return (
    <>
      {!!currentIntegration && (
        <HeaderSlot name="sub">
          {currentIntegration.name}
          {!!options.length &&
            `, ${options.find((p) => p.key === keys)?.value}`}
        </HeaderSlot>
      )}
      <HeaderSlot name="tools">
        <div className="glass-segments mobile:w-full">
          {options.map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => setKey(option.key)}
              aria-pressed={option.key === keys}
              className="mobile:flex-1"
            >
              {option.value}
            </button>
          ))}
        </div>
      </HeaderSlot>
      <div
        className={clsx(
          'glass shrink-0 p-[20px] mobile:p-[12px] flex flex-col gap-[20px] mobile:w-full',
          collapseMenu === '1' ? 'group sidebar w-[88px]' : 'w-[240px]'
        )}
      >
        <div className="flex items-center mobile:hidden">
          <h2 className="group-[.sidebar]:hidden flex-1 text-[16px] font-[500]">
            {t('channels')}
          </h2>
          <button
            type="button"
            aria-label={t('collapse_channels', 'Collapse channels')}
            onClick={() => setCollapseMenu(collapseMenu === '1' ? '0' : '1')}
            className="group-[.sidebar]:rotate-[180deg] group-[.sidebar]:mx-auto rounded-full hover:bg-glassCard w-[28px] h-[28px] flex items-center justify-center"
          >
            <svg width="7" height="13" viewBox="0 0 7 13" fill="none">
              <path
                d="M6 11.5L1 6.5L6 1.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
        <div className="flex flex-col gap-[20px] mobile:flex-row mobile:gap-[4px] mobile:overflow-x-auto scrollbar scrollbar-thumb-glassLine scrollbar-track-transparent">
          {groups.map(([client, channels]) => (
            <div
              key={client}
              className="flex flex-col gap-[4px] mobile:flex-row"
            >
              {!!client && (
                <div className="text-[13px] text-glassMuted truncate group-[.sidebar]:hidden mobile:hidden">
                  {client}
                </div>
              )}
              {channels.map((integration) => (
                <button
                  key={integration.id}
                  type="button"
                  aria-label={integration.name}
                  aria-pressed={currentIntegration.id === integration.id}
                  onClick={() => {
                    if (integration.refreshNeeded) {
                      toaster.show(
                        'Please refresh the integration from the calendar',
                        'warning'
                      );
                      return;
                    }
                    setRefresh(true);
                    setTimeout(() => {
                      setRefresh(false);
                    }, 10);
                    setCurrent(integration.id);
                  }}
                  className={clsx(
                    'flex gap-[12px] items-center h-[48px] px-[8px] -mx-[8px] group-[.sidebar]:mx-0 group-[.sidebar]:justify-center mobile:mx-0 rounded-[14px] mobile:shrink-0 text-start transition-colors',
                    currentIntegration.id === integration.id
                      ? 'bg-glassCard'
                      : 'hover:bg-glassCard',
                    integration.disabled && 'opacity-50'
                  )}
                >
                  <div className="relative shrink-0">
                    <ImageWithFallback
                      fallbackSrc={`/icons/platforms/${integration.identifier}.png`}
                      src={integration.picture}
                      className="rounded-full min-w-[32px] min-h-[32px] object-cover"
                      alt={integration.identifier}
                      width={32}
                      height={32}
                    />
                    <SafeImage
                      src={`/icons/platforms/${integration.identifier}.png`}
                      className="rounded-full absolute z-10 -bottom-[3px] -end-[4px]"
                      alt={integration.identifier}
                      width={16}
                      height={16}
                    />
                    {(integration.inBetweenSteps ||
                      integration.refreshNeeded) && (
                      <div className="absolute -start-[4px] -top-[4px] z-[2] w-[16px] h-[16px] rounded-full bg-red-600 text-white text-[11px] font-[600] flex justify-center items-center">
                        !
                      </div>
                    )}
                  </div>
                  <span className="truncate group-[.sidebar]:hidden mobile:hidden">
                    {integration.name}
                  </span>
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="flex-1 min-w-0">
        {!!options.length && !!keys && !!currentIntegration && !refresh && (
          <RenderAnalytics integration={currentIntegration} date={keys} />
        )}
      </div>
    </>
  );
};
