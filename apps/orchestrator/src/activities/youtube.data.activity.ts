import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { YouTubeDataDeletionService } from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.data.deletion.service';

@Injectable()
@Activity()
export class YouTubeDataActivity {
  constructor(private _youtubeDataDeletionService: YouTubeDataDeletionService) {}

  /**
   * The daily YouTube safety net: finishes any deletion that did not complete,
   * flags channels whose grant Google refuses, deletes channels that have
   * waited more than 7 days for a reconnect, keeps channel metadata no older
   * than 30 days, and deletes stored API responses older than 30 days. See
   * YouTubeDataDeletionService.runDailyPurge.
   */
  @ActivityMethod()
  async runYouTubeDailyPurge() {
    return this._youtubeDataDeletionService.runDailyPurge();
  }
}
