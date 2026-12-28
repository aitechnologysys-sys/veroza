import { Injectable } from '@nestjs/common';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

export interface InfluencerSettings {
  name: string;
  percent: number;
  firstRewardAt: number;
  rewardEvery: number;
}

export interface NewReferral {
  influencerId: string;
  organizationId: string;
  stripeSubscriptionId: string;
  percent: number;
}

@Injectable()
export class InfluencerRepository {
  constructor(
    private _influencer: PrismaRepository<'influencer'>,
    private _referral: PrismaRepository<'influencerReferral'>,
    private _reward: PrismaRepository<'influencerReward'>,
    private _organization: PrismaRepository<'organization'>,
    private _userOrganization: PrismaRepository<'userOrganization'>
  ) {}

  findByCode(code: string) {
    return this._influencer.model.influencer.findUnique({ where: { code } });
  }

  findByOrganization(organizationId: string) {
    return this._influencer.model.influencer.findUnique({
      where: { organizationId },
    });
  }

  list() {
    return this._influencer.model.influencer.findMany({
      orderBy: { createdAt: 'asc' },
      include: { referrals: true, rewards: true },
    });
  }

  get(id: string) {
    return this._influencer.model.influencer.findUnique({
      where: { id },
      include: {
        referrals: { orderBy: { createdAt: 'desc' } },
        rewards: { orderBy: { step: 'asc' } },
      },
    });
  }

  create(data: InfluencerSettings & { organizationId: string; code: string }) {
    return this._influencer.model.influencer.create({ data });
  }

  update(id: string, data: InfluencerSettings & { disabledAt: Date | null }) {
    return this._influencer.model.influencer.update({ where: { id }, data });
  }

  /** Workspaces this person owns, whichever way they sign in. */
  ownedWorkspaces(email: string) {
    return this._organization.model.organization.findMany({
      where: {
        deletedAt: null,
        users: {
          some: {
            role: 'SUPERADMIN',
            disabled: false,
            user: {
              email: { equals: email, mode: 'insensitive' },
              deletedAt: null,
            },
          },
        },
      },
      select: { id: true, name: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async isMember(organizationId: string, userId: string) {
    const row = await this._userOrganization.model.userOrganization.findFirst({
      where: { organizationId, userId },
      select: { id: true },
    });
    return !!row;
  }

  organizationsWithPlan(ids: string[]) {
    return this._organization.model.organization.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        name: true,
        subscription: { select: { subscriptionTier: true, period: true } },
      },
    });
  }

  /** Does nothing when the customer already has a referral. */
  addReferral(data: NewReferral) {
    return this._referral.model.influencerReferral.createMany({
      data: [data],
      skipDuplicates: true,
    });
  }
}
