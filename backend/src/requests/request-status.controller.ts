import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { GetAuthUser, UserAccessControl } from '../auth/auth.guard.js';
import { MediaType } from '../common/common.dto.js';
import { User } from '../users/user.entity.js';
import { MovieStatusDto, SeriesStatusDto } from './fulfilment.dto.js';
import { StatusService } from './status.service.js';

/** How the requests of the user of the session for a title are fulfilled */
@ApiTags('requests')
@Controller('me/requests')
@UseGuards(UserAccessControl)
export class RequestStatusController {
  constructor(private readonly statusService: StatusService) {}

  @Get('movies/:tmdbId/status')
  @ApiOkResponse({
    type: MovieStatusDto,
    description:
      'How the request of the user for the movie is fulfilled, and the files of the movie',
  })
  getMovieStatus(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
  ): Promise<MovieStatusDto> {
    return this.statusService.describeMovieStatus(user.id, tmdbId);
  }

  @Get('series/:tmdbId/status')
  @ApiOkResponse({
    type: SeriesStatusDto,
    description:
      'How the requests of the user for the series are fulfilled, and the files of the series',
  })
  getSeriesStatus(
    @GetAuthUser() user: User,
    @Param('tmdbId') tmdbId: string,
  ): Promise<SeriesStatusDto> {
    return this.statusService.describeTitleStatus({
      userId: user.id,
      mediaType: MediaType.Series,
      tmdbId,
    });
  }
}
