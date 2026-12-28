import { continueAsNew, proxyActivities, sleep } from '@temporalio/workflow';
import { InfluencerActivity } from '@gitroom/orchestrator/activities/influencer.activity';

const { runInfluencerDailyCheck } = proxyActivities<InfluencerActivity>({
  // One pass asks Stripe about every open referral, one at a time.
  startToCloseTimeout: '1 hour',
  taskQueue: 'main',
  retry: {
    maximumAttempts: 3,
    backoffCoefficient: 1,
    initialInterval: '10 minutes',
  },
});

/**
 * Counts referrals and gives influencers their free months, once a day.
 * Started and kept to one run the same way as youtubeDataPurgeWorkflow.
 */
export async function influencerRewardWorkflow() {
  try {
    await runInfluencerDailyCheck();
  } catch {
    // Retries exhausted; tomorrow's pass covers the same ground.
  }

  await sleep('24 hours');
  await continueAsNew<typeof influencerRewardWorkflow>();
}
