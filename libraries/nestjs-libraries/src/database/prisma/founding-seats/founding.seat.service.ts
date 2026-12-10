import { Injectable } from '@nestjs/common';
import {
  FoundingSeatRepository,
  ReserveResult,
} from '@gitroom/nestjs-libraries/database/prisma/founding-seats/founding.seat.repository';

export const FOUNDING_SEATS_TOTAL = 100;
// Long enough for a slow 3-D Secure step between pressing the button and
// Stripe creating the subscription.
const RESERVATION_MINUTES = 60;
const COUNT_CACHE_MS = 60_000;

export interface FoundingSeatCount {
  total: number;
  left: number;
  filledAt: Date | null;
}

@Injectable()
export class FoundingSeatService {
  private countCache: { value: FoundingSeatCount; at: number } | null = null;

  constructor(private _repository: FoundingSeatRepository) {}

  /** May this org still get the founding discount at checkout? */
  async isEligible(organizationId: string, now = new Date()) {
    if (await this._repository.getFilledAt()) {
      return false;
    }
    const own = await this._repository.findByOrg(organizationId);
    if (own?.heldAt || own?.confirmedAt) {
      return false;
    }
    if (await this._repository.hasEverSubscribed(organizationId)) {
      return false;
    }
    const taken = await this._repository.countTaken(now, organizationId);
    return taken < FOUNDING_SEATS_TOTAL;
  }

  async reserve(organizationId: string, now = new Date()): Promise<ReserveResult> {
    if (await this._repository.hasEverSubscribed(organizationId)) {
      return 'ineligible';
    }
    const until = new Date(now.getTime() + RESERVATION_MINUTES * 60_000);
    return this._repository.reserve(organizationId, until, now, FOUNDING_SEATS_TOTAL);
  }

  hold(organizationId: string, stripeSubscriptionId: string, now = new Date()) {
    return this._repository.hold(organizationId, stripeSubscriptionId, now);
  }

  confirm(organizationId: string, stripeSubscriptionId: string, now = new Date()) {
    return this._repository.confirm(
      organizationId,
      stripeSubscriptionId,
      now,
      FOUNDING_SEATS_TOTAL
    );
  }

  release(stripeSubscriptionId: string, now = new Date()) {
    return this._repository.release(stripeSubscriptionId, now);
  }

  async isMember(organizationId: string) {
    const own = await this._repository.findByOrg(organizationId);
    return !!own && !own.releasedAt && !!(own.heldAt || own.confirmedAt);
  }

  async getCount(now = new Date()): Promise<FoundingSeatCount> {
    const cached = this.countCache;
    if (cached && now.getTime() - cached.at < COUNT_CACHE_MS) {
      return cached.value;
    }
    const [taken, filledAt] = await Promise.all([
      this._repository.countTaken(now),
      this._repository.getFilledAt(),
    ]);
    const value = {
      total: FOUNDING_SEATS_TOTAL,
      left: filledAt ? 0 : Math.max(0, FOUNDING_SEATS_TOTAL - taken),
      filledAt,
    };
    this.countCache = { value, at: now.getTime() };
    return value;
  }
}
