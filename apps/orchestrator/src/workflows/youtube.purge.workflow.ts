import { continueAsNew, proxyActivities, sleep } from '@temporalio/workflow';
import { YouTubeDataActivity } from '@gitroom/orchestrator/activities/youtube.data.activity';

const { runYouTubeDailyPurge } = proxyActivities<YouTubeDataActivity>({
  // One pass checks every connected YouTube channel with Google, one at a time.
  startToCloseTimeout: '2 hours',
  taskQueue: 'main',
  retry: {
    maximumAttempts: 3,
    backoffCoefficient: 1,
    initialInterval: '10 minutes',
  },
});

/**
 * Runs the YouTube data purge once a day.
 *
 * Started on boot by InfiniteWorkflowRegister under a fixed workflow id, so
 * only one runs. Each run does one pass, waits a day and continues as new,
 * which keeps the history to a handful of events. A pass that fails all its
 * retries is not fatal: the next day's pass covers the same ground.
 */
export async function youtubeDataPurgeWorkflow() {
  try {
    await runYouTubeDailyPurge();
  } catch {
    // Retries exhausted; the activity logged the cause. Try again tomorrow.
  }

  await sleep('24 hours');
  await continueAsNew<typeof youtubeDataPurgeWorkflow>();
}
