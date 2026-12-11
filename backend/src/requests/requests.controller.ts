import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { GetAuthUser, UserAccessControl } from '../auth/auth.guard.js';
import {
  MediaType,
  SelectionTarget,
  SuccessResponseDto,
} from '../common/common.dto.js';
import { User } from '../users/user.entity.js';
import { ReleaseSelectionService } from './release-selection.service.js';
import {
  MovieRequestRuleDto,
  MovieRequestsDto,
  RequestRuleDto,
  SeriesRequestsDto,
  SetRequestSourceDto,
  UpdateSeriesRequestsDto,
} from './requests.dto.js';
import { RequestSourcesService } from './request-sources.service.js';
import { RequestsService } from './requests.service.js';
import { StatusService } from './status.service.js';

/** A limit of a rule: null for off, else a positive integer */
const isLimit = (value: unknown) =>
  value === null || (Number.isInteger(value) && (value as number) > 0);

/**
 * The requests of the user of the session: the documents of the title
 * pages, their requests with how each is fulfilled, and what the user does
 * to their requests, rules and sources, and to what their quality profiles
 * selected
 */
@ApiTags('requests')
@Controller('me/requests')
@UseGuards(UserAccessControl)
export class RequestsController {
  constructor(
    private readonly requestsService: RequestsService,
    private readonly requestSourcesService: RequestSourcesService,
    private readonly releaseSelectionService: ReleaseSelectionService,
    private readonly statusService: StatusService,
  ) {}

  @Get('movies/:tmdbId')
  @ApiOkResponse({
    type: MovieRequestsDto,
    description:
      'The request of the user for the movie, with the rule and the source it is fulfilled by, and how it is fulfilled',
  })
  getMovieRequests(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
  ): Promise<MovieRequestsDto> {
    return this.statusService.describeMovieRequests(user.id, tmdbId);
  }

  @Put('movies/:tmdbId')
  @ApiOkResponse({ type: SuccessResponseDto })
  async createMovieRequest(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
  ): Promise<SuccessResponseDto> {
    await this.requestsService.createMovieRequest(user.id, tmdbId);

    return { success: true };
  }

  @Delete('movies/:tmdbId')
  @ApiOkResponse({ type: SuccessResponseDto })
  async deleteMovieRequest(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
  ): Promise<SuccessResponseDto> {
    const result = await this.requestsService.deleteMovieRequest(
      user.id,
      tmdbId,
    );

    return { success: result > 0 };
  }

  @Put('movies/:tmdbId/rule')
  @ApiOkResponse({ type: MovieRequestRuleDto })
  async updateMovieRequestRule(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
    @Body() body: MovieRequestRuleDto,
  ): Promise<MovieRequestRuleDto> {
    if (!isLimit(body?.keepWatchedHours)) {
      throw new BadRequestException(
        'Expected { keepWatchedHours }, null or a positive integer',
      );
    }

    const { keepWatchedHours } = await this.requestsService.setRule(
      { userId: user.id, mediaType: MediaType.Movie, tmdbId },
      {
        keepNext: null,
        keepWatched: null,
        keepWatchedHours: body.keepWatchedHours,
        upcomingQualityProfileId: null,
      },
    );

    return { keepWatchedHours };
  }

  @Put('movies/:tmdbId/source')
  @ApiOkResponse({
    type: SuccessResponseDto,
    description:
      'Makes a release the torrent the request of the user for the movie downloads from, a quality profile what selects that release, or a file in the library what the request has, and requests the movie for the user when it is not requested',
  })
  async setMovieSource(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
    @Body() body: SetRequestSourceDto,
  ): Promise<SuccessResponseDto> {
    await this.selectSource(movieTarget(user.id, tmdbId), body);

    return { success: true };
  }

  @Delete('movies/:tmdbId/source')
  @ApiOkResponse({
    type: SuccessResponseDto,
    description:
      'Forgets the torrent, the quality profile or the file the user selected for the movie. The request of the movie stays',
  })
  async clearMovieSource(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
  ): Promise<SuccessResponseDto> {
    const success = await this.requestSourcesService.clearSelection(
      movieTarget(user.id, tmdbId),
    );

    return { success };
  }

  @Post('movies/:tmdbId/source/reject-release')
  @HttpCode(200)
  @ApiOkResponse({
    type: SuccessResponseDto,
    description:
      'Rejects the release that the quality profile of the user selected for the movie, for everyone who has the quality profile there: the quality profile selects another release',
  })
  async rejectMovieRelease(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
  ): Promise<SuccessResponseDto> {
    await this.releaseSelectionService.rejectRelease(
      movieTarget(user.id, tmdbId),
    );

    return { success: true };
  }

  @Get('series/:tmdbId')
  @ApiOkResponse({
    type: SeriesRequestsDto,
    description:
      'The requests of the user for the series, with the rule and the sources they are fulfilled by, and how each is fulfilled',
  })
  getSeriesRequests(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
  ): Promise<SeriesRequestsDto> {
    return this.statusService.describeSeriesRequests(user.id, tmdbId);
  }

  @Put('series/:tmdbId')
  @ApiOkResponse({ type: SuccessResponseDto })
  async setSeriesRequests(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
    @Body() body: UpdateSeriesRequestsDto,
  ): Promise<SuccessResponseDto> {
    const isValid =
      typeof body?.requested === 'boolean' &&
      Array.isArray(body.episodes) &&
      body.episodes.every(
        (e) => Number.isInteger(e?.season) && Number.isInteger(e?.episode),
      ) &&
      (body.pinned === undefined ||
        (typeof body.pinned === 'boolean' && body.requested));
    if (!isValid) {
      throw new BadRequestException(
        'Expected { episodes: [{ season, episode }], requested }, with pinned only when requested',
      );
    }

    await this.requestsService.setEpisodeRequests({
      userId: user.id,
      tmdbId,
      episodes: body.episodes,
      requested: body.requested,
      pinned: body.pinned,
    });

    return { success: true };
  }

  @Put('series/:tmdbId/rule')
  @ApiOkResponse({ type: RequestRuleDto })
  async updateSeriesRequestRule(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
    @Body() body: RequestRuleDto,
  ): Promise<RequestRuleDto> {
    const { upcomingQualityProfileId } = body ?? {};
    const isValid =
      isLimit(body?.keepNext) &&
      isLimit(body.keepWatched) &&
      isLimit(body.keepWatchedHours) &&
      (upcomingQualityProfileId === null ||
        (typeof upcomingQualityProfileId === 'string' &&
          upcomingQualityProfileId !== ''));
    if (!isValid) {
      throw new BadRequestException(
        'Expected { keepNext, keepWatched, keepWatchedHours }, each null or a positive integer, and { upcomingQualityProfileId }, null or the id of a quality profile',
      );
    }

    return this.requestsService.setRule(
      { userId: user.id, mediaType: MediaType.Series, tmdbId },
      body,
    );
  }

  @Put('series/:tmdbId/sources/seasons/:season')
  @ApiOkResponse({
    type: SuccessResponseDto,
    description:
      'Makes a release the torrent the requests of the user for the season download from, or a quality profile what selects a season pack for them',
  })
  async setSeasonSource(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
    @Param('season', ParseIntPipe) season: number,
    @Body() body: SetRequestSourceDto,
  ): Promise<SuccessResponseDto> {
    if (body?.mediaFileId !== undefined) {
      throw new BadRequestException(
        'Expected { releaseId } or { qualityProfileId }',
      );
    }
    await this.selectSource(seriesTarget(user.id, tmdbId, season, 0), body);

    return { success: true };
  }

  @Delete('series/:tmdbId/sources/seasons/:season')
  @ApiOkResponse({
    type: SuccessResponseDto,
    description:
      'Forgets the torrent or the quality profile the user selected for the season',
  })
  async clearSeasonSource(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
    @Param('season', ParseIntPipe) season: number,
  ): Promise<SuccessResponseDto> {
    const success = await this.requestSourcesService.clearSelection(
      seriesTarget(user.id, tmdbId, season, 0),
    );

    return { success };
  }

  @Post('series/:tmdbId/sources/seasons/:season/reject-release')
  @HttpCode(200)
  @ApiOkResponse({
    type: SuccessResponseDto,
    description:
      'Rejects the season pack that the quality profile of the user selected for the season, for everyone who has the quality profile there: the quality profile selects another release',
  })
  async rejectSeasonRelease(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
    @Param('season', ParseIntPipe) season: number,
  ): Promise<SuccessResponseDto> {
    await this.releaseSelectionService.rejectRelease(
      seriesTarget(user.id, tmdbId, season, 0),
    );

    return { success: true };
  }

  @Put('series/:tmdbId/sources/seasons/:season/episodes/:episode')
  @ApiOkResponse({
    type: SuccessResponseDto,
    description:
      'Makes a release the torrent the requests of the user for the episode download from, a quality profile what selects that release, or a file in the library what the requests have',
  })
  async setEpisodeSource(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
    @Param('season', ParseIntPipe) season: number,
    @Param('episode', ParseIntPipe) episode: number,
    @Body() body: SetRequestSourceDto,
  ): Promise<SuccessResponseDto> {
    if (episode < 1) throw new BadRequestException('Invalid episode');
    await this.selectSource(
      seriesTarget(user.id, tmdbId, season, episode),
      body,
    );

    return { success: true };
  }

  @Delete('series/:tmdbId/sources/seasons/:season/episodes/:episode')
  @ApiOkResponse({
    type: SuccessResponseDto,
    description:
      'Forgets the torrent, the quality profile or the file the user selected for the episode',
  })
  async clearEpisodeSource(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
    @Param('season', ParseIntPipe) season: number,
    @Param('episode', ParseIntPipe) episode: number,
  ): Promise<SuccessResponseDto> {
    if (episode < 1) throw new BadRequestException('Invalid episode');
    const success = await this.requestSourcesService.clearSelection(
      seriesTarget(user.id, tmdbId, season, episode),
    );

    return { success };
  }

  @Post(
    'series/:tmdbId/sources/seasons/:season/episodes/:episode/reject-release',
  )
  @HttpCode(200)
  @ApiOkResponse({
    type: SuccessResponseDto,
    description:
      'Rejects the release that the quality profile of the user selected for the episode, for everyone who has the quality profile there: the quality profile selects another release',
  })
  async rejectEpisodeRelease(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
    @Param('season', ParseIntPipe) season: number,
    @Param('episode', ParseIntPipe) episode: number,
  ): Promise<SuccessResponseDto> {
    if (episode < 1) throw new BadRequestException('Invalid episode');
    await this.releaseSelectionService.rejectRelease(
      seriesTarget(user.id, tmdbId, season, episode),
    );

    return { success: true };
  }

  /** Selects the one source the body names for the target */
  private selectSource(
    target: SelectionTarget,
    body: SetRequestSourceDto,
  ): Promise<void> {
    const { releaseId, mediaFileId, qualityProfileId } = body ?? {};
    const given = [releaseId, mediaFileId, qualityProfileId].filter(
      (id) => id !== undefined,
    );
    if (given.length !== 1 || typeof given[0] !== 'string') {
      throw new BadRequestException(
        'Expected one of { releaseId }, { mediaFileId } and { qualityProfileId }',
      );
    }

    if (releaseId !== undefined) {
      return this.requestSourcesService.selectRelease(target, releaseId);
    }
    if (mediaFileId !== undefined) {
      return this.requestSourcesService.selectFile(target, mediaFileId);
    }

    return this.requestSourcesService.selectQualityProfile(
      target,
      qualityProfileId,
    );
  }
}

const seriesTarget = (
  userId: string,
  tmdbId: string,
  season: number,
  episode: number,
): SelectionTarget => ({
  userId,
  mediaType: MediaType.Series,
  tmdbId,
  season,
  episode,
});

const movieTarget = (userId: string, tmdbId: string): SelectionTarget => ({
  userId,
  mediaType: MediaType.Movie,
  tmdbId,
  season: 0,
  episode: 0,
});
