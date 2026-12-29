import { PrismaClient } from '@prisma/client';
import {
  ENCRYPTED_PREFIX,
  EncryptionService,
  integrationEncryptedFields,
} from '@gitroom/nestjs-libraries/services/encryption.service';

// Postaryx only, see docs/token-encryption.md: a check before the app starts,
// and the way back from the encryptTokensWorkflow.
const BATCH = 200;

const withClient = async <T>(run: (prisma: PrismaClient) => Promise<T>) => {
  const prisma = new PrismaClient();
  try {
    return await run(prisma);
  } finally {
    await prisma.$disconnect();
  }
};

const columns = {
  id: true,
  token: true,
  refreshToken: true,
  updatedAt: true,
} as const;

const encrypted = {
  OR: [
    { token: { startsWith: ENCRYPTED_PREFIX } },
    { refreshToken: { startsWith: ENCRYPTED_PREFIX } },
  ],
};

// With a missing or different key nothing can be published, YouTube channels
// would be flagged as broken, and new channels would be stored under a second
// key. Better not to start. One damaged channel must not have that effect, so
// one readable channel is enough.
export const checkStoredTokens = () =>
  withClient(async (prisma) => {
    const encryption = new EncryptionService();
    const rows = await prisma.integration.findMany({
      where: { deletedAt: null, ...encrypted },
      orderBy: { updatedAt: 'desc' },
      take: 5,
      select: columns,
    });
    const errors: Error[] = [];
    for (const row of rows) {
      try {
        await encryption.decryptFields(row, integrationEncryptedFields);
        return;
      } catch (err) {
        errors.push(err as Error);
      }
    }
    if (errors.length) {
      throw new Error(
        `The stored channel tokens cannot be read, check ENCRYPTION_PROVIDER and ENCRYPTION_KEY: ${errors[0].message}`
      );
    }
  });

export const decryptStoredTokens = async (
  prisma: PrismaClient,
  apply: boolean
) => {
  const encryption = new EncryptionService();
  if (apply && encryption.canEncrypt()) {
    throw new Error(
      'Set ENCRYPTION_READ_ONLY to "true" and restart first, or the app keeps encrypting'
    );
  }

  const result = {
    encrypted: 0,
    decrypted: 0,
    unreadable: [] as string[],
    changedMeanwhile: [] as string[],
  };
  let after = '';
  for (;;) {
    const rows = await prisma.integration.findMany({
      where: { id: { gt: after }, ...encrypted },
      orderBy: { id: 'asc' },
      take: BATCH,
      select: columns,
    });
    if (!rows.length) {
      return result;
    }
    after = rows[rows.length - 1].id;
    result.encrypted += rows.length;

    for (const row of rows) {
      const plain = await encryption
        .decryptFields(row, integrationEncryptedFields)
        .catch(() => undefined);
      if (!plain) {
        result.unreadable.push(row.id);
        continue;
      }
      if (!apply) {
        continue;
      }
      const { count } = await prisma.integration.updateMany({
        // Not if the app refreshed the token since it was read.
        where: { id: row.id, token: row.token, refreshToken: row.refreshToken },
        // The YouTube cleanup reads updatedAt as the last real change.
        data: {
          token: plain.token,
          refreshToken: plain.refreshToken,
          updatedAt: row.updatedAt,
        },
      });
      if (count) {
        result.decrypted++;
      } else {
        result.changedMeanwhile.push(row.id);
      }
    }
  }
};

// Prints channel ids and counts only, never a token.
export const runStoredTokens = (args: string[]) =>
  withClient(async (prisma) => {
    const [command, flag, ...rest] = args;
    if (
      !['status', 'decrypt'].includes(command) ||
      rest.length ||
      (flag && (command !== 'decrypt' || flag !== '--apply'))
    ) {
      throw new Error('Usage: stored.tokens.js status | decrypt [--apply]');
    }

    if (command === 'status') {
      const plain = await prisma.integration.count({
        where: {
          OR: [
            {
              AND: [
                { token: { not: '' } },
                { token: { not: { startsWith: ENCRYPTED_PREFIX } } },
              ],
            },
            {
              AND: [
                { refreshToken: { not: '' } },
                { refreshToken: { not: { startsWith: ENCRYPTED_PREFIX } } },
              ],
            },
          ],
        },
      });
      const { encrypted, unreadable } = await decryptStoredTokens(prisma, false);
      console.log({ plain, encrypted, unreadable });
      return !unreadable.length;
    }

    const result = await decryptStoredTokens(prisma, flag === '--apply');
    console.log(flag ? 'done' : 'dry run, nothing changed', result);
    return !result.unreadable.length && !result.changedMeanwhile.length;
  });
