import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { HttpException } from '@nestjs/common';
import { AdminController } from '@gitroom/backend/api/routes/admin.controller';
import { YouTubeDataDeletionRequestDto } from '@gitroom/nestjs-libraries/dtos/integrations/youtube.data.deletion.request.dto';

describe('AdminController — YouTube data deletion requests', () => {
  const setup = () => {
    const deletion = {
      processDeletionRequest: jest.fn(async () => ({ confirmed: false, targets: [] })),
    };
    const controller = new AdminController({} as any, {} as any, deletion as any);
    return { controller, deletion };
  };
  const admin = { id: 'u1', isSuperAdmin: true } as any;
  const dto = (body: object) => plainToInstance(YouTubeDataDeletionRequestDto, body);

  it('refuses anyone but a super admin', async () => {
    const { controller, deletion } = setup();

    await expect(
      controller.youtubeDataDeletion({ id: 'u2', isSuperAdmin: false } as any, dto({ email: 'a@b.co' }))
    ).rejects.toBeInstanceOf(HttpException);
    expect(deletion.processDeletionRequest).not.toHaveBeenCalled();
  });

  it('needs an email, organizationId or integrationId', async () => {
    const { controller, deletion } = setup();

    await expect(controller.youtubeDataDeletion(admin, dto({}))).rejects.toThrow(
      'Give an email, organizationId or integrationId'
    );
    expect(deletion.processDeletionRequest).not.toHaveBeenCalled();
  });

  it('is a dry run unless confirm is exactly true', async () => {
    const { controller, deletion } = setup();

    await controller.youtubeDataDeletion(admin, dto({ organizationId: 'org-1' }));
    await controller.youtubeDataDeletion(admin, dto({ organizationId: 'org-1', confirm: true }));

    expect(deletion.processDeletionRequest.mock.calls).toEqual([
      [{ email: undefined, organizationId: 'org-1', integrationId: undefined }, false],
      [{ email: undefined, organizationId: 'org-1', integrationId: undefined }, true],
    ]);
  });
});

describe('YouTubeDataDeletionRequestDto', () => {
  const check = async (body: object) => {
    const instance = plainToInstance(YouTubeDataDeletionRequestDto, body);
    return { instance, errors: await validate(instance) };
  };

  it('trims and accepts an email', async () => {
    const { instance, errors } = await check({ email: '  person@example.com ' });
    expect(errors).toHaveLength(0);
    expect(instance.email).toBe('person@example.com');
  });

  it.each([
    [{ email: 'not-an-email' }],
    [{ organizationId: 42 }],
    [{ integrationId: ['x'] }],
    [{ organizationId: 'org-1', confirm: 'yes' }],
  ])('rejects %j', async (body) => {
    const { errors } = await check(body);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('accepts ids and confirm: true', async () => {
    const { errors } = await check({ organizationId: 'org-1', integrationId: 'int-1', confirm: true });
    expect(errors).toHaveLength(0);
  });
});
