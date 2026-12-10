import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  PrismaRepository,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

export type ReserveResult = 'reserved' | 'full' | 'closed' | 'ineligible';

// One lock for every write that checks the cap, so two customers can never
// both get the last seat.
const SEAT_LOCK_KEY = 4_120_100;

const takenWhere = (now: Date): Prisma.FoundingSeatWhereInput => ({
  releasedAt: null,
  OR: [
    { heldAt: { not: null } },
    { confirmedAt: { not: null } },
    { reservedUntil: { gt: now } },
  ],
});

@Injectable()
export class FoundingSeatRepository {
  constructor(
    private _seat: PrismaRepository<'foundingSeat'>,
    private _subscription: PrismaRepository<'subscription'>,
    private _transaction: PrismaTransaction
  ) {}

  findByOrg(organizationId: string) {
    return this._seat.model.foundingSeat.findUnique({ where: { organizationId } });
  }

  async hasEverSubscribed(organizationId: string) {
    const row = await this._subscription.model.subscription.findFirst({
      where: { organizationId },
      select: { id: true },
    });
    return !!row;
  }

  async getFilledAt() {
    const row = await this._seat.model.foundingSeat.findFirst({
      where: { filledAt: { not: null } },
      select: { filledAt: true },
    });
    return row?.filledAt ?? null;
  }

  countTaken(now: Date, exceptOrganizationId?: string) {
    return this._seat.model.foundingSeat.count({
      where: {
        ...takenWhere(now),
        ...(exceptOrganizationId
          ? { organizationId: { not: exceptOrganizationId } }
          : {}),
      },
    });
  }

  reserve(organizationId: string, until: Date, now: Date, cap: number) {
    return this._transaction.model.$transaction(
      async (tx): Promise<ReserveResult> => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SEAT_LOCK_KEY})`;

        if (await tx.foundingSeat.findFirst({ where: { filledAt: { not: null } } })) {
          return 'closed';
        }

        const own = await tx.foundingSeat.findUnique({ where: { organizationId } });
        if (own?.heldAt || own?.confirmedAt) {
          return 'ineligible';
        }

        const taken = await tx.foundingSeat.count({
          where: { ...takenWhere(now), organizationId: { not: organizationId } },
        });
        if (taken >= cap) {
          return 'full';
        }

        await tx.foundingSeat.upsert({
          where: { organizationId },
          create: { organizationId, reservedUntil: until },
          update: { reservedUntil: until },
        });
        return 'reserved';
      }
    );
  }

  hold(organizationId: string, stripeSubscriptionId: string, now: Date) {
    return this._seat.model.foundingSeat.upsert({
      where: { organizationId },
      create: { organizationId, stripeSubscriptionId, heldAt: now },
      update: {
        stripeSubscriptionId,
        heldAt: now,
        reservedUntil: null,
        releasedAt: null,
      },
    });
  }

  confirm(
    organizationId: string,
    stripeSubscriptionId: string,
    now: Date,
    cap: number
  ) {
    return this._transaction.model.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SEAT_LOCK_KEY})`;

      const own = await tx.foundingSeat.findUnique({ where: { organizationId } });
      if (own?.confirmedAt) {
        return;
      }

      await tx.foundingSeat.upsert({
        where: { organizationId },
        create: { organizationId, stripeSubscriptionId, heldAt: now, confirmedAt: now },
        update: {
          stripeSubscriptionId,
          heldAt: own?.heldAt ?? now,
          confirmedAt: now,
          reservedUntil: null,
          releasedAt: null,
        },
      });

      const alreadyClosed = await tx.foundingSeat.findFirst({
        where: { filledAt: { not: null } },
      });
      const paid = await tx.foundingSeat.count({
        where: { confirmedAt: { not: null }, releasedAt: null },
      });
      if (!alreadyClosed && paid >= cap) {
        await tx.foundingSeat.update({
          where: { organizationId },
          data: { filledAt: now },
        });
      }
    });
  }

  release(stripeSubscriptionId: string, now: Date) {
    return this._seat.model.foundingSeat.updateMany({
      where: { stripeSubscriptionId, releasedAt: null },
      data: { releasedAt: now },
    });
  }
}
