import { EntityManager } from '@mikro-orm/sqlite';
import { Injectable } from '@nestjs/common';
import { MediaType } from '../common/common.dto.js';
import {
  FulfilmentStatus,
  FulfilmentStatusDto,
  MovieRequestsDto,
  SeriesRequestsDto,
} from './fulfilment.dto.js';
import { RequestBinding } from './request-binding.entity.js';
import { RequestsService, RequestWithSource } from './requests.service.js';
import { isActive } from './requests.utils.js';

/**
 * The requests of a user for a title as its page reads them: what the user
 * wants, which the intent says, with how each request is fulfilled, by its
 * binding. What the engine is doing, the torrents of the title say, and
 * what is on disk, the media files of the title, which the library serves:
 * the clients combine the three, and are told when a row changes.
 */
@Injectable()
export class StatusService {
  constructor(
    private readonly em: EntityManager,
    private readonly requestsService: RequestsService,
  ) {}

  /** The document of the series page */
  async describeSeriesRequests(
    userId: string,
    tmdbId: string,
  ): Promise<SeriesRequestsDto> {
    const intent = await this.requestsService.describeSeriesIntent(
      userId,
      tmdbId,
    );
    const requests = await this.requestsService.findRequestsWithSources(
      this.em,
      { userId, mediaType: MediaType.Series, tmdbId },
    );

    return { ...intent, fulfilments: await this.describeFulfilments(requests) };
  }

  /** The document of the movie page, with the one request a user can have for a movie */
  async describeMovieRequests(
    userId: string,
    tmdbId: string,
  ): Promise<MovieRequestsDto> {
    const intent = await this.requestsService.describeMovieIntent(
      userId,
      tmdbId,
    );
    const requests = await this.requestsService.findRequestsWithSources(
      this.em,
      { userId, mediaType: MediaType.Movie, tmdbId },
    );
    const [fulfilment] = await this.describeFulfilments(requests);

    return { ...intent, fulfilment };
  }

  /** The requests that have a binding, and the active ones without one */
  private async describeFulfilments(
    requests: RequestWithSource[],
  ): Promise<FulfilmentStatusDto[]> {
    const bindings = await this.em.find(RequestBinding, {
      requestId: { $in: requests.map((request) => request.id) },
    });
    const bindingOf = new Map(bindings.map((b) => [b.requestId, b]));

    return requests.flatMap(
      (request) => describeFulfilment(request, bindingOf.get(request.id)) ?? [],
    );
  }
}

/**
 * How a request is fulfilled, if there is anything to say of it: what the
 * binding of the request says, as a binding has a file, a torrent item or
 * an error, or that an active request bound to nothing is yet to be looked
 * at
 */
function describeFulfilment(
  request: RequestWithSource,
  binding: RequestBinding | undefined,
): FulfilmentStatusDto | undefined {
  const requestId = request.id;

  if (binding?.mediaFileId) {
    return {
      requestId,
      status: FulfilmentStatus.Fulfilled,
      mediaFileId: binding.mediaFileId,
    };
  }
  if (binding?.error) {
    return {
      requestId,
      status: FulfilmentStatus.Failed,
      error: binding.error,
      errorMessage: binding.errorMessage,
    };
  }
  if (binding) {
    return { requestId, status: FulfilmentStatus.Downloading };
  }
  if (!isActive(request)) return undefined;

  return { requestId, status: FulfilmentStatus.Pending };
}
