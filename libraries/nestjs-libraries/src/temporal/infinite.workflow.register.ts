import { Global, Injectable, Module, OnModuleInit } from '@nestjs/common';
import { TemporalService } from 'nestjs-temporal-core';

@Injectable()
export class InfiniteWorkflowRegister implements OnModuleInit {
  constructor(private _temporalService: TemporalService) {}

  async onModuleInit(): Promise<void> {
    // Not gated on RUN_CRON: the privacy policy promises YouTube deletion
    // within 7 days, so this must run on every deployment. The fixed workflow
    // id means only one execution exists; a start while it is running throws
    // "already started", which is the normal case and is ignored.
    try {
      await this._temporalService.client
        ?.getRawClient()
        ?.workflow?.start('youtubeDataPurgeWorkflow', {
          workflowId: 'youtube-data-purge-workflow',
          taskQueue: 'main',
        });
    } catch (err) {}

    try {
      // Not gated either: influencers are promised their free months.
      await this._temporalService.client
        ?.getRawClient()
        ?.workflow?.start('influencerRewardWorkflow', {
          workflowId: 'influencer-reward-workflow',
          taskQueue: 'main',
        });
    } catch (err) {}

    if (!!process.env.RUN_CRON) {
      try {
        await this._temporalService.client
          ?.getRawClient()
          ?.workflow?.start('missingPostWorkflow', {
            workflowId: 'missing-post-workflow',
            taskQueue: 'main',
          });
      } catch (err) {}

      try {
        // Safety net for Meta deletion requests whose workflow never started.
        await this._temporalService.client
          ?.getRawClient()
          ?.workflow?.start('metaDeletionReconcileWorkflow', {
            workflowId: 'meta-deletion-reconcile-workflow',
            taskQueue: 'main',
          });
      } catch (err) {}
    }
  }
}

@Global()
@Module({
  imports: [],
  controllers: [],
  providers: [InfiniteWorkflowRegister],
  get exports() {
    return this.providers;
  },
})
export class InfiniteWorkflowRegisterModule {}
