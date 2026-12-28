import { createHash, timingSafeEqual } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { Post, PostApprovalStatus, Prisma } from '@prisma/client';
import { isBillingEnabled } from '@gitroom/helpers/utils/is.billing.enabled';
import {
  ApprovalDecision,
  DecidedBy,
  PostApprovalRepository,
} from '@gitroom/nestjs-libraries/database/prisma/posts/post.approval.repository';
import {
  contentFingerprint,
  PICK_A_NEW_TIME,
  planSave,
  PostPart,
  SavePlan,
  SaveType,
} from '@gitroom/nestjs-libraries/database/prisma/posts/post.approval.rules';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';

const sameSecret = (a: string, b: string) => {
  const [x, y] = [a, b].map((s) => createHash('sha256').update(s).digest());
  return timingSafeEqual(x, y);
};

const HELD: PostApprovalStatus[] = ['NOT_ASKED', 'SAVING', 'WAITING', 'CHANGES'];

// A client may still say no to a post they approved, until it goes out.
const DECIDABLE: Record<ApprovalDecision, PostApprovalStatus[]> = {
  approve: ['WAITING', 'CHANGES'],
  changes: ['WAITING', 'CHANGES', 'APPROVED', 'MISSED'],
};

interface PostToSave {
  integration?: { id: string };
  group?: string;
  value: (PostPart & { id?: string })[];
  settings?: Record<string, any>;
}

export interface PreparedSave extends SavePlan {
  approval?: {
    id: string;
    postId: string;
    version: number;
    status: PostApprovalStatus;
  } | null;
  fingerprint: string;
  content: string;
  moved: boolean;
}

// Thrown inside the transaction so that nothing of the save is kept.
class NothingSaved extends Error {}

@Injectable()
export class PostApprovalService {
  constructor(
    private _repository: PostApprovalRepository,
    private _subscriptionService: SubscriptionService
  ) {}

  // Runs before the content is written: works out how to save the post. Writes
  // nothing yet, that is up to `save`.
  async prepareSave(
    orgId: string,
    post: PostToSave,
    save: {
      type: SaveType;
      needsApproval?: boolean;
      repeats?: boolean;
      date: Date;
    },
    current: Pick<Post, 'id' | 'state' | 'publishDate'> | null,
    isPublishable: () => Promise<boolean>
  ): Promise<PreparedSave> {
    const approval =
      (current && (await this._repository.getByPost(current.id))) ||
      (post.group
        ? await this._repository.getByGroup(orgId, post.group)
        : null);
    const fingerprint = contentFingerprint(post.value, post.settings);
    // A yes for one channel is not a yes for another
    const sameChannel =
      approval?.post.integrationId === post.integration?.id;

    const plan = planSave({
      ...save,
      approval: approval && {
        status: approval.status,
        fingerprint: sameChannel ? approval.fingerprint : '',
      },
      current,
      fingerprint,
      now: new Date(),
    });
    const prepared = {
      ...plan,
      fingerprint,
      content: JSON.stringify(
        post.value.map(({ content, image }) => ({ content, image }))
      ),
      moved:
        plan.status === 'APPROVED' &&
        !!current &&
        current.publishDate.getTime() !== save.date.getTime(),
    };

    if (plan.ask && (!approval || approval.status === 'OFF')) {
      await this.assertPlanAllows(orgId);
    }
    if (plan.ask === 'WAITING' && !(await isPublishable())) {
      prepared.ask = 'NOT_ASKED';
    }

    return { ...prepared, approval };
  }

  // Writes the post and its approval. When the client has to look again, or
  // approval is switched off, that is all or nothing: a save that fails halfway
  // must not leave an approval that no longer belongs to the text.
  // `takenBack`: the client took back their approval during the save, so the
  // post must not stay on the schedule. `approvedMeanwhile`: they approved
  // during the save, so its run was started for the old time.
  async save<T extends { id: string }>(
    orgId: string,
    save: PreparedSave,
    write: (tx?: Prisma.TransactionClient) => Promise<T[]>
  ): Promise<{ posts: T[]; takenBack?: boolean; approvedMeanwhile?: boolean }> {
    if (save.ask || save.turnOff) {
      return this.saveTogether(orgId, save, write);
    }

    const posts = await write();
    if (!posts.length) {
      return { posts };
    }
    const kept = await this.finishSave(
      orgId,
      posts[0].id,
      save,
      this._repository
    );
    const approvedMeanwhile =
      save.saveAs === 'update' &&
      !!save.approval &&
      HELD.includes(save.approval.status) &&
      (await this._repository.getByPost(posts[0].id))?.status === 'APPROVED';
    return { posts, takenBack: !kept, approvedMeanwhile };
  }

  private async saveTogether<T extends { id: string }>(
    orgId: string,
    save: PreparedSave,
    write: (tx: Prisma.TransactionClient) => Promise<T[]>
  ) {
    try {
      return await this._repository.transaction(async (repository, tx) => {
        // The approval before the post, in the order a decision locks them
        let approval = save.approval;
        if (approval && save.ask) {
          approval = await repository.startSaving(approval.id);
        } else if (approval) {
          await repository.setStatus(approval.id, 'OFF');
          await repository.addEvent(approval.id, 'OFF', approval.version);
        }

        const posts = await write(tx);
        if (!posts.length) {
          throw new NothingSaved();
        }
        await this.finishSave(
          orgId,
          posts[0].id,
          { ...save, approval },
          repository
        );
        return { posts };
      });
    } catch (err) {
      if (err instanceof NothingSaved) {
        return { posts: [] as T[] };
      }
      throw err;
    }
  }

  // Returns false when the client took back their approval during the save.
  private async finishSave(
    orgId: string,
    postId: string,
    save: PreparedSave,
    repository: PostApprovalRepository
  ) {
    const { approval, ask, status, fingerprint, content } = save;
    if (ask) {
      await (approval
        ? repository.askAgain(
            approval.id,
            approval.version,
            postId,
            ask,
            fingerprint,
            content
          )
        : repository.ask(orgId, postId, ask, fingerprint, content));
      return true;
    }
    if (!approval) {
      return true;
    }

    if (approval.postId !== postId) {
      await repository.moveToPost(approval.id, postId);
    }
    const written =
      !status ||
      (await repository.setStatus(approval.id, status, approval.status));
    if (save.moved) {
      await repository.addEvent(approval.id, 'MOVED', approval.version);
    }
    return written || status !== 'APPROVED';
  }

  // For the ways to schedule a post that don't go through a save. Returns true
  // when a draft goes back on the schedule because it was approved too late.
  async beforeSchedule(postId: string, date: Date) {
    const approval = await this._repository.getByPost(postId);
    if (!approval || approval.status === 'OFF') {
      return false;
    }
    if (HELD.includes(approval.status)) {
      throw new BadRequestException(
        'This post is waiting for client approval, so it cannot be scheduled yet.'
      );
    }
    if (date <= new Date()) {
      throw new BadRequestException(PICK_A_NEW_TIME);
    }
    if (approval.status === 'MISSED') {
      const written = await this._repository.setStatus(
        approval.id,
        'APPROVED',
        'MISSED'
      );
      if (!written) {
        throw new ConflictException(
          'Your client just answered again. Reload the page to see where it stands.'
        );
      }
      return true;
    }
    return false;
  }

  async isHeld(postId: string) {
    const approval = await this._repository.getByPost(postId);
    return !!approval && HELD.includes(approval.status);
  }

  // Returns the state the move has to leave the post in, or null to keep the
  // usual one. A held post always moves as a draft, also after a failed publish.
  async beforeMove(
    postId: string,
    date: Date
  ): Promise<'DRAFT' | 'QUEUE' | null> {
    const approval = await this._repository.getByPost(postId);
    if (!approval || approval.status === 'OFF') {
      return null;
    }
    if (HELD.includes(approval.status)) {
      return 'DRAFT';
    }
    const backOnSchedule = await this.beforeSchedule(postId, date);
    await this._repository.addEvent(approval.id, 'MOVED', approval.version);
    return backOnSchedule ? 'QUEUE' : null;
  }

  async decide(
    postId: string,
    version: number,
    decision: ApprovalDecision,
    by: DecidedBy
  ) {
    const approval = await this._repository.getByPost(postId);
    const decided =
      approval &&
      (await this._repository.decide(
        approval.id,
        version,
        decision,
        DECIDABLE[decision],
        new Date(),
        by
      ));
    if (!decided) {
      throw new ConflictException(
        'This post changed since you opened it. Reload the page to see where it stands.'
      );
    }
    return decided;
  }

  // Only the link the team sent to the client may show the approval or answer.
  async isClientLink(postId: string, token?: string) {
    const approval = await this._repository.getByPost(postId);
    return !!approval?.token && !!token && sameSecret(approval.token, token);
  }

  async waitsForAnswer(postId: string) {
    const approval = await this._repository.getByPost(postId);
    return !!approval && ['WAITING', 'CHANGES'].includes(approval.status);
  }

  // For the team. `getClientStatus` is what may leave the organization.
  async getStatus(postId: string) {
    const approval = await this._repository.getByPost(postId);
    if (!approval) {
      return null;
    }
    const history = await this._repository.getHistory(approval.id);
    return {
      status: approval.status,
      version: approval.version,
      token: approval.token,
      history: history.map(({ userId, ...event }) => ({
        ...event,
        byTeam: !!userId,
      })),
    };
  }

  async getClientStatus(postId: string) {
    const approval = await this.getStatus(postId);
    return (
      approval && {
        status: approval.status,
        version: approval.version,
        history: approval.history.map((event) => ({
          ...event,
          name: event.byTeam ? null : event.name,
        })),
      }
    );
  }

  private async assertPlanAllows(orgId: string) {
    const subscription = await this._subscriptionService.getSubscription(orgId);
    const tier =
      subscription?.subscriptionTier ||
      (!isBillingEnabled() ? 'ULTIMATE' : 'FREE');
    if (!pricing[tier].client_approvals) {
      throw new HttpException(
        'Client approvals are part of the Team plan and up. Upgrade to use them.',
        400
      );
    }
  }
}
