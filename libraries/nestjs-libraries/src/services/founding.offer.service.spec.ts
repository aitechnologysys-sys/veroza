import { FoundingOfferService } from '@gitroom/nestjs-libraries/services/founding.offer.service';

const ENV = { BILLING_ENABLED: process.env.BILLING_ENABLED, BILLING_PROVIDER: process.env.BILLING_PROVIDER };
const COUPONS = {
  MONTHLY: { id: 'founding_monthly', percent: 20 },
  YEARLY: { id: 'founding_yearly', percent: 45 },
};

function makeService() {
  const stripe = { getFoundingCoupons: jest.fn().mockResolvedValue(COUPONS) };
  const seats = {
    getCount: jest.fn().mockResolvedValue({ total: 100, left: 63, filledAt: null }),
    isMember: jest.fn().mockResolvedValue(false),
  };
  const subscriptions = { getSubscription: jest.fn().mockResolvedValue({ period: 'YEARLY' }) };
  const service = new FoundingOfferService(stripe as any, seats as any, subscriptions as any);
  return { service, stripe, seats, subscriptions };
}

beforeEach(() => {
  process.env.BILLING_ENABLED = 'true';
  delete process.env.BILLING_PROVIDER;
});

afterAll(() => {
  for (const [key, value] of Object.entries(ENV)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('seatsStatus', () => {
  it('is open with the live count when billing runs on Stripe and both coupons exist', async () => {
    await expect(makeService().service.seatsStatus()).resolves.toEqual({
      total: 100,
      left: 63,
      state: 'open',
      filledAt: null,
      percents: { MONTHLY: 20, YEARLY: 45 },
    });
  });

  it('is closed, with the date, once the offer filled', async () => {
    const { service, seats } = makeService();
    seats.getCount.mockResolvedValue({ total: 100, left: 0, filledAt: new Date('2026-12-20T09:00:00Z') });

    await expect(service.seatsStatus()).resolves.toEqual({
      total: 100,
      left: 0,
      state: 'closed',
      filledAt: '2026-12-20T09:00:00.000Z',
      percents: { MONTHLY: 20, YEARLY: 45 },
    });
  });

  it.each([
    ['billing is off (self-hosted)', () => (process.env.BILLING_ENABLED = 'false')],
    ['the web provider is Polar', () => (process.env.BILLING_PROVIDER = 'polar')],
  ])('is off when %s, without asking Stripe or the database', async (_label, setup) => {
    setup();
    const { service, stripe, seats } = makeService();

    await expect(service.seatsStatus()).resolves.toMatchObject({ state: 'off' });
    expect(stripe.getFoundingCoupons).not.toHaveBeenCalled();
    expect(seats.getCount).not.toHaveBeenCalled();
  });

  it('is off until both founding coupons exist in Stripe', async () => {
    const { service, stripe, seats } = makeService();
    stripe.getFoundingCoupons.mockResolvedValue({ MONTHLY: COUPONS.MONTHLY });

    await expect(service.seatsStatus()).resolves.toMatchObject({ state: 'off' });
    expect(seats.getCount).not.toHaveBeenCalled();
  });
});

describe('membership', () => {
  it('says "not a member" for everyone else', async () => {
    await expect(makeService().service.membership('org_1')).resolves.toEqual({ member: false });
  });

  it('gives a member the percent of their current period and of both periods', async () => {
    const { service, seats } = makeService();
    seats.isMember.mockResolvedValue(true);

    await expect(service.membership('org_1')).resolves.toEqual({
      member: true,
      period: 'YEARLY',
      percent: 45,
      percents: { MONTHLY: 20, YEARLY: 45 },
    });
  });

  it('still says "member" when the subscription row is missing', async () => {
    const { service, seats, subscriptions } = makeService();
    seats.isMember.mockResolvedValue(true);
    subscriptions.getSubscription.mockResolvedValue(null);

    await expect(service.membership('org_1')).resolves.toEqual({
      member: true,
      period: null,
      percent: null,
      percents: { MONTHLY: 20, YEARLY: 45 },
    });
  });

  it('gives no prices when a founding coupon is missing', async () => {
    const { service, seats, stripe } = makeService();
    seats.isMember.mockResolvedValue(true);
    stripe.getFoundingCoupons.mockResolvedValue({ YEARLY: COUPONS.YEARLY });

    await expect(service.membership('org_1')).resolves.toEqual({
      member: true,
      period: 'YEARLY',
      percent: 45,
      percents: null,
    });
  });
});
