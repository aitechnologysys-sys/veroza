// Pulls in jsdom, an ESM package Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { PublicController } from '@gitroom/backend/api/routes/public.controller';
import { ThrottlerRealIpGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';

describe('PublicController, client preview', () => {
  const postsService = {
    getPublicPreview: jest.fn(async () => [{ id: 'post1' }]),
    getApproval: jest.fn(async (..._args: any[]) => null),
    decideAsClient: jest.fn(async () => ({ late: false })),
  };
  const controller = new PublicController(
    {} as any,
    {} as any,
    postsService as any,
    {} as any,
    {} as any
  );

  it('shows only what the public preview allows', async () => {
    await expect(controller.getPreview('post1')).resolves.toEqual([{ id: 'post1' }]);
    expect(postsService.getPublicPreview).toHaveBeenCalledWith('post1');
  });

  it('a post that needs no approval says so', async () => {
    await expect(controller.getApproval('post1')).resolves.toEqual({ approval: null });
    expect(postsService.getApproval).toHaveBeenCalledWith('post1');
  });

  it('passes the decision on with the address for the captcha check', async () => {
    const body = { decision: 'approve', version: 1, name: 'Maria' } as any;

    await controller.decideApproval('post1', body, '203.0.113.9');

    expect(postsService.decideAsClient).toHaveBeenCalledWith('post1', body, '203.0.113.9');
  });

  it('guest decisions are rate limited by address', () => {
    const route = PublicController.prototype.decideApproval;

    expect(Reflect.getMetadata(GUARDS_METADATA, route)).toContain(ThrottlerRealIpGuard);
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', route)).toBe(120);
  });
});
