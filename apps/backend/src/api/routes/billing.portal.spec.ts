// "Update payment method" sends the browser to whatever `portal` this route
// returns, so a failure must come back as an error, never a 200 without a URL.
import 'reflect-metadata';
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { HttpException } from '@nestjs/common';
import { BillingController } from '@gitroom/backend/api/routes/billing.controller';

const ORG = { id: 'org_1' } as any;

function makeController(portalLink: jest.Mock) {
  const payments = {
    getProviderForOrganization: jest.fn().mockResolvedValue({ portalLink }),
  };
  const controller = new BillingController({} as any, {} as any, {} as any, payments as any, {} as any, {} as any, {} as any);
  return { controller, payments };
}

describe('GET /billing/portal', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it("returns the portal link for the caller's own org", async () => {
    const portalLink = jest.fn().mockResolvedValue({ url: 'https://billing.stripe.com/p/session_1' });
    const { controller, payments } = makeController(portalLink);

    await expect(controller.modifyPayment(ORG)).resolves.toEqual({ portal: 'https://billing.stripe.com/p/session_1' });
    expect(payments.getProviderForOrganization).toHaveBeenCalledWith('org_1', 'web');
    expect(portalLink).toHaveBeenCalledWith('org_1');
  });

  it('answers 400 and logs the reason when the provider fails', async () => {
    const reason = new Error('No such customer: cus_gone');
    const { controller } = makeController(jest.fn().mockRejectedValue(reason));

    const result = controller.modifyPayment(ORG);

    await expect(result).rejects.toBeInstanceOf(HttpException);
    await expect(result).rejects.toMatchObject({ status: 400 });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('org_1'), reason);
  });
});
