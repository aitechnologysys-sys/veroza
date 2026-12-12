import { Injectable, Logger } from '@nestjs/common';
import { TemporalService } from 'nestjs-temporal-core';
import { postId as postIdKey } from '@gitroom/nestjs-libraries/temporal/temporal.search.attribute';

/**
 * Stops the open post workflows of a deleted YouTube channel's posts.
 *
 * A scheduled post's workflow sleeps until the publish date, and Temporal
 * keeps its history (activity results included) while it is open. Stopping
 * it closes the history, which the namespace retention (72 hours) then
 * deletes. The in-app Delete already does this through
 * PostsService.deletePost; the purge's own deletions use this.
 */
@Injectable()
export class YouTubePostWorkflows {
  private readonly _logger = new Logger(YouTubePostWorkflows.name);

  constructor(private _temporalService: TemporalService) {}

  /**
   * One visibility query per Workspace (running workflows only), then a
   * terminate for each whose postId is one of `postIds`. Best effort: a
   * failure is logged and counted, never thrown, since the database side of
   * the deletion is already done and a woken workflow finds its post gone.
   */
  async stop(
    organizationId: string,
    postIds: string[]
  ): Promise<{ stopped: number; failed: number }> {
    const wanted = new Set(postIds);
    const result = { stopped: 0, failed: 0 };
    if (!wanted.size) {
      return result;
    }

    const client = this._temporalService.client?.getRawClient();
    if (!client) {
      result.failed += 1;
      this.logFailure(organizationId, 'no Temporal client');
      return result;
    }

    try {
      const running = client.workflow.list({
        query: `organizationId="${organizationId}" AND ExecutionStatus="Running"`,
      });
      for await (const info of running) {
        const post =
          (info as any).typedSearchAttributes?.get?.(postIdKey) ??
          (info as any).searchAttributes?.[postIdKey.name]?.[0];
        if (!post || !wanted.has(String(post))) {
          continue;
        }
        try {
          await client.workflow
            .getHandle(info.workflowId, info.runId)
            .terminate('YouTube data deleted');
          result.stopped += 1;
        } catch (err) {
          result.failed += 1;
          this.logFailure(organizationId, (err as Error)?.message);
        }
      }
    } catch (err) {
      result.failed += 1;
      this.logFailure(organizationId, (err as Error)?.message);
    }

    return result;
  }

  private logFailure(organizationId: string, message?: string) {
    this._logger.warn(
      JSON.stringify({
        event: 'youtube_post_workflows_not_stopped',
        organizationId,
        error: message,
      })
    );
  }
}
