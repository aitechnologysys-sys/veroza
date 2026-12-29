import {
  Body,
  Controller,
  Get,
  HttpException,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { User } from '@prisma/client';
import { Request } from 'express';
import { ThrottlerRealIpGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import {
  TwoStepError,
  TwoStepService,
} from '@gitroom/nestjs-libraries/database/prisma/two-step/two.step.service';
import {
  TwoStepCodeDto,
  TwoStepPasswordDto,
  TwoStepProofDto,
} from '@gitroom/nestjs-libraries/dtos/auth/two.step.dto';

const TRIES = { default: { limit: 30, ttl: 900000 } };

@ApiTags('User')
@Controller('/user/two-step')
export class TwoStepController {
  constructor(private _twoStepService: TwoStepService) {}

  @Get('/')
  status(@GetUserFromRequest() user: User) {
    return this._twoStepService.status(user.id);
  }

  @UseGuards(ThrottlerRealIpGuard)
  @Throttle(TRIES)
  @Post('/start')
  start(
    @GetUserFromRequest() user: User,
    @Req() req: Request,
    @Body() body: TwoStepPasswordDto
  ) {
    return this.change(req, () =>
      this._twoStepService.start(user.id, body.password)
    );
  }

  @UseGuards(ThrottlerRealIpGuard)
  @Throttle(TRIES)
  @Post('/enable')
  enable(
    @GetUserFromRequest() user: User,
    @Req() req: Request,
    @Body() body: TwoStepCodeDto
  ) {
    return this.change(req, () =>
      this._twoStepService.enable(user.id, body.code)
    );
  }

  @UseGuards(ThrottlerRealIpGuard)
  @Throttle(TRIES)
  @Post('/backup-codes')
  renewBackupCodes(
    @GetUserFromRequest() user: User,
    @Req() req: Request,
    @Body() body: TwoStepProofDto
  ) {
    return this.change(req, () =>
      this._twoStepService.renewBackupCodes(user.id, body.proof)
    );
  }

  @UseGuards(ThrottlerRealIpGuard)
  @Throttle(TRIES)
  @Post('/disable')
  disable(
    @GetUserFromRequest() user: User,
    @Req() req: Request,
    @Body() body: TwoStepProofDto
  ) {
    return this.change(req, async () => {
      await this._twoStepService.disable(user.id, body.proof);
      return { enabled: false };
    });
  }

  private async change<T>(req: Request, action: () => Promise<T>) {
    if (req.cookies?.impersonate || req.headers.impersonate) {
      throw new HttpException('two_step_failed', 400);
    }
    try {
      return await action();
    } catch (err) {
      if (err instanceof TwoStepError) {
        throw new HttpException(err.problem, 400);
      }
      throw err;
    }
  }
}
