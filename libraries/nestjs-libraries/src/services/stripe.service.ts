import Stripe from 'stripe';
import { BadRequestException } from '@nestjs/common';
import { Organization, SubscriptionStatus, User } from '@prisma/client';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { BillingSubscribeDto } from '@gitroom/nestjs-libraries/dtos/billing/billing.subscribe.dto';
import { groupBy } from 'lodash';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { TrackService } from '@gitroom/nestjs-libraries/track/track.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { BillingEventsService } from '@gitroom/nestjs-libraries/database/prisma/billing-events/billing.events.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { isBillingEnabled } from '@gitroom/helpers/utils/is.billing.enabled';
import {
  PaymentInvoice,
  PaymentPlatform,
  PaymentProvider,
  PaymentProviderAbstract,
} from '@gitroom/nestjs-libraries/services/payment/payment.provider.interface';
import { STRIPE_PROVIDER } from '@gitroom/nestjs-libraries/services/payment/payment.providers';
import { FoundingSeatService } from '@gitroom/nestjs-libraries/database/prisma/founding-seats/founding.seat.service';
import {
  InfluencerService,
  InviteProblem,
} from '@gitroom/nestjs-libraries/database/prisma/influencers/influencer.service';

// Pinned explicitly rather than inheriting whatever the installed stripe-node
// happens to pin. The Stripe webhook endpoint must be configured with this same
// version — event payload shapes are version-dependent, and a mismatch fails
// silently (e.g. paymentSucceeded() reads invoice.parent.subscription_details,
// which does not exist on older versions, so it early-returns { ok: true }).
// Bumping this means bumping the webhook endpoint's API version in the Stripe
// dashboard in the same change. See docs/billing-current-state.md.
const STRIPE_API_VERSION = '2026-02-25.clover';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || 'sk_nothing', {
  apiVersion: STRIPE_API_VERSION,
});

// Money only ever flows back to a customer through refundCharges(), which is
// superadmin-only. Nothing in here — cancellation, downgrade, trial end, failed
// payment — may issue a refund on its own. When a plan change leaves the
// customer owed something, it becomes credit against the next invoice, never
// cash back to the card. See docs/billing-refund-policy.md.
// status answers one question only: what is the gateway doing with this
// subscription's money right now. Whether the customer has asked to cancel is a
// separate fact and lives in Subscription.cancelAt — a cancelled subscription is
// still ACTIVE and still fully entitled until that date, and conflating the two
// would make `status === 'ACTIVE'` cut a paid-up customer off early.
const stripeStatusMap: Record<Stripe.Subscription.Status, SubscriptionStatus> = {
  trialing: 'TRIALING',
  active: 'ACTIVE',
  past_due: 'PAST_DUE',
  unpaid: 'PAST_DUE',
  canceled: 'EXPIRED',
  incomplete: 'FAILED',
  incomplete_expired: 'FAILED',
  // We never call pause_collection, so this is unreachable today. If pausing is
  // ever introduced it needs a state of its own rather than this approximation.
  paused: 'CANCELED',
};

const toSubscriptionStatus = (
  subscription: Pick<Stripe.Subscription, 'status'>
): SubscriptionStatus => stripeStatusMap[subscription.status] || 'ACTIVE';

// Another live subscription of the same customer came first: this one is the
// duplicate that createSubscription cancels.
const isLaterDuplicate = (
  live: Pick<Stripe.Subscription, 'id' | 'created'>[],
  subscription: Pick<Stripe.Subscription, 'id' | 'created'>
) =>
  live.some(
    (f) =>
      f.id !== subscription.id &&
      (f.created < subscription.created ||
        (f.created === subscription.created && f.id < subscription.id))
  );

export interface FoundingCoupon {
  id: string;
  percent: number;
}
type FoundingCoupons = Partial<Record<'MONTHLY' | 'YEARLY', FoundingCoupon>>;
const FOUNDING_COUPONS_CACHE_MS = 5 * 60_000;
// Stripe's minimum is 30 minutes; the seat reservation outlives it.
const FOUNDING_HOSTED_SESSION_SECONDS = 31 * 60;

/** An accepted influencer code; percent is what this customer gets from it. */
interface CheckoutInvite {
  influencerId: string;
  code: string;
  name: string;
  percent: number;
  couponId?: string;
}
type InviteResult =
  | { invite: CheckoutInvite }
  | { problem: InviteProblem | 'try_again' };

// The browser may only send a code. The influencer fields on a subscription
// decide who gets credit, so they are written by us alone.
const withoutInfluencerFields = (body: BillingSubscribeDto) => {
  const {
    influencerCode,
    influencerId,
    influencerPercent,
    ...rest
  } = body as BillingSubscribeDto & Record<string, unknown>;
  return rest as BillingSubscribeDto;
};

@PaymentProvider({ provider: STRIPE_PROVIDER })
export class StripeService extends PaymentProviderAbstract {
  platform: PaymentPlatform = 'web';

  constructor(
    private _subscriptionService: SubscriptionService,
    private _organizationService: OrganizationService,
    private _userService: UsersService,
    private _trackService: TrackService,
    private _billingEventsService: BillingEventsService,
    private _notificationService: NotificationService,
    private _foundingSeatService: FoundingSeatService,
    private _influencerService: InfluencerService
  ) {
    super();
  }

  private async orgIdByCustomer(customerId: string) {
    const org = await this._organizationService.getOrgByCustomerId(customerId);
    return org?.id;
  }

  private async record(
    customerId: string,
    event: Omit<
      Parameters<BillingEventsService['record']>[0],
      'organizationId' | 'provider'
    >
  ) {
    const organizationId = await this.orgIdByCustomer(customerId);
    if (!organizationId) {
      return;
    }

    await this._billingEventsService.record({
      ...event,
      organizationId,
      provider: 'stripe',
    });
  }
  validateRequest(rawBody: Buffer, signature: string, endpointSecret: string) {
    return stripe.webhooks.constructEvent(rawBody, signature, endpointSecret);
  }

  validateWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>
  ) {
    return this.validateRequest(
      rawBody,
      headers['stripe-signature'] as string,
      process.env.STRIPE_SIGNING_KEY
    );
  }

  async processWebhook(event: Stripe.Event) {
    // Postaryx: our checkouts tag metadata.service = 'postaryx' (upstream:
    // 'gitroom'). Invoice and dispute objects do not carry our subscription
    // metadata, so the "is this ours?" guard below cannot apply to them; they
    // are resolved to an organization by customer id instead.
    const bypassesMetadataCheck = [
      'invoice.payment_succeeded',
      'invoice.payment_failed',
      'charge.dispute.created',
      'charge.dispute.closed',
    ];

    // Maybe it comes from another stripe webhook
    if (
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      event?.data?.object?.metadata?.service !== 'postaryx' &&
      !bypassesMetadataCheck.includes(event.type)
    ) {
      return { ok: true };
    }

    switch (event.type) {
      case 'invoice.payment_succeeded':
        return this.paymentSucceeded(event);
      case 'invoice.payment_failed':
        return this.paymentFailed(event);
      case 'charge.dispute.created':
        return this.disputeCreated(event);
      case 'charge.dispute.closed':
        return this.disputeClosed(event);
      case 'customer.subscription.created':
        return this.createSubscription(event);
      case 'customer.subscription.updated':
        return this.updateSubscription(event);
      case 'customer.subscription.deleted':
        return this.deleteSubscription(event);
      default:
        return { ok: true };
    }
  }

  async checkValidCard(
    event:
      | Stripe.CustomerSubscriptionCreatedEvent
      | Stripe.CustomerSubscriptionUpdatedEvent
  ) {
    if (event.data.object.status === 'incomplete') {
      return false;
    }

    const getOrgFromCustomer =
      await this._organizationService.getOrgByCustomerId(
        event.data.object.customer as string
      );

    if (!getOrgFromCustomer?.allowTrial) {
      return true;
    }

    console.log('Checking card');

    const paymentMethods = await stripe.paymentMethods.list({
      customer: event.data.object.customer as string,
    });

    // find the last one created
    const latestMethod = paymentMethods.data.reduce(
      (prev, current) => {
        if (prev.created < current.created) {
          return current;
        }
        return prev;
      },
      { created: -100 } as Stripe.PaymentMethod
    );

    if (!latestMethod.id) {
      return false;
    }

    try {
      const paymentIntent = await stripe.paymentIntents.create({
        amount: 100,
        currency: 'usd',
        payment_method: latestMethod.id,
        customer: event.data.object.customer as string,
        off_session: true,
        capture_method: 'manual', // Authorize without capturing
        confirm: true, // Confirm the PaymentIntent
      });

      if (paymentIntent.status !== 'requires_capture') {
        console.error('Cant charge');
        await stripe.paymentMethods.detach(paymentMethods.data[0].id);
        await stripe.subscriptions.cancel(event.data.object.id as string);
        return false;
      }

      await stripe.paymentIntents.cancel(paymentIntent.id as string);
      return true;
    } catch (err) {
      try {
        await stripe.paymentMethods.detach(paymentMethods.data[0].id);
        await stripe.subscriptions.cancel(event.data.object.id as string);
      } catch (err) {
        /*dont do anything*/
      }
      return false;
    }
  }

  async createSubscription(event: Stripe.CustomerSubscriptionCreatedEvent) {
    const { uniqueId, billing, period } = event.data.object.metadata as {
      billing: 'STANDARD' | 'PRO';
      period: 'MONTHLY' | 'YEARLY';
      uniqueId: string;
    };

    const liveSubscriptions = await this.getLiveSubscriptions(
      event.data.object.customer as string
    );
    const isDuplicate = isLaterDuplicate(liveSubscriptions, event.data.object);
    if (isDuplicate) {
      if (liveSubscriptions.some((f) => f.id === event.data.object.id)) {
        await stripe.subscriptions.cancel(event.data.object.id);
        // Postaryx: leave an audit record, so support can spot (and refund by
        // hand) a customer who was charged for the duplicate.
        await this.record(event.data.object.customer as string, {
          type: 'SUBSCRIPTION_CANCELED_IMMEDIATELY',
          reference: event.data.object.id,
          description:
            'Duplicate subscription cancelled automatically. No refund issued.',
          payload: { status: event.data.object.status },
        });
      }
      console.log('stripe_duplicate_subscription_cancelled', {
        stripe_event_type: event.type,
        stripe_event_id: event.id,
        stripe_subscription_id: event.data.object.id,
      });
      return { ok: true };
    }

    try {
      const check = await this.checkValidCard(event);
      if (!check) {
        return { ok: false };
      }
    } catch (err) {
      return { ok: false };
    }

    const founding = await this.carriesFoundingCoupon(event.data.object).catch(
      () => false
    );
    await this.foundingSeatStep('hold', async () => {
      if (!founding) {
        return;
      }
      const organizationId = await this.orgIdByCustomer(
        event.data.object.customer as string
      );
      if (organizationId) {
        await this._foundingSeatService.hold(
          organizationId,
          event.data.object.id
        );
      }
    });
    await this.startReferral(event.data.object);

    await this.record(event.data.object.customer as string, {
      type: 'SUBSCRIPTION_CREATED',
      reference: event.data.object.id,
      description: `${billing} ${period} — ${event.data.object.status}`,
      payload: {
        status: event.data.object.status,
        billing,
        period,
        trial_end: event.data.object.trial_end,
      },
    });

    const result = await this._subscriptionService.createOrUpdateSubscription(
      STRIPE_PROVIDER,
      event.data.object.status !== 'active',
      uniqueId,
      event.data.object.customer as string,
      pricing[billing].channel!,
      billing,
      period,
      event.data.object.cancel_at,
      toSubscriptionStatus(event.data.object)
    );

    if (event.data.object.status === 'trialing') {
      const fullPrice =
        pricing[billing][period === 'YEARLY' ? 'year_price' : 'month_price'];
      const foundingPercent = founding
        ? (await this.getFoundingCoupons())[period]?.percent ?? 0
        : 0;
      const discountPercent =
        foundingPercent ||
        Number(event.data.object.metadata.influencerPercent) ||
        0;
      this.trackSubscription(
        event.data.object.metadata,
        event.data.object.id,
        TrackEnum.StartTrial,
        { value: fullPrice * (1 - discountPercent / 100) }
      ).catch((err) => {});
    }

    return result;
  }
  async updateSubscription(event: Stripe.CustomerSubscriptionUpdatedEvent) {
    const { uniqueId, billing, period } = event.data.object.metadata as {
      billing: 'STANDARD' | 'PRO';
      period: 'MONTHLY' | 'YEARLY';
      uniqueId: string;
    };

    const check = await this.checkValidCard(event);
    if (!check) {
      return { ok: false };
    }

    await this.record(event.data.object.customer as string, {
      type: 'SUBSCRIPTION_UPDATED',
      reference: event.data.object.id,
      description: `${billing} ${period} — ${event.data.object.status}`,
      payload: {
        status: event.data.object.status,
        billing,
        period,
        cancel_at_period_end: event.data.object.cancel_at_period_end,
        cancel_at: event.data.object.cancel_at,
      },
    });

    return this._subscriptionService.createOrUpdateSubscription(
      STRIPE_PROVIDER,
      event.data.object.status !== 'active',
      uniqueId,
      event.data.object.customer as string,
      pricing[billing].channel!,
      billing,
      period,
      event.data.object.cancel_at,
      toSubscriptionStatus(event.data.object)
    );
  }

  async deleteSubscription(event: Stripe.CustomerSubscriptionDeletedEvent) {
    const customer = event.data.object.customer as string;

    await this.foundingSeatStep('release', () =>
      this._foundingSeatService.release(event.data.object.id)
    );

    await this.record(customer, {
      type: 'SUBSCRIPTION_DELETED',
      reference: event.data.object.id,
      description: `Subscription ended (${event.data.object.status})`,
      payload: {
        status: event.data.object.status,
        ended_at: event.data.object.ended_at,
        cancellation_details: event.data.object.cancellation_details,
      },
    });

    // Upstream: another live subscription of this customer (a duplicate that
    // won the race) keeps the org on its plan instead of dropping it to FREE.
    const [survivor] = await this.getLiveSubscriptions(customer);
    if (!survivor) {
      // Terminal state, by why it ended: FAILED when Stripe gave up collecting,
      // CANCELED when someone deliberately ended it, EXPIRED when the period
      // simply ran out. None of the three refunds anything.
      const reason = event.data.object.cancellation_details?.reason;
      const terminalStatus: SubscriptionStatus =
        event.data.object.status === 'unpaid' ||
        event.data.object.status === 'incomplete_expired' ||
        reason === 'payment_failed'
          ? 'FAILED'
          : reason === 'cancellation_requested'
          ? 'CANCELED'
          : 'EXPIRED';

      await this._subscriptionService.deleteSubscription(
        customer,
        STRIPE_PROVIDER,
        terminalStatus
      );
      return;
    }

    const { uniqueId, billing, period } = survivor.metadata as {
      billing: 'STANDARD' | 'PRO';
      period: 'MONTHLY' | 'YEARLY';
      uniqueId: string;
    };
    console.log('stripe_subscription_deleted_survivor_kept', {
      stripe_event_type: event.type,
      stripe_event_id: event.id,
      stripe_subscription_id: event.data.object.id,
      stripe_survivor_id: survivor.id,
      outcome: pricing[billing] && period ? 'resynced' : 'metadata_missing',
    });
    if (!pricing[billing] || !period) {
      return;
    }

    return this._subscriptionService.createOrUpdateSubscription(
      STRIPE_PROVIDER,
      survivor.status !== 'active',
      uniqueId,
      customer,
      pricing[billing].channel!,
      billing,
      period,
      survivor.cancel_at,
      toSubscriptionStatus(survivor)
    );
  }

  /**
   * A renewal charge failed. Stripe keeps retrying on its own dunning schedule;
   * our job is to reflect PAST_DUE in our own state, leave a record, and tell the
   * customer. No money moves here in either direction.
   */
  async paymentFailed(event: Stripe.InvoicePaymentFailedEvent) {
    const invoice = event.data.object;
    const customer =
      typeof invoice.customer === 'string'
        ? invoice.customer
        : invoice.customer?.id;

    if (!customer) {
      return { ok: true };
    }

    const organizationId = await this.orgIdByCustomer(customer);
    if (!organizationId) {
      return { ok: true };
    }

    await this._billingEventsService.record({
      organizationId,
      provider: 'stripe',
      type: 'PAYMENT_FAILED',
      reference: invoice.id,
      amount: invoice.amount_due,
      currency: invoice.currency,
      description: 'Renewal payment failed',
      payload: {
        attempt_count: invoice.attempt_count,
        next_payment_attempt: invoice.next_payment_attempt,
        billing_reason: invoice.billing_reason,
        hosted_invoice_url: invoice.hosted_invoice_url,
      },
    });

    await this._subscriptionService.setSubscriptionStatus(customer, 'PAST_DUE');

    try {
      await this._notificationService.inAppNotification(
        organizationId,
        'Payment failed',
        `We couldn't process your latest payment. Please update your payment method to keep your subscription active.${
          invoice.hosted_invoice_url
            ? ` You can pay the open invoice here: ${invoice.hosted_invoice_url}`
            : ''
        }`,
        true,
        false,
        'info'
      );
    } catch (err) {
      console.error('Failed to notify org about failed payment', err);
    }

    return { ok: true };
  }

  async disputeCreated(event: Stripe.ChargeDisputeCreatedEvent) {
    const dispute = event.data.object;
    await this.recordDispute(dispute, 'DISPUTE_CREATED');
    return { ok: true };
  }

  async disputeClosed(event: Stripe.ChargeDisputeClosedEvent) {
    const dispute = event.data.object;
    await this.recordDispute(dispute, 'DISPUTE_CLOSED');
    return { ok: true };
  }

  private async recordDispute(
    dispute: Stripe.Dispute,
    type: 'DISPUTE_CREATED' | 'DISPUTE_CLOSED'
  ) {
    const chargeId =
      typeof dispute.charge === 'string' ? dispute.charge : dispute.charge?.id;

    let customer: string | undefined;
    try {
      if (chargeId) {
        const charge = await stripe.charges.retrieve(chargeId);
        customer =
          typeof charge.customer === 'string'
            ? charge.customer
            : charge.customer?.id;
      }
    } catch (err) {
      console.error('Could not resolve customer for dispute', dispute.id, err);
    }

    if (!customer) {
      return;
    }

    await this.record(customer, {
      type,
      reference: dispute.id,
      amount: dispute.amount,
      currency: dispute.currency,
      description: `Dispute ${dispute.status} (${dispute.reason})`,
      payload: {
        charge: chargeId,
        status: dispute.status,
        reason: dispute.reason,
        evidence_due_by: dispute.evidence_details?.due_by,
      },
    });
  }

  // After a login swap, move each Stripe customer's email to the login that
  // now owns it. Owner-only so a member's switch can't rewrite a shared org's
  // billing email, deduped per customer, and skipping admin-granted
  // subscriptions (their paymentId is a user id, not a `cus_...` customer).
  async syncCustomerEmailsAfterSwitch(
    accounts: { id: string; email: string }[]
  ) {
    if (!isBillingEnabled()) {
      return;
    }
    const emailByCustomer = new Map<string, string>();
    for (const account of accounts) {
      const organizations = await this._organizationService.getOrgsByUserId(
        account.id
      );
      for (const org of organizations) {
        if (
          org.users?.[0]?.role === 'SUPERADMIN' &&
          org.paymentId?.startsWith('cus_') &&
          !emailByCustomer.has(org.paymentId)
        ) {
          emailByCustomer.set(org.paymentId, account.email);
        }
      }
    }
    await Promise.all(
      [...emailByCustomer].map(([customerId, email]) =>
        stripe.customers
          .update(customerId, {
            email: email.indexOf('@') > -1 ? email : `${email}@postiz.com`,
          })
          .catch(() => {})
      )
    );
  }

  async createOrGetCustomer(organization: Organization) {
    if (organization.paymentId) {
      return organization.paymentId;
    }

    const users = await this._organizationService.getTeam(organization.id);
    const customer = await stripe.customers.create({
      email:
        users.users[0].user.email.indexOf('@') > -1
          ? users.users[0].user.email
          : `${users.users[0].user.email}@postaryx.com`,
      name: organization.name,
    });
    await this._subscriptionService.updateCustomerId(
      organization.id,
      customer.id
    );
    return customer.id;
  }

  async getPackages() {
    // returning empty to test
    return {};
    const products = await stripe.prices.list({
      active: true,
      expand: ['data.tiers', 'data.product'],
      lookup_keys: [
        'standard_monthly',
        'standard_yearly',
        'pro_monthly',
        'pro_yearly',
      ],
    });

    const productsList = groupBy(
      products.data.map((p) => ({
        name: (p.product as Stripe.Product)?.name,
        recurring: p?.recurring?.interval!,
        price: p?.tiers?.[0]?.unit_amount! / 100,
      })),
      'recurring'
    );

    return { ...productsList };
  }

  async prorate(organizationId: string, body: BillingSubscribeDto) {
    const org = await this._organizationService.getOrgById(organizationId);
    const customer = await this.createOrGetCustomer(org!);
    const priceData = pricing[body.billing];
    const allProducts = await stripe.products.list({
      active: true,
      expand: ['data.prices'],
    });

    const findProduct =
      allProducts.data.find(
        (product) => product.name.toUpperCase() === body.billing.toUpperCase()
      ) ||
      (await stripe.products.create({
        active: true,
        name: body.billing,
      }));

    const pricesList = await stripe.prices.list({
      active: true,
      product: findProduct!.id,
    });

    const findPrice =
      pricesList.data.find(
        (p) =>
          p?.recurring?.interval?.toLowerCase() ===
            (body.period === 'MONTHLY' ? 'month' : 'year') &&
          p?.nickname === body.billing + ' ' + body.period &&
          p?.unit_amount ===
            (body.period === 'MONTHLY'
              ? priceData.month_price
              : priceData.year_price) *
              100
      ) ||
      (await stripe.prices.create({
        active: true,
        product: findProduct!.id,
        currency: 'usd',
        nickname: body.billing + ' ' + body.period,
        unit_amount:
          (body.period === 'MONTHLY'
            ? priceData.month_price
            : priceData.year_price) * 100,
        recurring: {
          interval: body.period === 'MONTHLY' ? 'month' : 'year',
        },
      }));

    const currentUserSubscription = {
      data: (
        await stripe.subscriptions.list({
          customer,
          status: 'all',
        })
      ).data.filter((f) => f.status === 'active' || f.status === 'trialing'),
    };

    const existingSubscription = currentUserSubscription.data[0];
    const currentAmount =
      existingSubscription?.items?.data?.[0]?.price?.unit_amount ?? 0;
    const isUpgrade = (findPrice!.unit_amount ?? 0) > currentAmount;

    // Mirror subscribe(): a downgrade uses 'create_prorations', which credits the
    // next renewal invoice and charges nothing today.
    if (!isUpgrade) {
      return { price: 0 };
    }

    // An upgrade uses 'always_invoice' on the existing billing cycle, so preview
    // exactly that — the immediate proration invoice. No billing_cycle_anchor:
    // subscribe() keeps the cycle, and Stripe rejects 'now' with proration_date.
    try {
      const price = await stripe.invoices.createPreview({
        customer,
        subscription: existingSubscription?.id,
        ...(await this.foundingDiscountsFor(organizationId, body.period)),
        subscription_details: {
          proration_behavior: 'always_invoice',
          items: [
            {
              id: existingSubscription?.items?.data?.[0]?.id,
              price: findPrice?.id!,
              quantity: 1,
            },
          ],
        },
      });

      return {
        price: price?.amount_due ? price?.amount_due / 100 : 0,
      };
    } catch (err) {
      // null, not 0: the UI hides the line rather than quoting a free upgrade.
      console.error('Failed to preview proration', organizationId, err);
      return { price: null };
    }
  }

  async getCustomerSubscriptions(organizationId: string) {
    const org = (await this._organizationService.getOrgById(organizationId))!;
    const customer = org.paymentId;
    return stripe.subscriptions.list({
      customer: customer!,
      status: 'all',
    });
  }

  private async getLiveSubscriptions(customer?: string | null) {
    if (!customer || !customer.startsWith('cus_')) {
      return [];
    }

    return (
      await stripe.subscriptions.list({
        customer,
        status: 'all',
        expand: ['data.latest_invoice'],
      })
    ).data.filter(
      (f) =>
        f.status !== 'canceled' &&
        f.status !== 'incomplete' &&
        f.status !== 'incomplete_expired'
    );
  }

  async setToCancel(organizationId: string) {
    const id = makeId(10);
    const org = await this._organizationService.getOrgById(organizationId);
    const customer = await this.createOrGetCustomer(org!);
    const subscriptions = await this.getLiveSubscriptions(customer);

    const sub = subscriptions[0];

    if (!sub) {
      throw new BadRequestException('No active subscription found');
    }

    // If the user is toggling back (un-cancelling), just remove the cancel
    if (sub.cancel_at_period_end) {
      let cancel_at: number | null = null;
      for (const s of subscriptions) {
        const updated = await stripe.subscriptions.update(s.id, {
          cancel_at_period_end: false,
          metadata: { service: 'postaryx', id },
        });
        cancel_at = cancel_at || updated.cancel_at;
      }
      await this._subscriptionService.updateCancelAt(organizationId, cancel_at);

      await this._billingEventsService.record({
        organizationId,
        provider: 'stripe',
        type: 'SUBSCRIPTION_CANCEL_REVERTED',
        reference: sub.id,
        description: 'Scheduled cancellation removed',
      });

      return {
        id,
        cancel_at: cancel_at ? new Date(cancel_at * 1000) : undefined,
      };
    }

    // Check if the latest invoice has a failed payment
    const latestInvoice = sub.latest_invoice as Stripe.Invoice | null;
    const hasFailedPayment =
      sub.status === 'past_due' ||
      latestInvoice?.status === 'open' ||
      latestInvoice?.status === 'uncollectible';

    if (hasFailedPayment) {
      // Payment already failed, so there is no paid period left to honour —
      // cancel immediately. Note the deliberate absence of `prorate: true`:
      // cancelling never returns money, it only stops future charges.
      for (const s of subscriptions) {
        await stripe.subscriptions.cancel(s.id);
      }
      await this._subscriptionService.deleteSubscription(customer, STRIPE_PROVIDER, 'FAILED');

      await this._billingEventsService.record({
        organizationId,
        provider: 'stripe',
        type: 'SUBSCRIPTION_CANCELED_IMMEDIATELY',
        reference: sub.id,
        description:
          'Cancelled immediately — the latest invoice was unpaid. No refund issued.',
        payload: { status: sub.status, latest_invoice: latestInvoice?.id },
      });

      return {
        id,
        cancel_at: new Date(),
      };
    }

    // Payment succeeded — the customer keeps access to the end of the period
    // they already paid for, and that payment is not returned.
    let cancel_at: number | null = null;
    for (const s of subscriptions) {
      const updated = await stripe.subscriptions.update(s.id, {
        cancel_at_period_end: true,
        metadata: { service: 'postaryx', id },
      });
      if (updated.cancel_at && (!cancel_at || updated.cancel_at < cancel_at)) {
        cancel_at = updated.cancel_at;
      }
    }
    await this._subscriptionService.updateCancelAt(organizationId, cancel_at);

    await this._billingEventsService.record({
      organizationId,
      provider: 'stripe',
      type: 'SUBSCRIPTION_CANCEL_SCHEDULED',
      reference: sub.id,
      description: 'Cancellation scheduled for the end of the billing period',
      payload: { cancel_at },
    });

    // Status deliberately untouched: the subscription is still ACTIVE and the
    // customer is still entitled until cancel_at. The cancellation is recorded
    // by cancelAt, which the customer.subscription.updated webhook writes.

    return {
      id,
      cancel_at: cancel_at ? new Date(cancel_at * 1000) : undefined,
    };
  }

  async cancelAllSubscriptions(organizationId: string) {
    if (!isBillingEnabled()) {
      return;
    }
    // getOrgById must not filter deletedAt, this can run for an organization
    // that was already soft deleted by an account deletion
    const org = await this._organizationService.getOrgById(organizationId);
    if (!org?.paymentId) {
      return;
    }

    const subscriptions = await stripe.subscriptions.list({
      customer: org.paymentId,
      status: 'all',
      limit: 100,
    });

    for (const subscription of subscriptions.data.filter(
      (f) => f.status !== 'canceled'
    )) {
      await stripe.subscriptions.cancel(subscription.id);
    }

    // Account deletion is a deliberate ending (Postaryx terminal-status rule)
    await this._subscriptionService.deleteSubscription(
      org.paymentId,
      STRIPE_PROVIDER,
      'CANCELED'
    );
  }

  async getCustomerByOrganizationId(organizationId: string): Promise<string | null> {
    const org = (await this._organizationService.getOrgById(organizationId))!;
    return org.paymentId ?? null;
  }

  /**
   * The portal configuration is pinned here rather than inherited from whatever
   * the Stripe dashboard's default happens to be. Left on the default, an
   * operator could switch portal cancellation to "immediately, with prorated
   * refund" and silently override both the access-until-period-end rule and the
   * rule that refunds are manual only. The configuration below is the policy:
   *
   *   - cancel: at period end, proration_behavior 'none' (no credit, no refund)
   *   - update: disabled, so plan changes go through our own prorated flow
   *
   * Cached per process; re-resolved on the next boot, so editing the constants
   * here and redeploying is enough to move every customer onto the new config.
   */
  private static portalConfigurationId: string | null = null;

  private async getPortalConfigurationId(): Promise<string | undefined> {
    if (StripeService.portalConfigurationId) {
      return StripeService.portalConfigurationId;
    }

    const features: Stripe.BillingPortal.ConfigurationCreateParams['features'] =
      {
        customer_update: {
          enabled: true,
          allowed_updates: ['email', 'address', 'tax_id'],
        },
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        // Plan changes must go through POST /billing (prorate + subscribe) so we
        // control the proration behaviour and record a PLAN_CHANGED event.
        subscription_update: { enabled: false },
        // Postaryx: cancelling happens in the app, which warns founding members
        // that they lose the founding price for good.
        subscription_cancel: { enabled: false },
      };

    try {
      const existing = await stripe.billingPortal.configurations.list({
        limit: 100,
      });

      const found = existing.data.find(
        (configuration) =>
          configuration.active &&
          configuration.metadata?.service === 'postaryx'
      );

      if (found) {
        // Keep it aligned with the policy above even if someone edited it in the
        // dashboard.
        const updated = await stripe.billingPortal.configurations.update(
          found.id,
          { features }
        );
        StripeService.portalConfigurationId = updated.id;
        return updated.id;
      }

      const created = await stripe.billingPortal.configurations.create({
        features,
        metadata: { service: 'postaryx' },
        ...(process.env.NEXT_PUBLIC_POLICIES_URL ||
        process.env.NEXT_PUBLIC_TERMS_URL
          ? {
              business_profile: {
                ...(process.env.NEXT_PUBLIC_POLICIES_URL
                  ? { privacy_policy_url: process.env.NEXT_PUBLIC_POLICIES_URL }
                  : {}),
                ...(process.env.NEXT_PUBLIC_TERMS_URL
                  ? {
                      terms_of_service_url: process.env.NEXT_PUBLIC_TERMS_URL,
                    }
                  : {}),
              },
            }
          : {}),
      });

      StripeService.portalConfigurationId = created.id;
      return created.id;
    } catch (err) {
      // Never block a customer from reaching the portal because we could not
      // reconcile the configuration — but make the fallback loud, because the
      // dashboard default is exactly the state this method exists to avoid.
      console.error(
        'Could not resolve the Postaryx billing portal configuration; ' +
          'falling back to the Stripe dashboard default. Verify that its ' +
          'cancellation mode is "at period end" with no proration.',
        err
      );
      return undefined;
    }
  }

  async createBillingPortalLink(customer: string) {
    const configuration = await this.getPortalConfigurationId();

    return stripe.billingPortal.sessions.create({
      customer,
      return_url: process.env['FRONTEND_URL'] + '/billing',
      ...(configuration ? { configuration } : {}),
    });
  }

  /**
   * Find an active promotion code with autoapply: true metadata
   * Only returns codes that are active and not expired
   * Returns the promotion code string (not the ID) for frontend auto-apply
   */
  private async findAutoApplyPromotionCode(): Promise<string | null> {
    try {
      const promotionCodes = await stripe.promotionCodes.list({
        active: true,
        limit: 100,
      });

      const now = Math.floor(Date.now() / 1000);

      for (const promoCode of promotionCodes.data) {
        const coupon =
          typeof promoCode.promotion.coupon === 'string'
            ? null
            : promoCode.promotion.coupon;

        // Check if it has autoapply metadata set to true (check both promo and coupon metadata)
        const autoApply = Object.assign(
          {},
          promoCode.metadata,
          coupon?.metadata
        )?.autoapply;
        if (autoApply !== 'true') continue;

        // Check if the promotion code has expired
        if (promoCode.expires_at && promoCode.expires_at < now) continue;

        // Check if the coupon has expired (redeem_by)
        if (coupon?.redeem_by && coupon.redeem_by < now) continue;

        // Check if max redemptions reached
        if (
          promoCode.max_redemptions &&
          promoCode.times_redeemed >= promoCode.max_redemptions
        )
          continue;

        // Found a valid auto-apply promotion code - return the code string for frontend
        return promoCode.code;
      }

      return null;
    } catch (err) {
      console.error('Error finding auto-apply promotion code:', err);
      return null;
    }
  }

  private async createEmbeddedCheckout(
    ud: string,
    uniqueId: string,
    customer: string,
    body: BillingSubscribeDto,
    price: string,
    userId: string,
    allowTrial: boolean,
    founding: FoundingCoupon | null,
    inviteResult: InviteResult | null
  ) {
    const invite =
      inviteResult && 'invite' in inviteResult ? inviteResult.invite : null;
    const couponId = founding?.id ?? invite?.couponId;

    const user = await this._userService.getUserById(userId);

    try {
      await stripe.customers.update(customer, {
        email:
          user.email.indexOf('@') > -1
            ? user.email
            : `${user.email}@postaryx.com`,
        ...(body.dub
          ? {
              metadata: {
                dubCustomerExternalId: userId,
                dubClickId: body.dub,
              },
            }
          : {}),
      });
    } catch (err) {}

    // Check for auto-apply promotion code (only for monthly plans, and never
    // on top of the founding or influencer discount)
    let autoApplyPromoCode: string | null = null;
    if (!couponId && body.period === 'MONTHLY') {
      autoApplyPromoCode = await this.findAutoApplyPromotionCode();
    }

    const isUtm = body.utm ? `&utm_source=${body.utm}` : '';
    const { client_secret } = await stripe.checkout.sessions.create({
      ui_mode: 'custom',
      customer,
      return_url:
        process.env['FRONTEND_URL'] +
        `/launches?onboarding=true&trialStart=true&check=${uniqueId}${isUtm}`,
      mode: 'subscription',
      subscription_data: {
        ...(allowTrial ? { trial_period_days: 7 } : {}),
        metadata: {
          service: 'postaryx',
          ...body,
          userId,
          uniqueId,
          ud,
          ...(invite
            ? {
                influencerId: invite.influencerId,
                influencerPercent: invite.percent,
              }
            : {}),
        },
      },
      ...(body.datafast_session_id && body.datafast_visitor_id
        ? {
            metadata: {
              datafast_visitor_id: body.datafast_visitor_id,
              datafast_session_id: body.datafast_session_id,
            },
          }
        : {}),
      // Stripe rejects a session that has both.
      ...(couponId
        ? { discounts: [{ coupon: couponId }] }
        : { allow_promotion_codes: body.period === 'MONTHLY' }),
      line_items: [
        {
          price,
          quantity: 1,
        },
      ],
    });

    // Return auto-apply promo code for frontend to apply
    return {
      client_secret,
      ...(autoApplyPromoCode ? { auto_apply_coupon: autoApplyPromoCode } : {}),
      ...(founding
        ? { founding: { percent: founding.percent, period: body.period } }
        : {}),
      ...(invite
        ? {
            invite: {
              code: invite.code,
              name: invite.name,
              percent: invite.percent,
            },
          }
        : {}),
      ...(inviteResult && 'problem' in inviteResult
        ? { inviteProblem: inviteResult.problem }
        : {}),
    };
  }

  private async createCheckoutSession(
    ud: string,
    uniqueId: string,
    customer: string,
    body: BillingSubscribeDto,
    price: string,
    userId: string,
    allowTrial: boolean,
    founding: FoundingCoupon | null
  ) {
    const isUtm = body.utm ? `&utm_source=${body.utm}` : '';

    if (body.dub) {
      await stripe.customers.update(customer, {
        metadata: {
          dubCustomerExternalId: userId,
          dubClickId: body.dub,
        },
      });
    }

    const { url } = await stripe.checkout.sessions.create({
      customer,
      cancel_url: process.env['FRONTEND_URL'] + `/billing?cancel=true${isUtm}`,
      success_url:
        process.env['FRONTEND_URL'] +
        `/launches?onboarding=true&trialStart=true&check=${uniqueId}${isUtm}`,
      mode: 'subscription',
      subscription_data: {
        ...(allowTrial ? { trial_period_days: 7 } : {}),
        metadata: {
          service: 'postaryx',
          ...body,
          userId,
          uniqueId,
          ud,
        },
      },
      ...(founding
        ? {
            discounts: [{ coupon: founding.id }],
            expires_at:
              Math.floor(Date.now() / 1000) + FOUNDING_HOSTED_SESSION_SECONDS,
          }
        : { allow_promotion_codes: body.period === 'MONTHLY' }),
      line_items: [
        {
          price,
          quantity: 1,
        },
      ],
    });

    return { url };
  }

  async portalLink(organizationId: string) {
    const customer = await this.getCustomerByOrganizationId(organizationId);
    return this.createBillingPortalLink(customer);
  }

  async getRenewalDate(organizationId: string) {
    const customer = await this.getCustomerByOrganizationId(organizationId);
    const [sub] = await this.getLiveSubscriptions(customer);
    const trialing = sub?.status === 'trialing';
    return {
      renewsAt:
        (trialing ? sub.trial_end : sub?.items.data[0]?.current_period_end) ||
        null,
      trialing,
    };
  }

  async getInvoices(organizationId: string): Promise<PaymentInvoice[]> {
    const customer = await this.getCustomerByOrganizationId(organizationId);
    if (!customer || !customer.startsWith('cus_')) {
      return [];
    }

    const invoices = await stripe.invoices.list({
      customer,
      limit: 100,
    });

    return invoices.data
      .filter((invoice) => invoice.status !== 'draft')
      .map((invoice) => {
        // snapshot of the subscription metadata ({ billing, period }) when the invoice was finalized
        const metadata = invoice.parent?.subscription_details?.metadata;
        return {
          id: invoice.id,
          number: invoice.number,
          tier: metadata?.billing || null,
          period: metadata?.period || null,
          description: invoice.lines.data[0]?.description || null,
          // What was charged: a free month given as credit is already taken off.
          amount: invoice.amount_due,
          total: invoice.total,
          currency: invoice.currency,
          created: invoice.created,
          periodEnd: Math.max(
            invoice.period_end,
            ...invoice.lines.data.map((line) => line.period.end)
          ),
          // an open invoice that was already attempted is a failed charge waiting for a retry
          status:
            invoice.status === 'paid'
              ? 'paid'
              : invoice.status === 'void'
              ? 'void'
              : invoice.status === 'uncollectible' || invoice.attempted
              ? 'failed'
              : 'pending',
          downloadUrl: invoice.invoice_pdf || null,
          viewUrl: invoice.hosted_invoice_url || null,
        };
      });
  }

  async finishTrial(organization: Organization) {
    const list = (
      await stripe.subscriptions.list({
        customer: organization.paymentId,
      })
    ).data;

    const trialing = list.find((f) => f.status === 'trialing');
    if (!trialing) {
      const subscription = await stripe.subscriptions.retrieve(list[0].id, {
        expand: ['latest_invoice'],
      });
      const invoice = subscription.latest_invoice as Stripe.Invoice | null;
      if (invoice?.status === 'open' && invoice.id) {
        await stripe.invoices.pay(invoice.id).catch(() => {});
      }
      return this.getRequiredActionFromSubscription(list[0].id);
    }

    const updated = await stripe.subscriptions.update(trialing.id, {
      trial_end: 'now',
    });

    // Ending a trial early charges the card immediately and that charge is final
    // — the UI says so before the customer confirms, and this is the record of it.
    await this.record(organization.paymentId, {
      type: 'TRIAL_FINISHED',
      reference: updated.id,
      description: 'Trial ended early at the customer\'s request — charged now',
    });

    return this.getRequiredActionFromSubscription(trialing.id);
  }

  private async getRequiredActionFromSubscription(subscriptionId: string) {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
      expand: ['latest_invoice'],
    });

    const latestInvoice = subscription.latest_invoice as Stripe.Invoice | null;
    const invoice = latestInvoice?.id
      ? await stripe.invoices.retrieve(latestInvoice.id, {
          expand: ['payments.data.payment.payment_intent'],
        })
      : null;
    const paymentIntent = invoice?.payments?.data
      .map((p) => p.payment.payment_intent)
      .find((p): p is Stripe.PaymentIntent => typeof p === 'object' && !!p);

    if (
      invoice?.status === 'open' &&
      paymentIntent &&
      (paymentIntent.status === 'requires_action' ||
        paymentIntent.status === 'requires_confirmation')
    ) {
      return {
        requiresAction: true,
        // Returning the client_secret to the paying customer's browser is Stripe's
        // intended flow: https://docs.stripe.com/api/payment_intents/object#payment_intent_object-client_secret
        clientSecret: paymentIntent.client_secret,
      };
    }

    // The update itself succeeds on a declined card, the subscription just
    // moves to past_due, so the failure is only visible here
    if (
      invoice?.status === 'open' &&
      paymentIntent?.status === 'requires_payment_method'
    ) {
      throw new Error('The subscription payment failed');
    }

    return { requiresAction: false };
  }

  async checkDiscount(organization: Organization) {
    const customer = organization.paymentId;
    if (!process.env.STRIPE_DISCOUNT_ID || !customer) {
      return false;
    }

    const list = await stripe.charges.list({
      customer,
      limit: 1,
    });

    if (!list.data.filter((f) => f.amount > 1000).length) {
      return false;
    }

    const currentUserSubscription = {
      data: (
        await stripe.subscriptions.list({
          customer,
          status: 'all',
          expand: ['data.discounts'],
        })
      ).data.find((f) => f.status === 'active' || f.status === 'trialing'),
    };

    if (!currentUserSubscription) {
      return false;
    }

    if (
      currentUserSubscription.data?.items.data[0]?.price.recurring?.interval ===
        'year' ||
      currentUserSubscription.data?.discounts.length
    ) {
      return false;
    }

    return true;
  }

  async applyDiscount(organization: Organization) {
    const customer = organization.paymentId;
    const check = await this.checkDiscount(organization);
    if (!check) {
      return false;
    }

    const currentUserSubscription = {
      data: (
        await stripe.subscriptions.list({
          customer,
          status: 'all',
          expand: ['data.discounts'],
        })
      ).data.find((f) => f.status === 'active' || f.status === 'trialing'),
    };

    await stripe.subscriptions.update(currentUserSubscription.data.id, {
      discounts: [
        {
          coupon: process.env.STRIPE_DISCOUNT_ID!,
        },
      ],
    });

    return true;
  }

  async checkSubscription(organizationId: string, subscriptionId: string) {
    const orgValue = await this._subscriptionService.checkSubscription(
      organizationId,
      subscriptionId
    );

    if (orgValue) {
      return 2;
    }

    const getCustomerSubscriptions = await this.getCustomerSubscriptions(
      organizationId
    );
    if (getCustomerSubscriptions.data.length === 0) {
      return 0;
    }

    if (
      getCustomerSubscriptions.data.find(
        (p) => p.metadata.uniqueId === subscriptionId
      )?.canceled_at
    ) {
      return 1;
    }

    return 0;
  }

  async embedded(
    uniqueId: string,
    organizationId: string,
    userId: string,
    body: BillingSubscribeDto,
    allowTrial: boolean
  ) {
    const id = makeId(10);
    const priceData = pricing[body.billing];
    const org = await this._organizationService.getOrgById(organizationId);
    const customer = await this.createOrGetCustomer(org!);
    if ((await this.getLiveSubscriptions(customer)).length) {
      return { blocked: true };
    }
    const allProducts = await stripe.products.list({
      active: true,
      expand: ['data.prices'],
    });

    const findProduct =
      allProducts.data.find(
        (product) => product.name.toUpperCase() === body.billing.toUpperCase()
      ) ||
      (await stripe.products.create({
        active: true,
        name: body.billing,
      }));

    const pricesList = await stripe.prices.list({
      active: true,
      product: findProduct!.id,
    });

    const findPrice =
      pricesList.data.find(
        (p) =>
          p?.recurring?.interval?.toLowerCase() ===
            (body.period === 'MONTHLY' ? 'month' : 'year') &&
          p?.unit_amount ===
            (body.period === 'MONTHLY'
              ? priceData.month_price
              : priceData.year_price) *
              100
      ) ||
      (await stripe.prices.create({
        active: true,
        product: findProduct!.id,
        currency: 'usd',
        nickname: body.billing + ' ' + body.period,
        unit_amount:
          (body.period === 'MONTHLY'
            ? priceData.month_price
            : priceData.year_price) * 100,
        recurring: {
          interval: body.period === 'MONTHLY' ? 'month' : 'year',
        },
      }));

    const founding = await this.foundingOfferFor(organizationId, body.period);
    return this.createEmbeddedCheckout(
      uniqueId,
      id,
      customer,
      withoutInfluencerFields(body),
      findPrice!.id,
      userId,
      allowTrial,
      founding,
      await this.inviteFor(body, organizationId, userId, founding)
    );
  }

  async subscribe(
    uniqueId: string,
    organizationId: string,
    userId: string,
    body: BillingSubscribeDto,
    allowTrial: boolean
  ) {
    body = withoutInfluencerFields(body);
    const id = makeId(10);
    const priceData = pricing[body.billing];
    const org = await this._organizationService.getOrgById(organizationId);
    const customer = await this.createOrGetCustomer(org!);
    const allProducts = await stripe.products.list({
      active: true,
      expand: ['data.prices'],
    });

    const findProduct =
      allProducts.data.find(
        (product) => product.name.toUpperCase() === body.billing.toUpperCase()
      ) ||
      (await stripe.products.create({
        active: true,
        name: body.billing,
      }));

    const pricesList = await stripe.prices.list({
      active: true,
      product: findProduct!.id,
    });

    const findPrice =
      pricesList.data.find(
        (p) =>
          p?.recurring?.interval?.toLowerCase() ===
            (body.period === 'MONTHLY' ? 'month' : 'year') &&
          p?.unit_amount ===
            (body.period === 'MONTHLY'
              ? priceData.month_price
              : priceData.year_price) *
              100
      ) ||
      (await stripe.prices.create({
        active: true,
        product: findProduct!.id,
        currency: 'usd',
        nickname: body.billing + ' ' + body.period,
        unit_amount:
          (body.period === 'MONTHLY'
            ? priceData.month_price
            : priceData.year_price) * 100,
        recurring: {
          interval: body.period === 'MONTHLY' ? 'month' : 'year',
        },
      }));

    const getCurrentSubscriptions =
      await this._subscriptionService.getSubscription(organizationId);

    if (!getCurrentSubscriptions) {
      const founding = await this.foundingOfferFor(organizationId, body.period);
      const seat = founding
        ? await this._foundingSeatService.reserve(organizationId)
        : null;
      return this.createCheckoutSession(
        uniqueId,
        id,
        customer,
        body,
        findPrice!.id,
        userId,
        allowTrial,
        seat === 'reserved' ? founding : null
      );
    }

    const currentUserSubscription = {
      data: (
        await stripe.subscriptions.list({
          customer,
          status: 'all',
        })
      ).data.filter((f) => f.status === 'active' || f.status === 'trialing'),
    };

    const existingSubscription = currentUserSubscription.data[0];
    const currentAmount =
      existingSubscription?.items?.data?.[0]?.price?.unit_amount ?? 0;
    const isUpgrade = (findPrice!.unit_amount ?? 0) > currentAmount;

    // Upgrades invoice the difference straight away — the customer asked for more
    // and pays for it now. Downgrades deliberately do NOT use 'always_invoice':
    // that raises an immediate negative invoice, which Stripe settles onto the
    // customer's cash balance, i.e. money sitting in an account that can later be
    // paid out. 'create_prorations' keeps the same value as a credit line on the
    // next renewal invoice instead, so a downgrade reduces what is owed next
    // period and never becomes a refund. See docs/billing-refund-policy.md.
    const prorationBehavior: Stripe.SubscriptionUpdateParams.ProrationBehavior =
      isUpgrade ? 'always_invoice' : 'create_prorations';

    try {
      await stripe.subscriptions.update(existingSubscription.id, {
        cancel_at_period_end: false,
        metadata: {
          service: 'postaryx',
          ...body,
          userId,
          id,
          ud: uniqueId,
        },
        proration_behavior: prorationBehavior,
        items: [
          {
            id: existingSubscription.items.data[0].id,
            price: findPrice!.id,
            quantity: 1,
          },
        ],
        ...(await this.foundingDiscountsFor(organizationId, body.period)),
      });

      await this._billingEventsService.record({
        organizationId,
        provider: 'stripe',
        type: 'PLAN_CHANGED',
        reference: existingSubscription.id,
        actorUserId: userId,
        amount: findPrice!.unit_amount ?? null,
        currency: findPrice!.currency,
        description: `${isUpgrade ? 'Upgrade' : 'Downgrade'} to ${
          body.billing
        } ${body.period}`,
        payload: {
          from_amount: currentAmount,
          to_amount: findPrice!.unit_amount,
          proration_behavior: prorationBehavior,
          // Explicit: a downgrade credits the next invoice, it does not refund.
          refund_issued: false,
        },
      });

      const action = await this.getRequiredActionFromSubscription(
        currentUserSubscription.data[0].id
      );
      if (action.requiresAction) {
        return { id, ...action };
      }

      return { id };
    } catch (err) {
      const { url } = await this.createBillingPortalLink(customer);
      return {
        portal: url,
      };
    }
  }

  async paymentSucceeded(event: Stripe.InvoicePaymentSucceededEvent) {
    // get subscription from payment
    const subscriptionId =
      event.data.object.parent?.subscription_details?.subscription;
    if (!subscriptionId) {
      return { ok: true };
    }
    const subscription = await stripe.subscriptions.retrieve(
      typeof subscriptionId === 'string' ? subscriptionId : subscriptionId.id,
      { expand: ['discounts.source.coupon'] }
    );

    const customer =
      typeof subscription.customer === 'string'
        ? subscription.customer
        : subscription.customer?.id;

    if (
      customer &&
      event.data.object.amount_paid > 0 &&
      this.isFoundingSubscription(subscription)
    ) {
      await this.foundingSeatStep('confirm', async () => {
        // A cancelled duplicate's payment must not take over the org's seat.
        const live = await this.getLiveSubscriptions(customer);
        if (isLaterDuplicate(live, subscription)) {
          return;
        }
        const organizationId = await this.orgIdByCustomer(customer);
        if (organizationId) {
          await this._foundingSeatService.confirm(
            organizationId,
            subscription.id
          );
        }
      });
    }

    if (customer) {
      await this.record(customer, {
        type: 'PAYMENT_SUCCEEDED',
        reference: event.data.object.id,
        amount: event.data.object.amount_paid,
        currency: event.data.object.currency,
        description: 'Invoice paid',
        payload: {
          billing_reason: event.data.object.billing_reason,
          subscription: subscription.id,
          invoice_pdf: event.data.object.invoice_pdf,
        },
      });

      // Clears a PAST_DUE left by an earlier failed attempt.
      await this._subscriptionService.setSubscriptionStatus(
        customer,
        toSubscriptionStatus(subscription)
      );
    }

    // only feeds the Facebook pixel, it runs in the background so it can
    // never fail or slow down the webhook
    this.trackConversion(event.data.object).catch((err) => {});
    return { ok: true };
  }

  // The first charge of a subscription is the conversion: a trial that turned
  // into a paid plan, or a plan paid upfront. The $0 invoice that starts a
  // trial and the renewals are not tracked.
  private async trackConversion(invoice: Stripe.Invoice) {
    try {
      // webhook payloads follow the API version of the endpoint: parent is the
      // 2025-03-31+ shape, subscription the older one
      const subscriptionId =
        invoice.parent?.subscription_details?.subscription ||
        (invoice as any).subscription;
      if (!subscriptionId || invoice.amount_paid <= 0) {
        return;
      }

      // invoices of other services sharing the Stripe account stop here
      const subscription = await stripe.subscriptions.retrieve(
        typeof subscriptionId === 'string' ? subscriptionId : subscriptionId.id
      );
      if (
        subscription.metadata?.service !== 'postaryx' ||
        !subscription.metadata?.userId
      ) {
        return;
      }

      const paidInvoices = await stripe.invoices.list({
        subscription: subscription.id,
        status: 'paid',
        limit: 100,
      });
      const paidBefore = paidInvoices.data.some(
        (f) =>
          f.id !== invoice.id &&
          f.amount_paid > 0 &&
          (f.created < invoice.created ||
            (f.created === invoice.created && f.id < invoice.id))
      );
      if (paidBefore) {
        return;
      }

      await this.trackSubscription(
        subscription.metadata,
        invoice.id,
        TrackEnum.Purchase,
        {
          value: invoice.amount_paid / 100,
          currency: invoice.currency,
        }
      );
    } catch (err) {
      console.error(
        'stripe_pixel_conversion_failed',
        { stripe_invoice_id: invoice.id },
        err
      );
    }
  }

  // Facebook pixel event for the user who checked out the subscription.
  // Never throws, tracking must not affect billing.
  private async trackSubscription(
    metadata: Stripe.Metadata,
    eventId: string,
    tt: TrackEnum,
    additional: Record<string, any>
  ) {
    try {
      const { userId, fbc, fbp } = metadata || {};
      if (!userId) {
        return;
      }

      const user = await this._userService.getUserById(userId);
      if (!user) {
        return;
      }

      await this._trackService.track(
        eventId,
        user.ip,
        user.agent,
        tt,
        additional,
        fbc,
        user,
        fbp
      );
    } catch (err) {
      console.error(
        'stripe_pixel_event_failed',
        { stripe_object_id: eventId, event: TrackEnum[tt] },
        err
      );
    }
  }

  async getCharges(organizationId: string) {
    const org = await this._organizationService.getOrgById(organizationId);
    if (!org?.paymentId) {
      return [];
    }

    const charges = await stripe.charges.list({
      customer: org.paymentId,
      limit: 100,
    });

    const chargeList = charges.data
      .filter((f) => f.status === 'succeeded')
      .map((charge) => ({
        id: charge.id,
        amount: charge.amount,
        currency: charge.currency,
        created: charge.created,
        status: charge.status,
        refunded: charge.refunded,
        amount_refunded: charge.amount_refunded,
        description: charge.description,
        receipt_url: charge.receipt_url || null,
        invoice: (charge as any).invoice || null,
      }));

    const invoiceIds = chargeList
      .map((c) => c.invoice)
      .filter((id): id is string => !!id && typeof id === 'string');

    const invoicePdfMap: Record<string, string> = {};
    for (const invoiceId of invoiceIds) {
      try {
        const inv = await stripe.invoices.retrieve(invoiceId);
        if (inv.invoice_pdf) {
          invoicePdfMap[invoiceId] = inv.invoice_pdf;
        }
      } catch {
        // ignore if invoice can't be fetched
      }
    }

    return chargeList.map((charge) => ({
      ...charge,
      invoice_pdf:
        charge.invoice && invoicePdfMap[charge.invoice as string]
          ? invoicePdfMap[charge.invoice as string]
          : null,
    }));
  }

  /**
   * The only path in the product that returns money to a customer. Reachable
   * solely from POST /billing/refund-charges, which is superadmin-gated — every
   * refund is a deliberate manual act and is recorded as one.
   */
  async refundCharges(
    organizationId: string,
    chargeIds: string[],
    actorUserId?: string
  ) {
    const org = await this._organizationService.getOrgById(organizationId);
    if (!org?.paymentId) {
      throw new Error('No payment customer found for this organization');
    }

    const refunded: string[] = [];
    const failed: string[] = [];

    for (const chargeId of chargeIds) {
      try {
        const refund = await stripe.refunds.create({ charge: chargeId });
        refunded.push(chargeId);

        await this._billingEventsService.record({
          organizationId,
          provider: 'stripe',
          type: 'REFUND_ISSUED',
          reference: refund.id,
          actorUserId,
          amount: refund.amount,
          currency: refund.currency,
          description: `Manual refund of charge ${chargeId}`,
          payload: { charge: chargeId, status: refund.status },
        });
      } catch (err) {
        failed.push(chargeId);

        await this._billingEventsService.record({
          organizationId,
          provider: 'stripe',
          type: 'REFUND_FAILED',
          reference: chargeId,
          actorUserId,
          description: `Refund of charge ${chargeId} failed`,
          payload: { error: (err as Error)?.message },
        });
      }
    }

    return { refunded, failed };
  }

  async cancelSubscription(organizationId: string, actorUserId?: string) {
    const org = await this._organizationService.getOrgById(organizationId);
    if (!org?.paymentId) {
      throw new Error('No payment customer found for this organization');
    }

    const customer = org.paymentId;

    const subscriptions = await this.getLiveSubscriptions(customer);

    if (!subscriptions.length) {
      throw new Error('No active subscription found');
    }

    // No `prorate: true` — an admin cancellation stops the subscription, it does
    // not return money. Refunds go through refundCharges() as a separate,
    // explicitly recorded decision.
    for (const subscription of subscriptions) {
      await stripe.subscriptions.cancel(subscription.id);
    }
    await this._subscriptionService.deleteSubscription(customer, STRIPE_PROVIDER, 'CANCELED');

    await this._billingEventsService.record({
      organizationId,
      provider: 'stripe',
      type: 'SUBSCRIPTION_CANCELED_IMMEDIATELY',
      reference: subscriptions[0].id,
      actorUserId,
      description: 'Cancelled immediately by an admin. No refund issued.',
    });

    return { cancelled: true };
  }

  private mapSubscriptionDiscounts(subscription?: Stripe.Subscription) {
    return (subscription?.discounts || [])
      .filter(
        (discount): discount is Stripe.Discount => typeof discount !== 'string'
      )
      .map((discount) => {
        const coupon =
          typeof discount.source?.coupon === 'string'
            ? null
            : discount.source?.coupon;
        return {
          type: coupon?.percent_off ? 'percentage' : 'amount',
          value: coupon?.percent_off || (coupon?.amount_off || 0) / 100,
          duration: coupon?.duration || 'once',
          durationInMonths: coupon?.duration_in_months || null,
          remainingMonths: discount.end
            ? Math.max(
                0,
                Math.ceil(
                  (discount.end - Date.now() / 1000) / (30 * 24 * 60 * 60)
                )
              )
            : null,
        };
      });
  }

  private async getActiveStripeSubscription(
    paymentId?: string | null,
    statuses: Stripe.Subscription.Status[] = ['active', 'trialing']
  ) {
    if (!paymentId || !paymentId.startsWith('cus_')) {
      return undefined;
    }

    return (
      await stripe.subscriptions.list({
        customer: paymentId,
        status: 'all',
        expand: ['data.discounts.source.coupon'],
      })
    ).data.find((f) => statuses.includes(f.status));
  }

  async getCouponInfo(organizationId: string) {
    const org = await this._organizationService.getOrgById(organizationId);
    const subscription =
      await this._subscriptionService.getSubscriptionByOrganizationId(
        organizationId
      );

    const stripeSubscription = await this.getActiveStripeSubscription(
      org?.paymentId
    );

    const coupons = this.mapSubscriptionDiscounts(stripeSubscription);
    const priceData = subscription
      ? pricing[subscription.subscriptionTier]
      : undefined;
    const monthlyPrice = priceData?.month_price || 0;

    let nextPayment: number | null = null;
    if (stripeSubscription) {
      try {
        const preview = await stripe.invoices.createPreview({
          customer: org!.paymentId!,
          subscription: stripeSubscription.id,
        });
        nextPayment = preview.total / 100;
      } catch (err) {
        /* no upcoming invoice */
      }
    }

    return {
      tier: subscription?.subscriptionTier || null,
      period: subscription?.period || null,
      isLifetime: !!subscription?.isLifetime,
      monthlyPrice,
      planPrice:
        subscription?.period === 'YEARLY'
          ? priceData?.year_price || 0
          : monthlyPrice,
      nextPayment,
      coupons,
      supported:
        !!subscription &&
        !!stripeSubscription &&
        subscription.period === 'MONTHLY' &&
        !subscription.isLifetime &&
        !coupons.length,
    };
  }

  async applyCoupon(
    organizationId: string,
    body: { type: string; value: number; months: number }
  ) {
    const info = await this.getCouponInfo(organizationId);
    if (!info.supported) {
      return {
        applied: false,
        reason: 'Applying a coupon is not supported for this user',
      };
    }

    if (
      body.type === 'percentage'
        ? body.value < 1 || body.value > 100
        : body.value < 1 || body.value > info.monthlyPrice
    ) {
      return { applied: false, reason: 'Invalid coupon value' };
    }

    const org = await this._organizationService.getOrgById(organizationId);
    const stripeSubscription = await this.getActiveStripeSubscription(
      org?.paymentId
    );

    if (!stripeSubscription) {
      return {
        applied: false,
        reason: 'No active subscription found for this customer',
      };
    }

    const coupon = await stripe.coupons.create({
      name: `Admin coupon for ${org!.name}`,
      ...(body.type === 'percentage'
        ? { percent_off: body.value }
        : { amount_off: Math.round(body.value * 100), currency: 'usd' }),
      ...(body.months === 1
        ? { duration: 'once' }
        : { duration: 'repeating', duration_in_months: body.months }),
      metadata: { service: 'gitroom', organizationId },
    });

    await stripe.subscriptions.update(stripeSubscription.id, {
      discounts: [
        {
          coupon: coupon.id,
        },
      ],
    });

    return { applied: true };
  }

  async cancelCoupon(organizationId: string) {
    const org = await this._organizationService.getOrgById(organizationId);
    const stripeSubscription = await this.getActiveStripeSubscription(
      org?.paymentId
    );

    if (!stripeSubscription) {
      return {
        cancelled: false,
        reason: 'No active subscription found for this customer',
      };
    }

    if (!stripeSubscription.discounts.length) {
      return {
        cancelled: false,
        reason: 'No coupon is applied to this subscription',
      };
    }

    await stripe.subscriptions.deleteDiscount(stripeSubscription.id);

    return { cancelled: true };
  }

  async chatbaseRefundPreview(organizationId: string) {
    const org = await this._organizationService.getOrgById(organizationId);
    if (!org?.paymentId) {
      return {
        eligible: false as const,
        reason: 'No payment customer found for this organization',
      };
    }

    const customer = org.paymentId;

    const subscriptions = (
      await stripe.subscriptions.list({
        customer,
        status: 'all',
      })
    ).data.filter((f) => f.status !== 'canceled');

    if (!subscriptions.length) {
      return {
        eligible: false as const,
        reason: 'No active subscription found for this customer',
      };
    }

    const charges = (
      await stripe.charges.list({
        customer,
        limit: 100,
      })
    ).data.filter((f) => f.status === 'succeeded');

    if (charges.some((f) => f.refunded || f.amount_refunded > 0)) {
      return {
        eligible: false as const,
        reason: 'A refund was already issued for this customer',
      };
    }

    // only refund a charge that was created by the active subscription,
    // never a one-off payment
    let lastCharge: (typeof charges)[number] | undefined = undefined;
    let chargeSubscription: (typeof subscriptions)[number] | undefined =
      undefined;

    for (const charge of charges) {
      const invoiceId = (charge as any).invoice;
      if (!invoiceId || typeof invoiceId !== 'string') {
        continue;
      }

      try {
        const invoice = await stripe.invoices.retrieve(invoiceId);
        const invoiceSubscription =
          invoice.parent?.subscription_details?.subscription;
        const subscriptionId =
          typeof invoiceSubscription === 'string'
            ? invoiceSubscription
            : invoiceSubscription?.id;

        chargeSubscription = subscriptions.find((f) => f.id === subscriptionId);

        if (chargeSubscription) {
          lastCharge = charge;
          break;
        }
      } catch {
        // ignore if invoice can't be fetched
      }
    }

    if (!lastCharge || !chargeSubscription) {
      return {
        eligible: false as const,
        reason: 'No subscription payment found for this customer',
      };
    }

    const sixtyDaysAgo = Math.floor(Date.now() / 1000) - 60 * 24 * 60 * 60;
    if (lastCharge.created < sixtyDaysAgo) {
      return {
        eligible: false as const,
        reason: 'The last subscription payment is older than 60 days',
      };
    }

    const interval =
      chargeSubscription.items?.data?.[0]?.price?.recurring?.interval;

    // maximum refund is one month worth of the subscription
    const amount =
      interval === 'year'
        ? Math.floor(lastCharge.amount / 12)
        : lastCharge.amount;

    const currentSubscription =
      await this._subscriptionService.getSubscriptionByOrganizationId(
        organizationId
      );

    return {
      eligible: true as const,
      chargeId: lastCharge.id,
      amount: amount / 100,
      currency: lastCharge.currency,
      tier: currentSubscription?.subscriptionTier || null,
      period: currentSubscription?.period || null,
      subscriptionIds: subscriptions.map((f) => f.id),
    };
  }

  async chatbaseRefund(organizationId: string) {
    const preview = await this.chatbaseRefundPreview(organizationId);
    if (!preview.eligible) {
      return {
        refunded: false,
        reason: preview.reason,
      };
    }

    const org = await this._organizationService.getOrgById(organizationId);

    await stripe.refunds.create({
      charge: preview.chargeId,
      amount: Math.round(preview.amount * 100),
      metadata: {
        reason: 'chatbase_refund',
        organizationId,
      },
    });

    for (const subscriptionId of preview.subscriptionIds) {
      await stripe.subscriptions.cancel(subscriptionId);
    }

    if (preview.subscriptionIds.length) {
      await this._subscriptionService.deleteSubscription(
        org?.paymentId!,
        STRIPE_PROVIDER
      );
    }

    return {
      refunded: true,
      amount: preview.amount,
      currency: preview.currency,
      subscriptionCancelled: preview.subscriptionIds.length > 0,
    };
  }

  async lifetimeDeal(organizationId: string, code: string) {
    const getCurrentSubscription =
      await this._subscriptionService.getSubscriptionByOrganizationId(
        organizationId
      );
    if (getCurrentSubscription && !getCurrentSubscription?.isLifetime) {
      throw new Error('You already have a non lifetime subscription');
    }

    try {
      const testCode = AuthService.fixedDecryption(code);
      const findCode = await this._subscriptionService.getCode(testCode);
      if (findCode) {
        return {
          success: false,
        };
      }

      const nextPackage = !getCurrentSubscription ? 'STANDARD' : 'PRO';
      const findPricing = pricing[nextPackage];

      await this._subscriptionService.createOrUpdateSubscription(
        STRIPE_PROVIDER,
        false,
        makeId(10),
        organizationId,
        getCurrentSubscription?.subscriptionTier === 'PRO'
          ? getCurrentSubscription.totalChannels + 5
          : findPricing.channel!,
        nextPackage,
        'MONTHLY',
        null,
        'ACTIVE',
        testCode,
        organizationId
      );

      await this._billingEventsService.record({
        organizationId,
        provider: 'stripe',
        type: 'LIFETIME_REDEEMED',
        description: `Lifetime code redeemed — ${nextPackage}`,
      });

      return {
        success: true,
      };
    } catch (err) {
      console.log(err);
      return {
        success: false,
      };
    }
  }

  // Postaryx: the founding offer (features/founding-offer).
  private static foundingCoupons: {
    value: FoundingCoupons;
    at: number;
    failed?: boolean;
  } | null = null;

  /** Founding coupons in Stripe (metadata founding=true + period), cached. */
  async getFoundingCoupons(): Promise<FoundingCoupons> {
    const cached = StripeService.foundingCoupons;
    if (cached && Date.now() - cached.at < FOUNDING_COUPONS_CACHE_MS) {
      return cached.value;
    }
    const value: FoundingCoupons = {};
    try {
      // Every page: the admin coupon tool adds a coupon per use.
      const coupons = await stripe.coupons
        .list({ limit: 100 })
        .autoPagingToArray({ limit: 10_000 });
      for (const coupon of coupons) {
        const period = coupon.metadata?.period;
        if (
          coupon.valid &&
          coupon.metadata?.founding === 'true' &&
          coupon.percent_off &&
          (period === 'MONTHLY' || period === 'YEARLY')
        ) {
          value[period] = { id: coupon.id, percent: coupon.percent_off };
        }
      }
    } catch (err) {
      console.error('founding_coupons_lookup_failed', err);
      // Keep the last coupons we saw, and ask Stripe again in 30 seconds
      // rather than on every request.
      const last = cached?.value ?? {};
      StripeService.foundingCoupons = {
        value: last,
        at: Date.now() - FOUNDING_COUPONS_CACHE_MS + 30_000,
        failed: true,
      };
      return last;
    }
    StripeService.foundingCoupons = { value, at: Date.now() };
    return value;
  }

  static resetFoundingCouponsCache() {
    StripeService.foundingCoupons = null;
  }

  private isFoundingSubscription(subscription: Stripe.Subscription) {
    return (subscription.discounts || []).some(
      (discount) =>
        typeof discount !== 'string' &&
        typeof discount.source?.coupon === 'object' &&
        discount.source.coupon?.metadata?.founding === 'true'
    );
  }

  // Webhook payloads carry discount ids only, so the coupon is read here.
  private async carriesFoundingCoupon(subscription: Stripe.Subscription) {
    if (!subscription.discounts?.length) {
      return false;
    }
    const full = await stripe.subscriptions.retrieve(subscription.id, {
      expand: ['discounts.source.coupon'],
    });
    return this.isFoundingSubscription(full);
  }

  // Seat bookkeeping must never fail a webhook (Stripe would retry it and
  // record the payment twice).
  private async foundingSeatStep(step: string, run: () => Promise<unknown>) {
    try {
      await run();
    } catch (err) {
      console.error(`founding_seat_${step}_failed`, err);
    }
  }

  /**
   * A founding member who switches plan or period keeps their discount, at the
   * rate of the period they switch to (20% monthly, 45% yearly).
   */
  private async foundingDiscountsFor(
    organizationId: string,
    period: 'MONTHLY' | 'YEARLY'
  ): Promise<{ discounts?: { coupon: string }[] }> {
    if (!(await this._foundingSeatService.isMember(organizationId))) {
      return {};
    }
    const coupon = (await this.getFoundingCoupons())[period];
    return coupon ? { discounts: [{ coupon: coupon.id }] } : {};
  }

  /** The founding discount this org gets at checkout for this period, if any. */
  private async foundingOfferFor(
    organizationId: string,
    period: 'MONTHLY' | 'YEARLY'
  ): Promise<FoundingCoupon | null> {
    const coupon = (await this.getFoundingCoupons())[period];
    if (!coupon) {
      return null;
    }
    return (await this._foundingSeatService.isEligible(organizationId))
      ? coupon
      : null;
  }

  /**
   * The influencer code this customer sent, checked. The founding price wins
   * while they can get it; the code then only credits the influencer.
   */
  private async inviteFor(
    body: BillingSubscribeDto,
    organizationId: string,
    userId: string,
    founding: FoundingCoupon | null
  ): Promise<InviteResult | null> {
    if (!body.influencerCode) {
      return null;
    }
    try {
      return await this.checkInvite(
        body.influencerCode,
        organizationId,
        userId,
        founding
      );
    } catch (err) {
      // A problem with the code must not stop someone from buying.
      console.error('influencer_code_check_failed', organizationId, err);
      return { problem: 'try_again' };
    }
  }

  private async checkInvite(
    code: string,
    organizationId: string,
    userId: string,
    founding: FoundingCoupon | null
  ): Promise<InviteResult> {
    const result = await this._influencerService.checkCode(
      code,
      organizationId,
      userId
    );
    if ('problem' in result) {
      return result;
    }
    if (founding) {
      return { invite: { ...result.invite, percent: 0 } };
    }
    // Stripe didn't answer, so "no founding price" may be wrong: don't lock
    // the customer into the smaller discount.
    if (
      StripeService.foundingCoupons?.failed &&
      (await this._foundingSeatService.isEligible(organizationId))
    ) {
      return { problem: 'try_again' };
    }
    return {
      invite: {
        ...result.invite,
        couponId: await this.influencerCoupon(result.invite.percent),
      },
    };
  }

  // One Stripe coupon per percent. Never labelled `founding` or `autoapply`:
  // those labels are how the other offers are found.
  private async influencerCoupon(percent: number) {
    const id = `influencer_${percent}_12m`;
    const isCode = (err: unknown, code: string) =>
      (err as { code?: string })?.code === code;
    try {
      return (await stripe.coupons.retrieve(id)).id;
    } catch (err) {
      if (!isCode(err, 'resource_missing')) {
        throw err;
      }
    }
    try {
      await stripe.coupons.create({
        id,
        name: 'Invite code',
        percent_off: percent,
        duration: 'repeating',
        duration_in_months: 12,
        metadata: { service: 'postaryx', influencer: 'true' },
      });
    } catch (err) {
      // Another customer's checkout created it a moment ago.
      if (!isCode(err, 'resource_already_exists')) {
        throw err;
      }
    }
    return id;
  }

  /** The influencer discount this org pays with now; null once it ended. */
  async getInviteDiscount(organizationId: string) {
    const org = await this._organizationService.getOrgById(organizationId);
    // Past due too: the bill they still have to pay has the discount.
    const subscription = await this.getActiveStripeSubscription(
      org?.paymentId,
      ['active', 'trialing', 'past_due']
    );
    for (const discount of subscription?.discounts ?? []) {
      const coupon =
        typeof discount === 'string' ? null : discount.source?.coupon;
      if (
        typeof discount === 'string' ||
        !coupon ||
        typeof coupon === 'string' ||
        coupon.metadata?.influencer !== 'true' ||
        !coupon.percent_off ||
        (discount.end && discount.end * 1000 <= Date.now())
      ) {
        continue;
      }
      return {
        percent: coupon.percent_off,
        endsAt: discount.end
          ? new Date(discount.end * 1000).toISOString()
          : null,
      };
    }
    return null;
  }

  // Must never fail the webhook: the customer would be left without a plan.
  // The daily check picks up a referral that is missed here.
  private async startReferral(subscription: Stripe.Subscription) {
    const { influencerId, influencerPercent } = subscription.metadata;
    if (!influencerId) {
      return;
    }
    try {
      const organizationId = await this.orgIdByCustomer(
        subscription.customer as string
      );
      if (organizationId) {
        await this._influencerService.startReferral({
          influencerId,
          organizationId,
          stripeSubscriptionId: subscription.id,
          percent: Number(influencerPercent) || 0,
        });
      }
    } catch (err) {
      console.error('influencer_referral_start_failed', subscription.id, err);
    }
  }

  /** What the daily influencer check needs to know about a subscription. */
  async getReferredSubscription(subscriptionId: string) {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    const invoices = await stripe.invoices.list({
      subscription: subscriptionId,
      status: 'paid',
      limit: 100,
    });
    const [first] = invoices.data
      .filter((invoice) => invoice.amount_paid > 0)
      .sort((a, b) => a.created - b.created);

    return {
      active: subscription.status === 'active',
      ended:
        subscription.status === 'canceled' ||
        subscription.status === 'incomplete_expired',
      unpaid: subscription.status === 'unpaid',
      yearly: subscription.items.data[0]?.price.recurring?.interval === 'year',
      cancelledAt: subscription.canceled_at
        ? new Date(subscription.canceled_at * 1000)
        : null,
      firstPayment: first
        ? {
            invoiceId: first.id!,
            paidAt: new Date(
              (first.status_transitions.paid_at ?? first.created) * 1000
            ),
          }
        : null,
    };
  }

  /** False once the whole payment went back, by refund or dispute. */
  async isInvoicePaymentKept(invoiceId: string) {
    const invoice = await stripe.invoices.retrieve(invoiceId, {
      expand: ['payments'],
    });
    const charges: Stripe.Charge[] = [];
    for (const { status, payment } of invoice.payments?.data ?? []) {
      if (status !== 'paid' || !payment.payment_intent) {
        continue;
      }
      const intent = await stripe.paymentIntents.retrieve(
        typeof payment.payment_intent === 'string'
          ? payment.payment_intent
          : payment.payment_intent.id,
        { expand: ['latest_charge'] }
      );
      if (intent.latest_charge && typeof intent.latest_charge !== 'string') {
        charges.push(intent.latest_charge);
      }
    }
    return (
      !charges.length ||
      charges.some(
        (charge) => !charge.disputed && charge.amount_refunded < charge.amount
      )
    );
  }

  /** Subscriptions of the last week that carry an influencer and still run. */
  async recentInfluencerSubscriptions() {
    const now = Math.floor(Date.now() / 1000);
    const weekAgo = now - 7 * 24 * 60 * 60;
    // A new one may still be cancelled for a bad card.
    const hourAgo = now - 60 * 60;
    // Without a status Stripe leaves cancelled ones out: a failed card or a
    // duplicate must not use up the customer's one referral.
    const subscriptions = await stripe.subscriptions
      .list({ created: { gte: weekAgo, lte: hourAgo }, limit: 100 })
      .autoPagingToArray({ limit: 10_000 });
    return subscriptions
      .filter(
        ({ status, metadata }) =>
          metadata.influencerId &&
          (status === 'active' || status === 'trialing' || status === 'past_due')
      )
      .map((subscription) => ({
        customer: subscription.customer as string,
        influencerId: subscription.metadata.influencerId,
        stripeSubscriptionId: subscription.id,
        percent: Number(subscription.metadata.influencerPercent) || 0,
      }));
  }

  /**
   * Gives a customer one month of their own plan, at the price they pay, as
   * credit for their next bill. Null when they aren't paying right now.
   */
  async creditFreeMonth(
    customer: string | null | undefined,
    rewardId: string
  ): Promise<{
    amount: number;
    currency: string;
    stripeTransactionId: string;
  } | null> {
    if (!customer?.startsWith('cus_')) {
      return null;
    }

    // Stripe forgets idempotency keys after a day, so a credit from a run that
    // stopped before saving is found by the reward id on it.
    const transactions = await stripe.customers
      .listBalanceTransactions(customer, { limit: 100 })
      .autoPagingToArray({ limit: 10_000 });
    const existing = transactions.find(
      ({ metadata }) => metadata?.rewardId === rewardId
    );
    if (existing) {
      return {
        amount: -existing.amount,
        currency: existing.currency,
        stripeTransactionId: existing.id,
      };
    }

    const subscriptions = await stripe.subscriptions.list({
      customer,
      status: 'active',
      expand: ['data.discounts.source.coupon'],
    });
    const subscription = subscriptions.data.find((f) => !f.cancel_at);
    const price = subscription?.items.data[0]?.price;
    if (!subscription || !price?.unit_amount) {
      return null;
    }
    // "Active" starts an hour before the first charge. A credit in that hour
    // would pay it, and the founding seat waits for a real payment.
    const paid = await stripe.invoices.list({
      subscription: subscription.id,
      status: 'paid',
      limit: 100,
    });
    if (!paid.data.some((invoice) => invoice.amount_paid > 0)) {
      return null;
    }

    const planPrice = this.mapSubscriptionDiscounts(subscription).reduce(
      (amount, { type, value }) =>
        type === 'percentage'
          ? amount * (1 - value / 100)
          : amount - value * 100,
      price.unit_amount
    );
    const amount = Math.round(
      planPrice / (price.recurring?.interval === 'year' ? 12 : 1)
    );
    if (amount <= 0) {
      return null;
    }
    const transaction = await stripe.customers.createBalanceTransaction(
      customer,
      {
        amount: -amount,
        currency: price.currency,
        description: 'Free month for bringing new customers',
        metadata: { service: 'postaryx', rewardId },
      },
      { idempotencyKey: `influencer-reward-${rewardId}` }
    );
    return {
      amount,
      currency: price.currency,
      stripeTransactionId: transaction.id,
    };
  }
}
