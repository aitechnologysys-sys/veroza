import { Injectable } from '@nestjs/common';
import { isBillingEnabled } from '@gitroom/helpers/utils/is.billing.enabled';
import { StripeService } from '@gitroom/nestjs-libraries/services/stripe.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { InfluencerRepository } from '@gitroom/nestjs-libraries/database/prisma/influencers/influencer.repository';
import {
  MAX_FREE_MONTHS_PER_YEAR,
  countsOn,
  freeMonthsEarned,
  startOfYear,
  unpaidClosesOn,
} from '@gitroom/nestjs-libraries/database/prisma/influencers/influencer.rules';

type OpenReferral = Awaited<
  ReturnType<InfluencerRepository['openReferrals']>
>[number];
type MissedReferral = Awaited<
  ReturnType<StripeService['recentInfluencerSubscriptions']>
>[number];
type InfluencerRow = Awaited<ReturnType<InfluencerRepository['list']>>[number];

/**
 * The daily check behind influencer codes: finds out from Stripe who paid and
 * stayed 30 days, and gives the influencers their free months as credit.
 */
@Injectable()
export class InfluencerRewardService {
  constructor(
    private _repository: InfluencerRepository,
    private _stripeService: StripeService,
    private _organizationService: OrganizationService
  ) {}

  async runDailyCheck(now = new Date()) {
    const result = { checked: 0, counted: 0, freeMonths: 0, failed: 0 };
    if (
      !isBillingEnabled() ||
      (process.env.BILLING_PROVIDER || 'stripe') !== 'stripe'
    ) {
      return result;
    }

    // One bad customer or influencer must not stop the others.
    const attempt = async (what: string, run: () => Promise<unknown>) => {
      try {
        await run();
      } catch (err) {
        result.failed++;
        console.error('influencer_daily_check_failed', what, err);
      }
    };

    await attempt('missed referrals', async () => {
      for (const missed of await this._stripeService.recentInfluencerSubscriptions()) {
        await attempt(`missed ${missed.stripeSubscriptionId}`, () =>
          this.addMissedReferral(missed)
        );
      }
    });
    for (const referral of await this._repository.openReferrals()) {
      await attempt(`referral ${referral.id}`, async () => {
        result.checked++;
        if (await this.checkReferral(referral, now)) {
          result.counted++;
        }
      });
    }
    for (const influencer of await this._repository.list()) {
      await attempt(`influencer ${influencer.id}`, () =>
        this.giveFreeMonths(influencer, now, () => result.freeMonths++)
      );
    }
    return result;
  }

  // Second chance for a referral the webhook could not store.
  private async addMissedReferral({ customer, ...referral }: MissedReferral) {
    const organization = await this._organizationService.getOrgByCustomerId(
      customer
    );
    if (organization) {
      await this._repository.addReferral({
        ...referral,
        organizationId: organization.id,
      });
    }
  }

  private async checkReferral(referral: OpenReferral, now: Date) {
    const subscription = await this._stripeService.getReferredSubscription(
      referral.stripeSubscriptionId
    );
    const firstPaidAt = subscription.firstPayment?.paidAt;
    const save = (data: {
      countedAt?: Date;
      closedAt?: Date;
      closedReason?: string;
    }) =>
      this._repository.updateReferral(referral.id, {
        checkedAt: now,
        firstPaidAt,
        ...data,
      });
    const close = async (closedReason: 'cancelled' | 'refunded' | 'unpaid') => {
      await save({ closedAt: now, closedReason });
      return false;
    };

    if (subscription.ended) {
      return close('cancelled');
    }
    // Paying the open bill makes an unpaid subscription active again, and a
    // closed referral never reopens, so give them time first.
    if (
      subscription.unpaid &&
      unpaidClosesOn(firstPaidAt ?? referral.createdAt) <= now
    ) {
      return close('unpaid');
    }
    if (!subscription.firstPayment || countsOn(firstPaidAt!) > now) {
      await save({});
      return false;
    }
    // Someone who turned off a yearly renewal has still paid for the year.
    if (
      !subscription.yearly &&
      subscription.cancelledAt &&
      subscription.cancelledAt < countsOn(firstPaidAt!)
    ) {
      return close('cancelled');
    }
    // A failed renewal: Stripe is still retrying, so look again tomorrow.
    if (!subscription.active) {
      await save({});
      return false;
    }
    if (
      !(await this._stripeService.isInvoicePaymentKept(
        subscription.firstPayment.invoiceId
      ))
    ) {
      return close('refunded');
    }
    await save({ countedAt: now });
    return true;
  }

  private async giveFreeMonths(
    influencer: InfluencerRow,
    now: Date,
    onGiven: () => void
  ) {
    const counted = influencer.referrals.filter((r) => r.countedAt).length;
    const earned = freeMonthsEarned(counted, influencer);
    if (earned > influencer.rewards.length) {
      await this._repository.addRewards(influencer.id, earned);
    }
    const waiting = await this._repository.waitingRewards(influencer.id);
    if (!waiting.length) {
      return;
    }

    const givenThisYear = await this._repository.countGivenSince(
      influencer.id,
      startOfYear(now)
    );
    const organization = await this._organizationService.getOrgById(
      influencer.organizationId
    );
    for (const reward of waiting.slice(
      0,
      Math.max(0, MAX_FREE_MONTHS_PER_YEAR - givenThisYear)
    )) {
      const credit = await this._stripeService.creditFreeMonth(
        organization?.paymentId,
        reward.id
      );
      // Not a paying customer right now: the free month waits.
      if (!credit) {
        return;
      }
      await this._repository.markRewardGiven(reward.id, {
        ...credit,
        givenAt: now,
      });
      onGiven();
    }
  }
}
