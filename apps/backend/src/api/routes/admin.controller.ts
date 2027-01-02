import {
  Body,
  Controller,
  Get,
  HttpException,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { User } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { ErrorsService } from '@gitroom/nestjs-libraries/database/prisma/errors/errors.service';
import { AdminStatsService } from '@gitroom/nestjs-libraries/database/prisma/admin-stats/admin-stats.service';
import dayjs from 'dayjs';
import { YouTubeDataDeletionService } from '@gitroom/nestjs-libraries/database/prisma/deletion/youtube.data.deletion.service';
import { YouTubeDataDeletionRequestDto } from '@gitroom/nestjs-libraries/dtos/integrations/youtube.data.deletion.request.dto';
import { InfluencerService } from '@gitroom/nestjs-libraries/database/prisma/influencers/influencer.service';
import {
  CreateInfluencerDto,
  UpdateInfluencerDto,
} from '@gitroom/nestjs-libraries/dtos/admin/influencer.dto';

@ApiTags('Admin')
@Controller('/admin')
export class AdminController {
  constructor(
    private _errorsService: ErrorsService,
    private _adminStatsService: AdminStatsService,
    private _youtubeDataDeletionService: YouTubeDataDeletionService,
    private _influencerService: InfluencerService
  ) {}

  private assertSuperAdmin(user: User) {
    if (!user?.isSuperAdmin) {
      throw new HttpException('Unauthorized', 400);
    }
  }

  /**
   * Processes an emailed YouTube data deletion request.
   *
   * Without `confirm: true` this is a dry run that lists the channels that
   * would be deleted. By email, only Workspaces where that person is an owner
   * or admin are listed, each with the roles they hold there. With `confirm`,
   * every listed channel's YouTube data is deleted and the grant revoked at
   * Google. Anything listed under `failed` has been disconnected and is
   * finished by the daily purge.
   */
  @Post('/youtube-data-deletion')
  async youtubeDataDeletion(
    @GetUserFromRequest() user: User,
    @Body() body: YouTubeDataDeletionRequestDto
  ) {
    this.assertSuperAdmin(user);
    const filter = {
      email: body.email || undefined,
      organizationId: body.organizationId || undefined,
      integrationId: body.integrationId || undefined,
    };
    if (!filter.email && !filter.organizationId && !filter.integrationId) {
      throw new HttpException(
        'Give an email, organizationId or integrationId',
        400
      );
    }
    return this._youtubeDataDeletionService.processDeletionRequest(
      filter,
      body.confirm === true
    );
  }

  @Get('/influencers')
  async listInfluencers(@GetUserFromRequest() user: User) {
    this.assertSuperAdmin(user);
    return this._influencerService.list();
  }

  @Get('/influencers/:id')
  async getInfluencer(
    @GetUserFromRequest() user: User,
    @Param('id') id: string
  ) {
    this.assertSuperAdmin(user);
    const influencer = await this._influencerService.get(id);
    if (!influencer) {
      throw new HttpException('Influencer not found', 404);
    }
    return influencer;
  }

  @Post('/influencers')
  async createInfluencer(
    @GetUserFromRequest() user: User,
    @Body() body: CreateInfluencerDto
  ) {
    this.assertSuperAdmin(user);
    return this._influencerService.create(body);
  }

  @Put('/influencers/:id')
  async updateInfluencer(
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: UpdateInfluencerDto
  ) {
    this.assertSuperAdmin(user);
    return this._influencerService.update(id, body);
  }

  @Get('/errors')
  async listErrors(
    @GetUserFromRequest() user: User,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('platform') platform?: string,
    @Query('email') email?: string,
    @Query('unknownFirst') unknownFirst?: string
  ) {
    this.assertSuperAdmin(user);
    return this._errorsService.listErrors({
      page: page ? parseInt(page, 10) : 0,
      limit: limit ? parseInt(limit, 10) : 20,
      platform: platform || undefined,
      email: email || undefined,
      unknownFirst: unknownFirst === 'true' || unknownFirst === '1',
    });
  }

  @Get('/errors/platforms')
  async listPlatforms(@GetUserFromRequest() user: User) {
    this.assertSuperAdmin(user);
    return this._errorsService.listPlatforms();
  }

  @Get('/stats')
  async getStats(
    @GetUserFromRequest() user: User,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('unknownOnly') unknownOnly?: string
  ) {
    this.assertSuperAdmin(user);

    const fromDate = from ? dayjs(from) : dayjs().subtract(30, 'day');
    const toDate = to ? dayjs(to) : dayjs();

    return this._adminStatsService.getStats({
      from: fromDate.startOf('day').toDate(),
      to: toDate.endOf('day').toDate(),
      unknownOnly: unknownOnly === 'true' || unknownOnly === '1',
    });
  }
}
