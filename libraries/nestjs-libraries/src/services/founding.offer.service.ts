import { Injectable } from '@nestjs/common';
import { isBillingEnabled } from '@gitroom/helpers/utils/is.billing.enabled';
import { StripeService } from '@gitroom/nestjs-libraries/services/stripe.service';
import {
  FOUNDING_SEATS_TOTAL,
  FoundingSeatService,
} from '@gitroom/nestjs-libraries/database/prisma/founding-seats/founding.seat.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';

export interface FoundingSeatsStatus {
  total: number;
  left: number;
  state: 'open' | 'closed' | 'off';
  filledAt: string | null;
  percents?: { MONTHLY: number; YEARLY: number };
}

/** What the landing and the app show about the founding offer. */
@Injectable()
export class FoundingOfferService {
  constructor(
    private _stripeService: StripeService,
    private _foundingSeatService: FoundingSeatService,
    private _subscriptionService: SubscriptionService
  ) {}

  async seatsStatus(): Promise<FoundingSeatsStatus> {
    const off: FoundingSeatsStatus = {
      total: FOUNDING_SEATS_TOTAL,
      left: 0,
      state: 'off',
      filledAt: null,
    };
    // Founding coupons exist only in Stripe.
    if (!isBillingEnabled() || (process.env.BILLING_PROVIDER || 'stripe') !== 'stripe') {
      return off;
    }
    const coupons = await this._stripeService.getFoundingCoupons();
    if (!coupons.MONTHLY || !coupons.YEARLY) {
      return off;
    }
    const { total, left, filledAt } = await this._foundingSeatService.getCount();
    return {
      total,
      left,
      state: filledAt ? 'closed' : 'open',
      filledAt: filledAt?.toISOString() ?? null,
      percents: { MONTHLY: coupons.MONTHLY.percent, YEARLY: coupons.YEARLY.percent },
    };
  }

  /** The org's own founding status or influencer discount, for the billing page. */
  async membership(organizationId: string) {
    if (!(await this._foundingSeatService.isMember(organizationId))) {
      const invite = await this.inviteDiscount(organizationId);
      return { member: false as const, ...(invite && { invite }) };
    }
    const subscription = await this._subscriptionService.getSubscription(organizationId);
    const period = subscription?.period ?? null;
    const coupons = await this._stripeService.getFoundingCoupons();
    // Both periods: a member who switches keeps founding pricing (the coupon is swapped).
    const percents =
      coupons.MONTHLY && coupons.YEARLY
        ? { MONTHLY: coupons.MONTHLY.percent, YEARLY: coupons.YEARLY.percent }
        : null;
    return { member: true as const, period, percent: period ? coupons[period]?.percent ?? null : null, percents };
  }

  private async inviteDiscount(organizationId: string) {
    if (!(await this._subscriptionService.getSubscription(organizationId))) {
      return null;
    }
    try {
      return await this._stripeService.getInviteDiscount(organizationId);
    } catch (err) {
      // The billing page then shows the regular price instead of an error.
      console.error('invite_discount_lookup_failed', organizationId, err);
      return null;
    }
  }
}
