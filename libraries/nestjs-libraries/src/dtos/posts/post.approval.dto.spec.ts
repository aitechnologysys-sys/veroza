import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ClientDecisionDto } from '@gitroom/nestjs-libraries/dtos/posts/post.approval.dto';

const errorsFor = async (body: Record<string, any>) =>
  (await validate(plainToInstance(ClientDecisionDto, body))).map((e) => e.property);

describe('ClientDecisionDto', () => {
  const valid = { decision: 'approve', version: 1, name: 'Maria' };

  it('accepts a decision with a name', async () => {
    await expect(errorsFor(valid)).resolves.toEqual([]);
  });

  it.each([
    ['a blank name', { name: '   ' }, 'name'],
    ['a missing version', { version: undefined }, 'version'],
    ['another decision', { decision: 'publish' }, 'decision'],
    ['a very long note', { note: 'x'.repeat(2001) }, 'note'],
  ])('refuses %s', async (_name, change, field) => {
    await expect(errorsFor({ ...valid, ...change })).resolves.toEqual([field]);
  });
});
