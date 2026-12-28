'use client';

import React, {
  FC,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useMediaQuery } from '@mantine/hooks';
import useSWR, { useSWRConfig } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  useFeatures,
  useVariables,
} from '@gitroom/react/helpers/variable.context';
import { loadStripe, Stripe } from '@stripe/stripe-js';
import { OrganizationSelector } from '@gitroom/frontend/components/layout/organization.selector';
import { LanguageComponent } from '@gitroom/frontend/components/layout/language.component';
import { AttachToFeedbackIcon } from '@gitroom/frontend/components/new-layout/sentry.feedback.component';
import NotificationComponent from '@gitroom/frontend/components/notifications/notification.component';
import dynamic from 'next/dynamic';
import { LogoTextComponent } from '@gitroom/frontend/components/ui/logo-text.component';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { capitalize } from 'lodash';
import clsx from 'clsx';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { CheckIconComponent } from '@gitroom/frontend/components/ui/check.icon.component';
import {
  FAQComponent,
  FAQSection,
} from '@gitroom/frontend/components/billing/faq.component';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useDubClickId } from '@gitroom/frontend/components/layout/dubAnalytics';
import useCookie from 'react-use-cookie';
import { LogoutComponent } from '@gitroom/frontend/components/layout/logout.component';
import { DeveloperIconComponent } from '@gitroom/frontend/components/developer/developer.icon.component';
import { InvoicesComponent } from '@gitroom/frontend/components/layout/invoices.component';
import {
  FoundingOfferBanner,
  FoundingSeatsTaken,
  type FoundingOffer,
} from '@gitroom/frontend/components/billing/founding.offer.banner';
import { useFoundingCheckout } from '@gitroom/frontend/components/billing/use.founding.checkout';
import {
  FoundingPill,
  FoundingPriceLine,
  PriceFigure,
  foundingPrice,
} from '@gitroom/frontend/components/billing/founding.price';
import {
  InvitationCard,
  type Invite,
} from '@gitroom/frontend/components/billing/invitation.card';
import { useInviteCode } from '@gitroom/frontend/components/billing/invite.code';

const ModeComponent = dynamic(
  () => import('@gitroom/frontend/components/layout/mode.component'),
  {
    ssr: false,
  }
);

const EmbeddedBilling = dynamic(
  () =>
    import('@gitroom/frontend/components/billing/embedded.billing').then(
      (mod) => mod.EmbeddedBilling
    ),
  {
    ssr: false,
  }
);

export const FirstBillingComponent = () => {
  const { stripeClient } = useVariables();
  const user = useUser();
  const dub = useDubClickId();
  const [stripe, setStripe] = useState<null | Promise<Stripe>>(null);
  const [stripeFailed, setStripeFailed] = useState(false);
  const [tier, setTier] = useState('STANDARD');
  const [period, setPeriod] = useState('MONTHLY');
  const fetch = useFetch();
  const { mutate } = useSWRConfig();
  const t = useT();
  const [datafast_visitor_id] = useCookie('datafast_visitor_id', '');
  const [datafast_session_id] = useCookie('datafast_session_id', '');
  const [fbc] = useCookie('_fbc', '');
  const [fbp] = useCookie('_fbp', '');
  const { code, setCode } = useInviteCode();
  const checkoutKey = `/billing-${tier}-${period}-${code}`;

  useEffect(() => {
    if (stripeClient) {
      const stripePromise = loadStripe(stripeClient);
      stripePromise.catch(() => setStripeFailed(true));
      setStripe(stripePromise);
    }
  }, []);

  const loadCheckout = useCallback(async () => {
    return (
      await fetch('/billing/embedded', {
        method: 'POST',
        body: JSON.stringify({
          billing: tier,
          period: period,
          ...(datafast_visitor_id && datafast_session_id
            ? { datafast_visitor_id, datafast_session_id }
            : {}),
          ...(dub ? { dub } : {}),
          ...(fbc ? { fbc } : {}),
          ...(fbp ? { fbp } : {}),
          ...(code ? { influencerCode: code } : {}),
        }),
      })
    ).json();
  }, [tier, period, code]);

  const { data, isLoading, isValidating } = useSWR(checkoutKey, loadCheckout, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    refreshWhenOffline: false,
    refreshWhenHidden: false,
  });

  // Polar returns { url } — redirect directly to hosted checkout
  useEffect(() => {
    if (data?.url) {
      window.location.href = data.url;
    }
  }, [data?.url]);

  useEffect(() => {
    if (data?.blocked) {
      mutate('/user/self');
    }
  }, [data?.blocked, mutate]);

  const price = useMemo(
    () => Object.entries(pricing).filter(([key, value]) => key !== 'FREE'),
    []
  );

  const founding: FoundingOffer | undefined = data?.founding;
  const reloadCheckout = useCallback(() => mutate(checkoutKey), [checkoutKey]);
  const { seatsTaken, seatsLeft, seatsTotal, reserveSeat, percents } =
    useFoundingCheckout(founding, reloadCheckout);

  // Kept while another plan loads, so the card doesn't blink away.
  const lastInvitation = useRef<{
    code: string;
    invite: Invite;
    founding?: FoundingOffer;
  }>(undefined);
  if (data?.invite) {
    lastInvitation.current = { code, invite: data.invite, founding };
  }
  const invitation =
    !data && lastInvitation.current?.code === code
      ? lastInvitation.current
      : { invite: data?.invite as Invite | undefined, founding };
  const { invite } = invitation;
  // One discount per checkout: the founding price, or else the code's.
  const discount = founding
    ? { percent: founding.percent }
    : invite?.percent
    ? { percent: invite.percent, label: invite.code }
    : undefined;
  const priceFor = (full: number) => foundingPrice(full, discount?.percent);
  const card = useRef<HTMLDivElement>(null);
  const typedCode = useRef(false);
  // On one column an accepted code moves the card up, away from the field.
  useEffect(() => {
    if (invite && typedCode.current) {
      typedCode.current = false;
      card.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [invite]);
  const submitCode = (next: string) => {
    // The same code again, after a failed check.
    if (next.trim().toUpperCase() === code) {
      reloadCheckout();
    }
    typedCode.current = !!next;
    setCode(next);
  };
  const checkoutReady = !isLoading && data?.client_secret && stripe;

  // One column (the `tablet` screen): who invited them comes before the plans.
  const oneColumn = useMediaQuery('(max-width: 1300px)', false, {
    getInitialValueInEffect: false,
  });
  const inviteOnTop = oneColumn && !!invite;
  const invitationCard = (
    <div ref={card} className="mt-[14px] flex flex-col">
      <InvitationCard
        code={code}
        onCode={submitCode}
        loading={!checkoutReady || isValidating}
        invite={invite}
        problem={data?.inviteProblem}
        yearly={period === 'YEARLY'}
        seatsTaken={seatsTaken}
        founding={
          invitation.founding && (
            <FoundingOfferBanner
              offer={invitation.founding}
              left={seatsLeft}
              total={seatsTotal}
              attached={!!invite}
            />
          )
        }
      />
    </div>
  );

  const JoinOver = () => {
    return (
      <>
        <div className="text-[46px] font-[600] leading-[110%] tablet:text-[36px] mobile:!text-[30px] whitespace-pre-line text-balance">
          {t(
            'billing_hero_headline',
            'Grow Your Social Presence with Postaryx'
          )}
        </div>

        {!!user?.allowTrial && (
          <div className="flex mt-[32px] mb-[10px] gap-[15px] tablet:mt-[32px] tablet:mb-[32px] text-[16px] font-[500] mobile:flex-col">
            <div className="flex gap-[8px]">
              <div>
                <CheckIconComponent />
              </div>
              <div>{t('billing_trial_length', '7-day free trial')}</div>
            </div>
            <div className="flex-1 flex gap-[8px] justify-center mobile:justify-start">
              <div>
                <CheckIconComponent />
              </div>
              <div>
                {t(
                  'billing_trial_no_charge',
                  'Payment method required, no charge during the trial'
                )}
              </div>
            </div>
            <div className="flex gap-[8px]">
              <div>
                <CheckIconComponent />
              </div>
              <div>
                {t('billing_trial_cancel', 'Cancel anytime from settings')}
              </div>
            </div>
          </div>
        )}
      </>
    );
  };

  return (
    <div className="blurMe flex flex-1 flex-col bg-newBgColorInner pb-[60px] mobile:pb-[100px]">
      <div className="h-[92px] px-[80px] tablet:px-[32px] mobile:!px-[16px] py-[20px] flex border-b border-newColColor">
        <div className="flex-1 flex items-center text-textColor">
          <LogoTextComponent />
        </div>
        <div className="flex items-center">
          <div className="flex gap-[20px] text-textItemBlur">
            <OrganizationSelector />
            <InvoicesComponent />
            <div className="hover:text-newTextColor">
              <ModeComponent />
            </div>
            <div className="w-[1px] h-[20px] bg-blockSeparator" />
            <LanguageComponent />
            <div className="w-[1px] h-[20px] bg-blockSeparator" />
            <AttachToFeedbackIcon />
            <DeveloperIconComponent />
            {/*<NotificationComponent />*/}
            <div className="hover:text-newTextColor">
              {user?.tier.current === 'FREE' && (
                <LogoutComponent isIcon={true} />
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="flex px-[80px] tablet:px-[32px] mobile:!px-[16px] flex-1 flex-row tablet:flex-none tablet:flex-col-reverse">
        <div className="flex-1 py-[40px] tablet:pt-[80px] flex flex-col pe-[40px] tablet:pe-0">
          <div className="block tablet:hidden">
            <JoinOver />
          </div>
          {data?.blocked ? (
            <div className="mt-[24px] p-[24px] rounded-[20px] border-[1.5px] border-newColColor text-[16px] font-[500]">
              {t(
                'billing_other_account_subscribed',
                'Another account with this email already has an active subscription. Please log off and sign in to that account to manage your subscription.'
              )}
            </div>
          ) : stripeFailed ? (
            <div className="mt-[24px] p-[24px] rounded-[20px] border-[1.5px] border-newColColor text-[16px] font-[500]">
              {t(
                'billing_stripe_load_failed',
                'The payment form could not be loaded. Please disable ad blockers or privacy extensions for this page and reload.'
              )}
            </div>
          ) : (
            <>
              {seatsTaken && !founding && !invite && checkoutReady && (
                <FoundingSeatsTaken />
              )}
              {!inviteOnTop && invitationCard}
              {checkoutReady ? (
                <EmbeddedBilling
                  stripe={stripe}
                  secret={data.client_secret}
                  showCoupon={period === 'MONTHLY' && !discount}
                  autoApplyCoupon={data.auto_apply_coupon}
                  beforeConfirm={reserveSeat}
                />
              ) : (
                <LoadingComponent />
              )}
            </>
          )}
        </div>
        <div className="flex flex-col ps-[40px] tablet:!ps-[0] border-l border-newColColor py-[40px] mobile:!pt-[24px] tablet:border-none tablet:pb-0">
          <div className="top-[20px] sticky">
            <div className="hidden tablet:block">
              <JoinOver />
            </div>
            {inviteOnTop && invitationCard}
            <div className="flex mb-[24px] mobile:flex-col">
              <div className="flex-1 text-[24px] font-[700]">
                {t('billing_choose_plan', 'Choose a Plan')}
              </div>
              <div className="h-[44px] px-[6px] mobile:px-0 flex items-center justify-center mobile:justify-start gap-[12px] border border-newColColor rounded-[12px] select-none">
                <div
                  className={clsx(
                    'h-[32px] mobile:flex-1 rounded-[6px] text-[16px] px-[12px] flex justify-center items-center',
                    period === 'MONTHLY'
                      ? 'bg-boxFocused text-newTextColor'
                      : 'cursor-pointer'
                  )}
                  onClick={() => setPeriod('MONTHLY')}
                >
                  {t('billing_monthly', 'Monthly')}
                  {percents && (
                    <FoundingPill
                      percent={percents.MONTHLY}
                      active={period === 'MONTHLY'}
                    />
                  )}
                </div>
                <div
                  className={clsx(
                    'gap-[10px] h-[32px] mobile:flex-1 rounded-[6px] text-[16px] px-[12px] flex justify-center items-center',
                    period === 'YEARLY'
                      ? 'bg-boxFocused text-newTextColor'
                      : 'cursor-pointer'
                  )}
                  onClick={() => setPeriod('YEARLY')}
                >
                  <div>{t('billing_yearly', 'Yearly')}</div>
                  {percents ? (
                    <FoundingPill
                      percent={percents.YEARLY}
                      active={period === 'YEARLY'}
                    />
                  ) : (
                    <div className="bg-[#AA0FA4] text-[white] px-[8px] rounded-[4px] mobile:hidden">
                      {t('billing_20_percent_off', '20% Off')}
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-[16px] mobile:!grid-cols-2 mobile:gap-[8px] tablet:grid-cols-4">
              {price.map(
                ([key, value]) => (
                  <div
                    onClick={() => setTier(key)}
                    key={key}
                    className={clsx(
                      'cursor-pointer select-none w-full p-[24px] tablet:p-[15px] rounded-[20px] flex flex-col',
                      discount
                        ? 'min-h-[138px] tablet:min-h-[124px]'
                        : 'h-[138px] tablet:h-[124px]',
                      key === tier
                        ? 'border-[1.5px] border-btnPrimary'
                        : 'border-[1.5px] border-newColColor'
                    )}
                  >
                    <div className="text-[20px] mobile:text-[18px] font-[500]">
                      {capitalize(key)}
                    </div>
                    <div className="whitespace-nowrap text-[24px] mobile:text-[18px] font-[400] tabular-nums">
                      <PriceFigure
                        price={priceFor(
                          value[
                            period === 'MONTHLY' ? 'month_price' : 'year_price'
                          ]
                        )}
                      />{' '}
                      <span className="text-[15px] text-newTextColor/70">
                        {period === 'MONTHLY'
                          ? t('billing_per_month', '/ month')
                          : t('billing_per_year', '/ year')}
                      </span>
                    </div>
                    {discount && (
                      <div className="mt-[4px]">
                        <FoundingPriceLine
                          regular={
                            value[
                              period === 'MONTHLY'
                                ? 'month_price'
                                : 'year_price'
                            ]
                          }
                          {...discount}
                        />
                      </div>
                    )}
                  </div>
                ),
                []
              )}
            </div>
            <div className="flex flex-col mt-[54px] gap-[24px] tablet:mt-[40px]">
              <div className="text-[24px] font-[700]">
                {t('billing_features', 'Features')}
              </div>
              <BillingFeatures tier={tier} />
            </div>
            <div className="flex flex-col mobile:hidden tablet:hidden">
              {/*<div>asd</div>*/}
              <FAQComponent />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

type FeatureItem = {
  key: string;
  defaultValue: string;
  prefix?: string | number;
};

export const useBillingFeatures = (tier: string) => {
  const t = useT();
  const { aiAgent, clipping } = useFeatures();
  const features = useMemo(() => {
    const currentPricing = pricing[tier];
    const channelsOr = currentPricing.channel;
    const list: FeatureItem[] = [];

    list.push({
      key: channelsOr === 1 ? 'billing_channel' : 'billing_channels',
      defaultValue: channelsOr === 1 ? 'channel' : 'channels',
      prefix: channelsOr,
    });

    list.push({
      key: 'billing_posts_per_month',
      defaultValue: 'posts per month',
      prefix:
        currentPricing.posts_per_month > 10000
          ? 'unlimited'
          : currentPricing.posts_per_month,
    });

    if (currentPricing.team_members) {
      list.push({
        key: 'billing_unlimited_team_members',
        defaultValue: 'Unlimited team members',
      });
    }
    if (currentPricing.client_approvals) {
      list.push({
        key: 'billing_client_approvals',
        defaultValue: 'Client approvals',
      });
    }
    if (currentPricing?.ai) {
      list.push({
        key: 'billing_ai_auto_complete',
        defaultValue: 'AI auto-complete',
      });
      if (aiAgent) {
        list.push({ key: 'billing_ai_copilots', defaultValue: 'AI copilots' });
      }
      list.push({
        key: 'billing_ai_autocomplete',
        defaultValue: 'AI Autocomplete',
      });
    }
    list.push({
      key: 'billing_advanced_picture_editor',
      defaultValue: 'Advanced Picture Editor',
    });
    if (currentPricing?.image_generator) {
      list.push({
        key: 'billing_ai_images_per_month',
        defaultValue: 'AI Images per month',
        prefix: currentPricing?.image_generation_count,
      });
    }
    if (currentPricing?.generate_videos) {
      list.push({
        key: 'billing_ai_videos_per_month',
        defaultValue: 'AI Videos per month',
        prefix: currentPricing?.generate_videos,
      });
    }
    if (clipping && currentPricing?.clipping_minutes) {
      list.push({
        key: 'billing_clipping_minutes_per_month',
        defaultValue: 'minutes of AI video clipping per month',
        prefix: currentPricing?.clipping_minutes,
      });
    }
    return list;
  }, [tier, aiAgent, clipping]);

  const renderFeature = (feature: FeatureItem) => {
    const translatedText = t(feature.key, feature.defaultValue);
    if (feature.prefix === 'unlimited') {
      return `${t('billing_unlimited', 'Unlimited')} ${translatedText}`;
    }
    if (feature.prefix !== undefined) {
      return `${feature.prefix} ${translatedText}`;
    }
    return translatedText;
  };

  return features.map((feature) => ({
    key: feature.key,
    label: renderFeature(feature),
  }));
};

export const BillingFeatures: FC<{ tier: string }> = ({ tier }) => {
  const features = useBillingFeatures(tier);

  return (
    <div className="grid grid-cols-2 mobile:grid-cols-1 gap-y-[8px] gap-x-[32px]">
      {features.map((feature) => (
        <div key={feature.key} className="flex items-center gap-[8px]">
          <div>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="17"
              height="17"
              viewBox="0 0 17 17"
              fill="none"
            >
              <path
                d="M11.825 0H4.84167C1.80833 0 0 1.80833 0 4.84167V11.8167C0 14.8583 1.80833 16.6667 4.84167 16.6667H11.8167C14.85 16.6667 16.6583 14.8583 16.6583 11.825V4.84167C16.6667 1.80833 14.8583 0 11.825 0ZM12.3167 6.41667L7.59167 11.1417C7.475 11.2583 7.31667 11.325 7.15 11.325C6.98333 11.325 6.825 11.2583 6.70833 11.1417L4.35 8.78333C4.10833 8.54167 4.10833 8.14167 4.35 7.9C4.59167 7.65833 4.99167 7.65833 5.23333 7.9L7.15 9.81667L11.4333 5.53333C11.675 5.29167 12.075 5.29167 12.3167 5.53333C12.5583 5.775 12.5583 6.16667 12.3167 6.41667Z"
                fill="currentColor"
              />
            </svg>
          </div>
          <div>{feature.label}</div>
        </div>
      ))}
    </div>
  );
};
