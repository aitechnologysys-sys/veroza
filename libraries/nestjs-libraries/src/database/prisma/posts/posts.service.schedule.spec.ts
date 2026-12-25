import 'reflect-metadata';
// Pulled in through the service's imports; its jsdom ships ESM Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { State } from '@prisma/client';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';

const setup = (state: State) => {
  const repository = {
    getPostById: jest.fn(async () => ({
      id: 'post1',
      state,
      integration: { providerIdentifier: 'bluesky' },
    })),
    changeDate: jest.fn(async (..._args: any[]) => ({ id: 'post1' })),
    changeState: jest.fn(async (..._args: any[]) => ({ id: 'post1' })),
  };
  const start = jest.fn(async (..._args: any[]) => undefined);
  const temporal = {
    client: { getRawClient: () => ({ workflow: { list: () => [], start } }) },
  };
  const service = new PostsService(
    repository as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    temporal as any,
    {} as any,
    { beforeSchedule: async () => false, beforeMove: async () => false, isHeld: async () => false } as any,
    {} as any
  );
  return { service, repository, start };
};

describe('PostsService scheduling', () => {
  it('moving a draft keeps it a draft and starts no publish run', async () => {
    const { service, repository, start } = setup('DRAFT');

    await service.changeDate('org1', 'post1', '2027-01-08T17:00:00');

    expect(repository.changeDate).toHaveBeenCalledWith(
      'org1',
      'post1',
      '2027-01-08T17:00:00',
      true,
      'schedule'
    );
    expect(start).not.toHaveBeenCalled();
  });

  it('moving a scheduled post starts its publish run again', async () => {
    const { service, start } = setup('QUEUE');

    await service.changeDate('org1', 'post1', '2027-01-08T17:00:00');

    expect(start).toHaveBeenCalledTimes(1);
  });

  it('scheduling a draft queues it and starts its publish run', async () => {
    const { service, repository, start } = setup('DRAFT');

    await service.changePostStatus('org1', 'post1', 'schedule');

    expect(repository.changeState).toHaveBeenCalledWith('post1', 'QUEUE');
    expect(start).toHaveBeenCalledTimes(1);
  });
});
