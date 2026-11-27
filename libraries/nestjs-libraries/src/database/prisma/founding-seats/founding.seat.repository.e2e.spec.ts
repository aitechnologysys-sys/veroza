/**
 * The 100-seat rules against a real Postgres (advisory lock, unique org).
 * Skipped unless DB_E2E_DATABASE_URL points at a throwaway database with the
 * schema pushed (CI does this; locally see the test-local skill).
 */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { FoundingSeatRepository } from '@gitroom/nestjs-libraries/database/prisma/founding-seats/founding.seat.repository';

const DATABASE_URL = process.env.DB_E2E_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

describeDb('FoundingSeatRepository (real Postgres)', () => {
  let prisma: PrismaClient;
  let repository: FoundingSeatRepository;
  const NOW = new Date('2026-12-01T10:00:00Z');
  const LATER = new Date('2026-12-01T11:00:00Z');
  const org = () => `e2e-org-${randomUUID()}`;

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const wrap = { model: prisma } as any;
    repository = new FoundingSeatRepository(wrap, wrap, wrap);
  });

  beforeEach(() => prisma.foundingSeat.deleteMany({}));

  afterAll(async () => {
    await prisma.foundingSeat.deleteMany({});
    await prisma.$disconnect();
  });

  it('never lets parallel reservations go past the cap', async () => {
    const orgs = Array.from({ length: 12 }, org);

    const results = await Promise.all(orgs.map((id) => repository.reserve(id, LATER, NOW, 10)));

    expect(results.filter((r) => r === 'reserved')).toHaveLength(10);
    expect(results.filter((r) => r === 'full')).toHaveLength(2);
    await expect(repository.countTaken(NOW)).resolves.toBe(10);
  });

  it('lets the same org reserve again without taking a second seat', async () => {
    const id = org();
    await repository.reserve(id, LATER, NOW, 10);
    await repository.reserve(id, LATER, NOW, 10);

    await expect(prisma.foundingSeat.count({ where: { organizationId: id } })).resolves.toBe(1);
    await expect(repository.countTaken(NOW)).resolves.toBe(1);
  });

  it('stops counting a reservation once it lapses', async () => {
    await repository.reserve(org(), LATER, NOW, 10);
    await expect(repository.countTaken(new Date('2026-12-01T11:00:01Z'))).resolves.toBe(0);
  });

  it('refuses a reservation for an org that already held a seat', async () => {
    const id = org();
    await repository.hold(id, `sub_${randomUUID()}`, NOW);
    await expect(repository.reserve(id, LATER, NOW, 10)).resolves.toBe('ineligible');
  });

  it('closes the offer when the cap-th seat is paid, and keeps it closed after a release', async () => {
    const subs: string[] = [];
    for (let i = 0; i < 3; i++) {
      const sub = `sub_${randomUUID()}`;
      subs.push(sub);
      await repository.hold(org(), sub, NOW);
    }
    const orgs = await prisma.foundingSeat.findMany({ select: { organizationId: true, stripeSubscriptionId: true } });

    for (const seat of orgs.slice(0, 2)) {
      await repository.confirm(seat.organizationId, seat.stripeSubscriptionId!, NOW, 3);
    }
    await expect(repository.getFilledAt()).resolves.toBeNull();

    await repository.confirm(orgs[2].organizationId, orgs[2].stripeSubscriptionId!, NOW, 3);
    await expect(repository.getFilledAt()).resolves.toEqual(NOW);

    await repository.release(subs[0], LATER);
    await expect(repository.reserve(org(), LATER, LATER, 3)).resolves.toBe('closed');
  });

  it('confirms a paid subscription that never held (webhooks out of order)', async () => {
    const id = org();
    await repository.confirm(id, 'sub_out_of_order', NOW, 100);

    const seat = await repository.findByOrg(id);
    expect(seat).toMatchObject({ stripeSubscriptionId: 'sub_out_of_order', confirmedAt: NOW, heldAt: NOW });
  });

  it('confirming twice is a no-op', async () => {
    const id = org();
    await repository.confirm(id, 'sub_twice', NOW, 100);
    await repository.confirm(id, 'sub_twice', LATER, 100);

    await expect(repository.findByOrg(id)).resolves.toMatchObject({ confirmedAt: NOW });
  });

  it('knows when an org has never subscribed', async () => {
    await expect(repository.hasEverSubscribed(org())).resolves.toBe(false);
  });

  describe('with a real organization and subscription', () => {
    let organizationId: string;

    beforeEach(async () => {
      const organization = await prisma.organization.create({ data: { name: `e2e ${randomUUID()}` } });
      organizationId = organization.id;
      await prisma.subscription.create({
        data: {
          organizationId,
          subscriptionTier: 'STANDARD',
          period: 'MONTHLY',
          totalChannels: 5,
          deletedAt: new Date('2026-11-01T00:00:00Z'),
        },
      });
    });

    afterEach(async () => {
      await prisma.subscription.deleteMany({ where: { organizationId } });
      await prisma.organization.deleteMany({ where: { id: organizationId } });
    });

    it('counts a cancelled (soft-deleted) subscription as "has subscribed"', async () => {
      await expect(repository.hasEverSubscribed(organizationId)).resolves.toBe(true);
    });

    it('never writes the Subscription table while holding, confirming and releasing', async () => {
      const before = await prisma.subscription.findMany({ where: { organizationId } });

      await repository.hold(organizationId, 'sub_guard', NOW);
      await repository.confirm(organizationId, 'sub_guard', NOW, 100);
      await repository.release('sub_guard', LATER);

      await expect(prisma.subscription.findMany({ where: { organizationId } })).resolves.toEqual(before);
    });
  });

  it('gives a released seat back while the offer is still open', async () => {
    const subs = [`sub_${randomUUID()}`, `sub_${randomUUID()}`];
    await repository.hold(org(), subs[0], NOW);
    await repository.hold(org(), subs[1], NOW);
    await expect(repository.reserve(org(), LATER, NOW, 2)).resolves.toBe('full');

    await repository.release(subs[0], NOW);

    await expect(repository.countTaken(NOW)).resolves.toBe(1);
    await expect(repository.reserve(org(), LATER, NOW, 2)).resolves.toBe('reserved');
  });

  it('releases only the seat of the subscription that ended', async () => {
    const a = org();
    const b = org();
    await repository.hold(a, 'sub_a', NOW);
    await repository.hold(b, 'sub_b', NOW);

    await repository.release('sub_a', LATER);

    await expect(repository.findByOrg(a)).resolves.toMatchObject({ releasedAt: LATER });
    await expect(repository.findByOrg(b)).resolves.toMatchObject({ releasedAt: null });
  });
});
