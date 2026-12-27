import { Injectable } from '@nestjs/common';
import {
  PostApprovalEventType,
  PostApprovalStatus,
  Prisma,
} from '@prisma/client';
import {
  PrismaRepository,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

export type ApprovalDecision = 'approve' | 'changes';

export interface DecidedBy {
  userId?: string;
  name?: string;
  note?: string;
}

// Thrown inside the transaction so that nothing of the decision is kept.
class PostMovedOn extends Error {}

// A thread with tags is a few dozen queries, more than Prisma's 5 seconds allow
// for on a slow day.
const SAVE_TIMEOUT = 30_000;

@Injectable()
export class PostApprovalRepository {
  constructor(
    private _approval: PrismaRepository<'postApproval'>,
    private _event: PrismaRepository<'postApprovalEvent'>,
    private _transaction: PrismaTransaction
  ) {}

  // Everything `run` writes through the given repository and client is kept
  // together, or not at all.
  transaction<T>(
    run: (
      repository: PostApprovalRepository,
      tx: Prisma.TransactionClient
    ) => Promise<T>
  ) {
    return this._transaction.model.$transaction(
      (tx) => {
        const client = { model: tx } as any;
        return run(
          new PostApprovalRepository(client, client, this._transaction),
          tx
        );
      },
      { timeout: SAVE_TIMEOUT }
    );
  }

  getByPost(postId: string) {
    return this._approval.model.postApproval.findUnique({
      where: { postId },
      include: { post: { select: { integrationId: true } } },
    });
  }

  // The editor can give a post new ids; the group still leads to the old row.
  getByGroup(organizationId: string, group: string) {
    return this._approval.model.postApproval.findFirst({
      where: {
        organizationId,
        post: { group, organizationId, parentPostId: null, deletedAt: null },
      },
      include: { post: { select: { integrationId: true } } },
    });
  }

  getHistory(approvalId: string) {
    return this._event.model.postApprovalEvent.findMany({
      where: { approvalId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        type: true,
        version: true,
        userId: true,
        name: true,
        note: true,
        createdAt: true,
      },
    });
  }

  ask(
    organizationId: string,
    postId: string,
    status: PostApprovalStatus,
    fingerprint: string,
    content: string,
    by: DecidedBy = {}
  ) {
    return this._approval.model.postApproval.create({
      data: {
        organizationId,
        postId,
        status,
        fingerprint,
        events: { create: { type: 'ASKED', version: 1, content, ...by } },
      },
    });
  }

  // Raises the version before the new content is written. Inside a transaction
  // an approval that arrives in between waits for the save, and is then for an
  // old version and gets refused.
  startSaving(id: string) {
    return this._approval.model.postApproval.update({
      where: { id },
      data: { status: 'SAVING', version: { increment: 1 } },
    });
  }

  askAgain(
    id: string,
    version: number,
    postId: string,
    status: PostApprovalStatus,
    fingerprint: string,
    content: string
  ) {
    return this._approval.model.postApproval.update({
      where: { id },
      data: {
        postId,
        status,
        fingerprint,
        events: { create: { type: 'ASKED', version, content } },
      },
    });
  }

  moveToPost(id: string, postId: string) {
    return this._approval.model.postApproval.update({
      where: { id },
      data: { postId },
    });
  }

  // With `from`, only when nobody decided in the meantime. Returns whether the
  // status was written.
  async setStatus(
    id: string,
    status: PostApprovalStatus,
    from?: PostApprovalStatus
  ) {
    const { count } = await this._approval.model.postApproval.updateMany({
      where: { id, ...(from ? { status: from } : {}) },
      data: { status },
    });
    return !!count;
  }

  addEvent(
    approvalId: string,
    type: PostApprovalEventType,
    version: number,
    by: DecidedBy = {}
  ) {
    return this._event.model.postApprovalEvent.create({
      data: { approvalId, type, version, ...by },
    });
  }

  // Only the first of several decisions on the same version counts: the update
  // names the statuses it may start from, and Postgres lets one of them win.
  // Returns null when there was nothing left to decide.
  async decide(
    id: string,
    version: number,
    decision: ApprovalDecision,
    from: PostApprovalStatus[],
    now: Date,
    by: DecidedBy
  ) {
    try {
      return await this._transaction.model.$transaction(async (tx) => {
        const { count } = await tx.postApproval.updateMany({
          where: { id, version, status: { in: from } },
          data: { status: decision === 'approve' ? 'APPROVED' : 'CHANGES' },
        });
        if (!count) {
          return null;
        }

        const { post } = await tx.postApproval.findUniqueOrThrow({
          where: { id },
          select: {
            post: { select: { id: true, organizationId: true, publishDate: true } },
          },
        });
        const late = post.publishDate <= now;

        if (decision === 'approve' && late) {
          await tx.postApproval.update({
            where: { id },
            data: { status: 'MISSED' },
          });
        }
        await this.changeHeldPost(tx, post.id, decision, late);

        await tx.postApprovalEvent.create({
          data: {
            approvalId: id,
            version,
            type: decision === 'approve' ? 'APPROVED' : 'CHANGES',
            ...by,
          },
        });

        return { ...post, late };
      });
    } catch (err) {
      if (err instanceof PostMovedOn) {
        return null;
      }
      throw err;
    }
  }

  // Approving queues a waiting draft. Asking for changes takes a scheduled post
  // back to draft, but only before its time: after that it may be on its way out.
  private async changeHeldPost(
    tx: Prisma.TransactionClient,
    postId: string,
    decision: ApprovalDecision,
    late: boolean
  ) {
    const approve = decision === 'approve';
    const { count } = await tx.post.updateMany({
      where: {
        id: postId,
        deletedAt: null,
        state: approve || late ? 'DRAFT' : { in: ['DRAFT', 'QUEUE'] },
      },
      data: { state: approve && !late ? 'QUEUE' : 'DRAFT' },
    });
    if (!count) {
      throw new PostMovedOn();
    }
  }
}
