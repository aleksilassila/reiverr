import {
  BadRequestException,
  Controller,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { GetAuthUser, UserAccessControl } from '../auth/auth.guard.js';
import { MediaType, SuccessResponseDto } from '../common/common.dto.js';
import { User } from '../users/user.entity.js';
import { ReleaseSelectionService } from './release-selection.service.js';

const REJECTS =
  'Rejects the release that the quality profile of the user selected, for everyone who has the quality profile there: the quality profile selects another release';

/** What a user does to what their quality profiles selected, which is the release selection's to write */
@ApiTags('requests')
@Controller('me/requests')
@UseGuards(UserAccessControl)
export class ReleaseSelectionController {
  constructor(
    private readonly releaseSelectionService: ReleaseSelectionService,
  ) {}

  @Post('movies/:tmdbId/source/reject-release')
  @HttpCode(200)
  @ApiOkResponse({
    type: SuccessResponseDto,
    description: `${REJECTS}, for the movie`,
  })
  async rejectMovieRelease(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
  ): Promise<SuccessResponseDto> {
    await this.releaseSelectionService.rejectRelease({
      userId: user.id,
      mediaType: MediaType.Movie,
      tmdbId,
      season: 0,
      episode: 0,
    });

    return { success: true };
  }

  @Post('series/:tmdbId/sources/seasons/:season/reject-release')
  @HttpCode(200)
  @ApiOkResponse({
    type: SuccessResponseDto,
    description: `${REJECTS}, the season pack of the season`,
  })
  async rejectSeasonRelease(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
    @Param('season', ParseIntPipe) season: number,
  ): Promise<SuccessResponseDto> {
    await this.releaseSelectionService.rejectRelease({
      userId: user.id,
      mediaType: MediaType.Series,
      tmdbId,
      season,
      episode: 0,
    });

    return { success: true };
  }

  @Post(
    'series/:tmdbId/sources/seasons/:season/episodes/:episode/reject-release',
  )
  @HttpCode(200)
  @ApiOkResponse({
    type: SuccessResponseDto,
    description: `${REJECTS}, for the episode`,
  })
  async rejectEpisodeRelease(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
    @Param('season', ParseIntPipe) season: number,
    @Param('episode', ParseIntPipe) episode: number,
  ): Promise<SuccessResponseDto> {
    if (episode < 1) throw new BadRequestException('Invalid episode');
    await this.releaseSelectionService.rejectRelease({
      userId: user.id,
      mediaType: MediaType.Series,
      tmdbId,
      season,
      episode,
    });

    return { success: true };
  }
}
