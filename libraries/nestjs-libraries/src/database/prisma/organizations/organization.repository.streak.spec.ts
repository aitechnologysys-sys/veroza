import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';

const DAY = 24 * 60 * 60 * 1000;

describe('OrganizationRepository.getLastPublishDate repeats', () => {
  const saved = process.env.REPEAT_POSTS_ENABLED;
  afterEach(() => {
    if (saved === undefined) delete process.env.REPEAT_POSTS_ENABLED;
    else process.env.REPEAT_POSTS_ENABLED = saved;
  });

  // No one-off posts; one daily repeat first published 10 days ago.
  const firstPublish = new Date(Date.now() - 10 * DAY);
  const lastPublish = () => {
    const findUnique = jest
      .fn()
      .mockResolvedValueOnce({ post: [] })
      .mockResolvedValueOnce({ post: [{ publishDate: firstPublish, intervalInDays: 1 }] });
    const repository = new OrganizationRepository(
      { model: { organization: { findUnique } } } as any,
      {} as any,
      {} as any
    );
    return repository.getLastPublishDate('org1');
  };

  it('streak ignores repeats while repeats are off', async () => {
    delete process.env.REPEAT_POSTS_ENABLED;
    expect(await lastPublish()).toBe(firstPublish.getTime());
  });

  it('streak counts the latest repeat while repeats are on', async () => {
    process.env.REPEAT_POSTS_ENABLED = 'true';
    expect(await lastPublish()).toBeGreaterThan(Date.now() - DAY);
  });
});
