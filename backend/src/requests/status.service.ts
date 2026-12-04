import { EntityManager } from '@mikro-orm/sqlite';
import { Injectable } from '@nestjs/common';
import { MediaType, Pair } from '../common/common.dto.js';
import { PlaybackService } from '../library/playback.service.js';
import {
  FulfilmentStatus,
  FulfilmentStatusDto,
  MovieStatusDto,
  SeriesStatusDto,
} from './fulfilment.dto.js';
import { RequestBinding } from './request-binding.entity.js';
import { RequestsService, RequestWithSource } from './requests.service.js';
import { isActive } from './requests.utils.js';

/**
 * How the requests of a user for a title are fulfilled, by their bindings,
 * and the files of the title, which the library serves. Whether a request
 * is approved or has a source, the requests of the title say; what the
 * engine is doing, the torrents of the title. The clients combine the three,
 * and are told when a row changes.
 */
@Injectable()
export class StatusService {
  constructor(
    private readonly em: EntityManager,
    private readonly requestsService: RequestsService,
    private readonly playbackService: PlaybackService,
  ) {}

  async describeTitleStatus({
    userId,
    mediaType,
    tmdbId,
  }: Pair): Promise<SeriesStatusDto> {
    const requests = await this.requestsService.findRequestsWithSources(
      this.em,
      { userId, mediaType, tmdbId },
    );

    return {
      fulfilments: await this.describeFulfilments(requests),
      files: await this.playbackService.describeTitleFiles(mediaType, tmdbId),
    };
  }

  /** The status of a title with the one request a user can have for a movie */
  async describeMovieStatus(
    userId: string,
    tmdbId: string,
  ): Promise<MovieStatusDto> {
    const {
      fulfilments: [fulfilment],
      files,
    } = await this.describeTitleStatus({
      userId,
      mediaType: MediaType.Movie,
      tmdbId,
    });

    return { fulfilment, files };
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
