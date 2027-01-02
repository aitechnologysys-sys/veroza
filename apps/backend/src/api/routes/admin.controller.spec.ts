import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { HttpException } from '@nestjs/common';
import { AdminController } from '@gitroom/backend/api/routes/admin.controller';
import { YouTubeDataDeletionRequestDto } from '@gitroom/nestjs-libraries/dtos/integrations/youtube.data.deletion.request.dto';
import {
  CreateInfluencerDto,
  UpdateInfluencerDto,
} from '@gitroom/nestjs-libraries/dtos/admin/influencer.dto';

describe('AdminController — YouTube data deletion requests', () => {
  const setup = () => {
    const deletion = {
      processDeletionRequest: jest.fn(async () => ({ confirmed: false, targets: [] })),
    };
    const controller = new AdminController({} as any, {} as any, deletion as any, {} as any);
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

describe('AdminController — influencers', () => {
  const setup = () => {
    const influencers = {
      list: jest.fn(async () => ({ influencers: [], lateChecks: 0, lateSince: null as string | null })),
      get: jest.fn(async (id: string) => (id === 'inf_1' ? { id } : null)),
      create: jest.fn(async () => ({ saved: true, id: 'inf_1' })),
      update: jest.fn(async () => ({ saved: true, id: 'inf_1' })),
    };
    const controller = new AdminController({} as any, {} as any, {} as any, influencers as any);
    return { controller, influencers };
  };
  const admin = { id: 'u1', isSuperAdmin: true } as any;
  const settings = { name: 'Lena Park', percent: 10, firstRewardAt: 5, rewardEvery: 10 };
  const newInfluencer = { ...settings, email: 'lena@example.com', code: 'lena' };

  it('refuses anyone but a super admin on every route', async () => {
    const { controller, influencers } = setup();
    const user = { id: 'u2', isSuperAdmin: false } as any;

    await expect(controller.listInfluencers(user)).rejects.toBeInstanceOf(HttpException);
    await expect(controller.getInfluencer(user, 'inf_1')).rejects.toBeInstanceOf(HttpException);
    await expect(controller.createInfluencer(user, newInfluencer)).rejects.toBeInstanceOf(HttpException);
    await expect(
      controller.updateInfluencer(user, 'inf_1', { ...settings, active: true })
    ).rejects.toBeInstanceOf(HttpException);
    Object.values(influencers).forEach((method) => expect(method).not.toHaveBeenCalled());
  });

  it('passes a super admin through to the service', async () => {
    const { controller, influencers } = setup();

    await expect(controller.listInfluencers(admin)).resolves.toMatchObject({ lateChecks: 0 });
    await expect(controller.getInfluencer(admin, 'inf_1')).resolves.toEqual({ id: 'inf_1' });
    await controller.createInfluencer(admin, newInfluencer);
    expect(influencers.create).toHaveBeenCalledWith(newInfluencer);
    await controller.updateInfluencer(admin, 'inf_1', { ...settings, active: false });
    expect(influencers.update).toHaveBeenCalledWith('inf_1', { ...settings, active: false });
  });

  it('answers 404 for an influencer that does not exist', async () => {
    const { controller } = setup();
    await expect(controller.getInfluencer(admin, 'nope')).rejects.toMatchObject({ status: 404 });
  });

  const errorsOf = async (dto: any, body: object) =>
    (await validate(plainToInstance(dto, body) as object)).map((error) => error.property);

  it('accepts a full form and trims it', async () => {
    const body = { ...newInfluencer, name: ' Lena Park ', email: ' lena@example.com ', code: ' LENA ' };
    expect(await errorsOf(CreateInfluencerDto, body)).toEqual([]);
    expect(plainToInstance(CreateInfluencerDto, body)).toMatchObject({
      name: 'Lena Park',
      email: 'lena@example.com',
      code: 'LENA',
    });
    expect(await errorsOf(UpdateInfluencerDto, { ...settings, active: true, confirmed: true })).toEqual([]);
  });

  it.each([
    ['name', '  '],
    ['email', 'lena'],
    ['code', 'LE'],
    ['code', 'LENA-10'],
    ['percent', 0],
    ['percent', 91],
    ['percent', 12.5],
    ['firstRewardAt', 0],
    ['rewardEvery', 0],
  ])('refuses %s = %j', async (field, value) => {
    expect(await errorsOf(CreateInfluencerDto, { ...newInfluencer, [field]: value })).toEqual([field]);
  });
});
