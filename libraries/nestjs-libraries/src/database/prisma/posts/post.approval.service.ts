import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { Post, PostApprovalStatus } from '@prisma/client';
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

const HELD: PostApprovalStatus[] = ['NOT_ASKED', 'SAVING', 'WAITING', 'CHANGES'];

// A client may still say no to a post they approved, until it goes out.
const DECIDABLE: Record<ApprovalDecision, PostApprovalStatus[]> = {
  approve: ['WAITING', 'CHANGES'],
  changes: ['WAITING', 'CHANGES', 'APPROVED', 'MISSED'],
};

interface PostToSave {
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

@Injectable()
export class PostApprovalService {
  constructor(
    private _repository: PostApprovalRepository,
    private _subscriptionService: SubscriptionService
  ) {}

  // Runs before the content is written: works out how to save the post and, if
  // the client has to look again, closes the old version to approvals.
  async prepareSave(
    orgId: string,
    post: PostToSave,
    save: { type: SaveType; needsApproval?: boolean; date: Date },
    current: Pick<Post, 'id' | 'state' | 'publishDate'> | null,
    isPublishable: () => Promise<boolean>
  ): Promise<PreparedSave> {
    const approval =
      (current && (await this._repository.getByPost(current.id))) ||
      (post.group
        ? await this._repository.getByGroup(orgId, post.group)
        : null);
    const fingerprint = contentFingerprint(post.value, post.settings);

    const plan = planSave({
      ...save,
      approval,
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

    return {
      ...prepared,
      approval:
        approval && plan.ask
          ? await this._repository.startSaving(approval.id)
          : approval,
    };
  }

  // Returns false when the client took back their approval during the save, so
  // the post must not stay on the schedule.
  async finishSave(orgId: string, postId: string, save: PreparedSave) {
    const { approval, ask, status, fingerprint, content } = save;
    if (ask) {
      await (approval
        ? this._repository.askAgain(
            approval.id,
            approval.version,
            postId,
            ask,
            fingerprint,
            content
          )
        : this._repository.ask(orgId, postId, ask, fingerprint, content));
      return true;
    }
    if (!approval) {
      return true;
    }

    if (approval.postId !== postId) {
      await this._repository.moveToPost(approval.id, postId);
    }
    const written =
      !status ||
      (await this._repository.setStatus(approval.id, status, approval.status));
    if (save.turnOff) {
      await this._repository.setStatus(approval.id, 'OFF');
      await this._repository.addEvent(approval.id, 'OFF', approval.version);
    }
    if (save.moved) {
      await this._repository.addEvent(approval.id, 'MOVED', approval.version);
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

  async getStatus(postId: string) {
    const approval = await this._repository.getByPost(postId);
    if (!approval) {
      return null;
    }
    const history = await this._repository.getHistory(approval.id);
    return {
      status: approval.status,
      version: approval.version,
      history: history.map(({ userId, ...event }) => ({
        ...event,
        byTeam: !!userId,
      })),
    };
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
