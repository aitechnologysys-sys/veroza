import {
  FoundingSeatService,
  OPEN_FOUNDING_SEATS,
} from '@gitroom/nestjs-libraries/database/prisma/founding-seats/founding.seat.service';

const NOW = new Date('2026-12-01T10:00:00Z');

function makeService(overrides: Record<string, any> = {}) {
  const repository = {
    getFilledAt: jest.fn().mockResolvedValue(null),
    findByOrg: jest.fn().mockResolvedValue(null),
    hasEverSubscribed: jest.fn().mockResolvedValue(false),
    countTaken: jest.fn().mockResolvedValue(0),
    reserve: jest.fn().mockResolvedValue('reserved'),
    hold: jest.fn(),
    confirm: jest.fn(),
    release: jest.fn(),
    ...overrides,
  };
  return { service: new FoundingSeatService(repository as any), repository };
}

describe('isEligible', () => {
  it('is true for a new org while seats are free, and takes no seat', async () => {
    const { service, repository } = makeService({ countTaken: jest.fn().mockResolvedValue(82) });

    await expect(service.isEligible('org_1', NOW)).resolves.toBe(true);
    expect(repository.countTaken).toHaveBeenCalledWith(NOW, 'org_1');
    expect(repository.reserve).not.toHaveBeenCalled();
  });

  it('is false once held + confirmed + live reservations of others reach the 83 open seats', async () => {
    const { service } = makeService({ countTaken: jest.fn().mockResolvedValue(83) });
    await expect(service.isEligible('org_1', NOW)).resolves.toBe(false);
  });

  it('stays true for an org that only reserved before (it can come back)', async () => {
    const { service } = makeService({
      findByOrg: jest.fn().mockResolvedValue({ reservedUntil: new Date('2026-11-30T10:00:00Z'), heldAt: null, confirmedAt: null }),
    });
    await expect(service.isEligible('org_1', NOW)).resolves.toBe(true);
  });

  it.each([
    ['held a seat', { heldAt: NOW, confirmedAt: null }],
    ['confirmed a seat', { heldAt: NOW, confirmedAt: NOW }],
  ])('is false for an org that has %s before', async (_label, seat) => {
    const { service } = makeService({ findByOrg: jest.fn().mockResolvedValue(seat) });
    await expect(service.isEligible('org_1', NOW)).resolves.toBe(false);
  });

  it('is false for an org that ever had a subscription (returning or existing customer)', async () => {
    const { service } = makeService({ hasEverSubscribed: jest.fn().mockResolvedValue(true) });
    await expect(service.isEligible('org_1', NOW)).resolves.toBe(false);
  });

  it('is false once the offer is closed', async () => {
    const { service } = makeService({ getFilledAt: jest.fn().mockResolvedValue(NOW) });
    await expect(service.isEligible('org_1', NOW)).resolves.toBe(false);
  });
});

describe('reserve', () => {
  it('holds the seat for 60 minutes against the 83 open seats', async () => {
    const { service, repository } = makeService();

    await expect(service.reserve('org_1', NOW)).resolves.toBe('reserved');
    expect(repository.reserve).toHaveBeenCalledWith(
      'org_1',
      new Date('2026-12-01T11:00:00Z'),
      NOW,
      OPEN_FOUNDING_SEATS
    );
  });

  it('refuses an org that ever had a subscription, without touching the seats', async () => {
    const { service, repository } = makeService({ hasEverSubscribed: jest.fn().mockResolvedValue(true) });

    await expect(service.reserve('org_1', NOW)).resolves.toBe('ineligible');
    expect(repository.reserve).not.toHaveBeenCalled();
  });
});

describe('getCount', () => {
  it('reports seats left from what is taken, after the 17 team seats', async () => {
    const { service } = makeService({ countTaken: jest.fn().mockResolvedValue(37) });
    await expect(service.getCount(NOW)).resolves.toEqual({ total: 100, left: 46, filledAt: null });
  });

  it('shows 83 of 100 left before anyone takes a seat', async () => {
    const { service } = makeService();
    await expect(service.getCount(NOW)).resolves.toEqual({ total: 100, left: 83, filledAt: null });
  });

  it('never reports fewer than zero left', async () => {
    const { service } = makeService({ countTaken: jest.fn().mockResolvedValue(90) });
    await expect(service.getCount(NOW)).resolves.toEqual({ total: 100, left: 0, filledAt: null });
  });

  it('reports zero left once the offer is closed', async () => {
    const { service } = makeService({
      countTaken: jest.fn().mockResolvedValue(97),
      getFilledAt: jest.fn().mockResolvedValue(NOW),
    });
    await expect(service.getCount(NOW)).resolves.toEqual({ total: 100, left: 0, filledAt: NOW });
  });

  it('serves the same answer for 60 seconds without asking the database again', async () => {
    const { service, repository } = makeService({ countTaken: jest.fn().mockResolvedValue(10) });

    await service.getCount(NOW);
    await service.getCount(new Date(NOW.getTime() + 59_000));
    expect(repository.countTaken).toHaveBeenCalledTimes(1);

    await service.getCount(new Date(NOW.getTime() + 61_000));
    expect(repository.countTaken).toHaveBeenCalledTimes(2);
  });
});

describe('isMember', () => {
  it.each([
    [{ heldAt: NOW, confirmedAt: null, releasedAt: null }, true],
    [{ heldAt: NOW, confirmedAt: NOW, releasedAt: null }, true],
    [{ heldAt: NOW, confirmedAt: NOW, releasedAt: NOW }, false],
    [{ heldAt: null, confirmedAt: null, releasedAt: null, reservedUntil: NOW }, false],
    [null, false],
  ])('seat %o → member %s', async (seat, expected) => {
    const { service } = makeService({ findByOrg: jest.fn().mockResolvedValue(seat) });
    await expect(service.isMember('org_1')).resolves.toBe(expected);
  });
});

describe('passes through', () => {
  it('hold, confirm and release reach the repository with the cap and time', async () => {
    const { service, repository } = makeService();

    await service.hold('org_1', 'sub_1', NOW);
    await service.confirm('org_1', 'sub_1', NOW);
    await service.release('sub_1', NOW);

    expect(repository.hold).toHaveBeenCalledWith('org_1', 'sub_1', NOW);
    expect(repository.confirm).toHaveBeenCalledWith('org_1', 'sub_1', NOW, OPEN_FOUNDING_SEATS);
    expect(repository.release).toHaveBeenCalledWith('sub_1', NOW);
  });
});

it('knows whether an org ever subscribed', async () => {
  const { service, repository } = makeService({ hasEverSubscribed: jest.fn().mockResolvedValue(true) });
  await expect(service.hasEverSubscribed('org_1')).resolves.toBe(true);
  expect(repository.hasEverSubscribed).toHaveBeenCalledWith('org_1');
});
