import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { InfluencerRewardService } from '@gitroom/nestjs-libraries/services/influencer.reward.service';

@Injectable()
@Activity()
export class InfluencerActivity {
  constructor(private _influencerRewardService: InfluencerRewardService) {}

  @ActivityMethod()
  async runInfluencerDailyCheck() {
    return this._influencerRewardService.runDailyCheck();
  }
}
