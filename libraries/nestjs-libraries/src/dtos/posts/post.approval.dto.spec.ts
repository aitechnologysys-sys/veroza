import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ClientDecisionDto } from '@gitroom/nestjs-libraries/dtos/posts/post.approval.dto';

const errorsFor = async (body: Record<string, any>) =>
  (await validate(plainToInstance(ClientDecisionDto, body))).map((e) => e.property);

describe('ClientDecisionDto', () => {
  const valid = { decision: 'approve', version: 1, name: 'Maria' };

  it.each([
    {},
    { name: '李' },
    { name: '🙂' },
    { version: 2 ** 31 - 1 },
    { decision: 'changes', note: 'We open at 8' },
    { token: 'secret' },
    { note: '' },
  ])('accepts a decision with a name (%j)', async (change) => {
    await expect(errorsFor({ ...valid, ...change })).resolves.toEqual([]);
  });

  it.each([
    ['a blank name', { name: '   ' }, 'name'],
    ['a name nobody can see', { name: '\u200b\u2060' }, 'name'],
    ['a version below one', { version: 0 }, 'version'],
    ['a version the database cannot hold', { version: 2 ** 31 }, 'version'],
    ['changes without a note', { decision: 'changes' }, 'note'],
    ['changes with a blank note', { decision: 'changes', note: ' ' }, 'note'],
    ['a note that is no text', { note: 5 }, 'note'],
    ['a very long token', { token: 'x'.repeat(101) }, 'token'],
    ['a missing version', { version: undefined }, 'version'],
    ['another decision', { decision: 'publish' }, 'decision'],
    ['a very long note', { note: 'x'.repeat(2001) }, 'note'],
  ])('refuses %s', async (_name, change, field) => {
    await expect(errorsFor({ ...valid, ...change })).resolves.toEqual([field]);
  });
});
