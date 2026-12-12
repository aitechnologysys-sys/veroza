import 'reflect-metadata';
import { YouTubeDataActivity } from '@gitroom/orchestrator/activities/youtube.data.activity';

describe('YouTubeDataActivity', () => {
  it('runs the daily purge and returns its result', async () => {
    const result = { purged: 2, circuitOpen: false };
    const service = { runDailyPurge: jest.fn(async () => result) };

    await expect(
      new YouTubeDataActivity(service as any).runYouTubeDailyPurge()
    ).resolves.toBe(result);
    expect(service.runDailyPurge).toHaveBeenCalledTimes(1);
  });

  it('lets a failure through, so Temporal retries the pass', async () => {
    const service = {
      runDailyPurge: jest.fn(async () => {
        throw new Error('database down');
      }),
    };

    await expect(
      new YouTubeDataActivity(service as any).runYouTubeDailyPurge()
    ).rejects.toThrow('database down');
  });
});
