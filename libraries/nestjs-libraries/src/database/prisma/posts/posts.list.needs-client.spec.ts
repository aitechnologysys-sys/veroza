import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { GetPostsListDto } from '@gitroom/nestjs-libraries/dtos/posts/get.posts.list.dto';
import {
  expandPostsList,
  minifyPostsList,
} from '@gitroom/helpers/utils/posts.list.minify';

const DAY = 24 * 60 * 60 * 1000;

const ask = async (query: any, approval: any = null) => {
  const findMany = jest.fn(async (_query: any) => [{ id: 'p1', approval }]);
  const repository = new PostsRepository(
    { model: { post: { findMany, count: async () => 1 } } } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  );
  const list = await repository.getPostsList('org1', query);
  return { list, where: findMany.mock.calls[0][0].where };
};

describe('posts that need the client', () => {
  it('are asked, refused or half saved, at most 60 days old, of this organization only', async () => {
    const { where } = await ask({ state: 'needs-client', customer: 'c1' });

    expect(where).toMatchObject({
      AND: [{ OR: [{ organizationId: 'org1' }] }],
      OR: [
        { state: 'DRAFT', approval: { status: { in: ['WAITING', 'CHANGES', 'MISSED'] } } },
        { state: 'ERROR', approval: { status: { in: ['WAITING', 'CHANGES'] } } },
        { state: { not: 'PUBLISHED' }, approval: { status: 'SAVING' } },
      ],
      deletedAt: null,
      integration: { organizationId: 'org1', customerId: 'c1' },
    });
    // no end date: every upcoming post is in the list
    expect(where.publishDate).toEqual({ gte: expect.any(Date) });
    expect((Date.now() - where.publishDate.gte) / DAY).toBeCloseTo(60, 3);
  });

  it('the other lists still start today, plus what needs the client', async () => {
    const { where } = await ask({ state: 'draft' });

    expect(where.state).toBe('DRAFT');
    expect(where).not.toHaveProperty('approval');
    expect(where.OR).toEqual([
      { publishDate: { gte: expect.any(Date) } },
      {
        state: 'DRAFT',
        publishDate: { gte: expect.any(Date) },
        approval: { status: { in: ['WAITING', 'CHANGES', 'MISSED'] } },
      },
    ]);
    expect((Date.now() - where.OR[1].publishDate.gte) / DAY).toBeCloseTo(30, 3);
  });

  it.each([
    ['CHANGES', [{ note: 'Saturday only?' }], 'Saturday only?'],
    ['CHANGES', [{ note: null }], null],
    ['CHANGES', [], null],
    // asked again after the change: the old wish is done
    ['WAITING', [{ note: 'Saturday only?' }], null],
  ])('%s with %j carries the note %p', async (status, events, note) => {
    const { list } = await ask({}, { status, version: 2, token: 'secret', events });
    const sent = expandPostsList(JSON.parse(JSON.stringify(minifyPostsList(list))));

    expect(sent.posts[0].approval).toEqual({ status, version: 2, token: 'secret', note });
  });

  it('a post nobody was asked about has no approval', async () => {
    expect((await ask({})).list.posts[0].approval).toBeNull();
  });

  it.each([
    ['needs-client', 0],
    ['everything', 1],
  ])('the filter %s gives %p errors', async (state, count) => {
    expect(await validate(plainToInstance(GetPostsListDto, { state }))).toHaveLength(count);
  });
});
