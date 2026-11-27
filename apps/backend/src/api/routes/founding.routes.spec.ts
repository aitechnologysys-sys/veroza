// The founding offer's HTTP surface: a public, throttled count, and two
// org-scoped billing routes.
import 'reflect-metadata';
// Pulled in through the controllers' imports; its jsdom ships ESM Jest can't
// load, and nothing here sanitises HTML.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { PublicController } from '@gitroom/backend/api/routes/public.controller';
import { BillingController } from '@gitroom/backend/api/routes/billing.controller';

const ORG = { id: 'org_1' } as any;

describe('GET /public/founding-seats', () => {
  it('returns the offer status', async () => {
    const offer = { seatsStatus: jest.fn().mockResolvedValue({ total: 100, left: 63, state: 'open', filledAt: null }) };
    const controller = new PublicController({} as any, {} as any, {} as any, {} as any, offer as any);

    await expect(controller.foundingSeats()).resolves.toEqual({ total: 100, left: 63, state: 'open', filledAt: null });
  });

  it('allows 1000 requests an hour per address', () => {
    const handler = PublicController.prototype.foundingSeats;
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(1000);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(3600000);
  });
});

describe('billing founding routes', () => {
  function makeController() {
    const offer = { membership: jest.fn().mockResolvedValue({ member: true, period: 'MONTHLY', percent: 20 }) };
    const seats = { reserve: jest.fn().mockResolvedValue('reserved') };
    const controller = new BillingController({} as any, {} as any, {} as any, {} as any, {} as any, offer as any, seats as any);
    return { controller, offer, seats };
  }

  it("GET /billing/founding answers for the caller's own org", async () => {
    const { controller, offer } = makeController();

    await expect(controller.founding(ORG)).resolves.toEqual({ member: true, period: 'MONTHLY', percent: 20 });
    expect(offer.membership).toHaveBeenCalledWith('org_1');
  });

  it("POST /billing/founding/reserve reserves for the caller's own org", async () => {
    const { controller, seats } = makeController();

    await expect(controller.reserveFoundingSeat(ORG)).resolves.toEqual({ result: 'reserved' });
    expect(seats.reserve).toHaveBeenCalledWith('org_1');
  });
});
