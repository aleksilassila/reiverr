import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { GetAuthUser, UserAccessControl } from '../auth/auth.guard.js';
import { User } from '../users/user.entity.js';
import { MovieRequestsDto, SeriesRequestsDto } from './fulfilment.dto.js';
import { StatusService } from './status.service.js';

/**
 * The requests of the user of the session for a title, with how each is
 * fulfilled: the reads of the title pages. The writes are the requests
 * controller's.
 */
@ApiTags('requests')
@Controller('me/requests')
@UseGuards(UserAccessControl)
export class RequestStatusController {
  constructor(private readonly statusService: StatusService) {}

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
}
