import { Injectable } from '@nestjs/common';
import {
  InfluencerRepository,
  InfluencerSettings,
  NewReferral,
} from '@gitroom/nestjs-libraries/database/prisma/influencers/influencer.repository';
import { FoundingSeatService } from '@gitroom/nestjs-libraries/database/prisma/founding-seats/founding.seat.service';
import {
  MAX_FREE_MONTHS_PER_YEAR,
  countsOn,
  customersNeeded,
  freeMonthsEarned,
  normalizeCode,
  startOfYear,
} from '@gitroom/nestjs-libraries/database/prisma/influencers/influencer.rules';

const LATE_CHECK_MS = 48 * 60 * 60 * 1000;

export type InviteProblem = 'unknown' | 'off' | 'own' | 'returning';

export interface Invite {
  influencerId: string;
  code: string;
  name: string;
  percent: number;
}

type InfluencerRow = NonNullable<
  Awaited<ReturnType<InfluencerRepository['get']>>
>;
type ReferralRow = InfluencerRow['referrals'][number];

const referralStatus = (referral: ReferralRow) => {
  if (referral.countedAt) return 'counted' as const;
  if (referral.closedAt) return 'closed' as const;
  return referral.firstPaidAt ? ('waiting' as const) : ('trial' as const);
};

@Injectable()
export class InfluencerService {
  constructor(
    private _repository: InfluencerRepository,
    private _foundingSeatService: FoundingSeatService
  ) {}

  /** Can this customer use this code at checkout? */
  async checkCode(
    rawCode: unknown,
    organizationId: string,
    userId: string
  ): Promise<{ invite: Invite } | { problem: InviteProblem }> {
    const code = normalizeCode(rawCode);
    const influencer = code ? await this._repository.findByCode(code) : null;
    if (!influencer) {
      return { problem: 'unknown' };
    }
    if (influencer.disabledAt) {
      return { problem: 'off' };
    }
    if (
      influencer.organizationId === organizationId ||
      (await this._repository.isMember(influencer.organizationId, userId))
    ) {
      return { problem: 'own' };
    }
    if (await this._foundingSeatService.hasEverSubscribed(organizationId)) {
      return { problem: 'returning' };
    }
    return {
      invite: {
        influencerId: influencer.id,
        code: influencer.code,
        name: influencer.name,
        percent: influencer.percent,
      },
    };
  }

  startReferral(referral: NewReferral) {
    return this._repository.addReferral(referral);
  }

  async create(
    body: InfluencerSettings & {
      email: string;
      code: string;
      organizationId?: string;
    }
  ) {
    const code = normalizeCode(body.code);
    if (!code) {
      return { saved: false as const, reason: 'invalid_code' as const };
    }
    const taken = await this._repository.findByCode(code);
    if (taken) {
      return {
        saved: false as const,
        reason: 'code_taken' as const,
        takenBy: taken.name,
      };
    }

    const owned = await this._repository.ownedWorkspaces(body.email.trim());
    const candidates = body.organizationId
      ? owned.filter((workspace) => workspace.id === body.organizationId)
      : owned;
    if (!candidates.length) {
      return { saved: false as const, reason: 'no_account' as const };
    }
    if (candidates.length > 1) {
      return {
        saved: false as const,
        reason: 'choose_workspace' as const,
        workspaces: candidates,
      };
    }
    const organizationId = candidates[0].id;
    if (await this._repository.findByOrganization(organizationId)) {
      return { saved: false as const, reason: 'already_influencer' as const };
    }

    const { id } = await this._repository.create({
      organizationId,
      code,
      name: body.name.trim(),
      percent: body.percent,
      firstRewardAt: body.firstRewardAt,
      rewardEvery: body.rewardEvery,
    });
    return { saved: true as const, id };
  }

  async update(
    id: string,
    body: InfluencerSettings & { active: boolean; confirmed?: boolean },
    now = new Date()
  ) {
    const influencer = await this._repository.get(id);
    if (!influencer) {
      return { saved: false as const, reason: 'not_found' as const };
    }

    const { counted, freeMonths } = this.summary(influencer, now);
    const dueAtOnce = freeMonthsEarned(counted, body) - freeMonths;
    if (dueAtOnce > 0 && !body.confirmed) {
      return {
        saved: false as const,
        reason: 'confirm_free_months' as const,
        freeMonths: dueAtOnce,
      };
    }

    await this._repository.update(id, {
      name: body.name.trim(),
      percent: body.percent,
      firstRewardAt: body.firstRewardAt,
      rewardEvery: body.rewardEvery,
      disabledAt: body.active ? null : influencer.disabledAt ?? now,
    });
    return { saved: true as const, id };
  }

  async list(now = new Date()) {
    const influencers = await this._repository.list();
    const lateSince = now.getTime() - LATE_CHECK_MS;
    const late = influencers
      .flatMap((influencer) => influencer.referrals)
      .filter((referral) => !referral.countedAt && !referral.closedAt)
      .map((referral) => referral.checkedAt ?? referral.createdAt)
      .filter((checked) => checked.getTime() < lateSince)
      .sort((a, b) => a.getTime() - b.getTime());

    return {
      influencers: influencers.map((row) => this.summary(row, now)),
      lateChecks: late.length,
      lateSince: late[0]?.toISOString() ?? null,
    };
  }

  async get(id: string, now = new Date()) {
    const influencer = await this._repository.get(id);
    if (!influencer) {
      return null;
    }
    const organizations = new Map(
      (
        await this._repository.organizationsWithPlan(
          influencer.referrals.map((referral) => referral.organizationId)
        )
      ).map((organization) => [organization.id, organization])
    );

    return {
      ...this.summary(influencer, now),
      customers: influencer.referrals.map((referral) => {
        const organization = organizations.get(referral.organizationId);
        const status = referralStatus(referral);
        return {
          id: referral.id,
          name: organization?.name ?? null,
          tier: organization?.subscription?.subscriptionTier ?? null,
          period: organization?.subscription?.period ?? null,
          status,
          countedAt: referral.countedAt?.toISOString() ?? null,
          countsOn:
            status === 'waiting'
              ? countsOn(referral.firstPaidAt!).toISOString()
              : null,
          closedReason: referral.closedReason,
        };
      }),
      rewards: influencer.rewards.map((reward) => ({
        step: reward.step,
        amount: reward.amount,
        currency: reward.currency,
        givenAt: reward.givenAt?.toISOString() ?? null,
      })),
    };
  }

  private summary(influencer: InfluencerRow, now: Date) {
    const count = (status: ReturnType<typeof referralStatus>) =>
      influencer.referrals.filter((r) => referralStatus(r) === status).length;
    const counted = count('counted');
    const given = influencer.rewards.filter((reward) => reward.givenAt);
    const givenThisYear = given.filter(
      (reward) => reward.givenAt! >= startOfYear(now)
    ).length;
    // Never below what was already given, even if the numbers went up since.
    const freeMonths = Math.max(
      influencer.rewards.length,
      freeMonthsEarned(counted, influencer)
    );

    return {
      id: influencer.id,
      name: influencer.name,
      code: influencer.code,
      percent: influencer.percent,
      firstRewardAt: influencer.firstRewardAt,
      rewardEvery: influencer.rewardEvery,
      active: !influencer.disabledAt,
      trial: count('trial'),
      waiting: count('waiting'),
      counted,
      freeMonths,
      freeMonthsWaiting: freeMonths - given.length,
      yearLimitReached: givenThisYear >= MAX_FREE_MONTHS_PER_YEAR,
      toNextFreeMonth: customersNeeded(counted, freeMonths + 1, influencer),
    };
  }
}
