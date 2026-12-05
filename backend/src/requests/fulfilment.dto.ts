import { ApiProperty } from '@nestjs/swagger';
import { FulfilmentError } from './request-binding.entity.js';
import { MovieIntentDto, SeriesIntentDto } from './requests.dto.js';

/** How a request of the user is fulfilled */
export enum FulfilmentStatus {
  /** The request is active and nothing is bound to it yet: it is about to be looked at */
  Pending = 'pending',
  /** The request waits for its torrent item; how that goes, the torrents of the title say */
  Downloading = 'downloading',
  /** The request has its file in the library */
  Fulfilled = 'fulfilled',
  /** Something keeps the request from its file, which the error says */
  Failed = 'failed',
}

/**
 * How a request of the user is fulfilled, by what its binding says.
 * Whether the request is approved or has a source, the requests of the
 * title say; what the engine is doing, the torrents of the title.
 */
export class FulfilmentStatusDto {
  @ApiProperty()
  requestId: string;

  @ApiProperty({ enum: FulfilmentStatus })
  status: FulfilmentStatus;

  @ApiProperty({
    required: false,
    description:
      'The file the request has, one of the media files of the title that the library serves',
  })
  mediaFileId?: string;

  @ApiProperty({
    enum: FulfilmentError,
    required: false,
    description: 'Why the request has no file',
  })
  error?: FulfilmentError;

  @ApiProperty({
    required: false,
    description: 'The same, to show to the user',
  })
  errorMessage?: string;
}

/**
 * The request of the user for a movie as the movie page reads it: what the
 * user wants, and how the request is fulfilled
 */
export class MovieRequestsDto extends MovieIntentDto {
  @ApiProperty({
    type: FulfilmentStatusDto,
    required: false,
    description:
      'Of the request of the user, when it has a file or is acted on',
  })
  fulfilment?: FulfilmentStatusDto;
}

/**
 * The requests of the user for a series as the series page reads them: what
 * the user wants, and how each request is fulfilled
 */
export class SeriesRequestsDto extends SeriesIntentDto {
  @ApiProperty({
    type: [FulfilmentStatusDto],
    description:
      'Of the requests of the user that have a file or that are acted on',
  })
  fulfilments: FulfilmentStatusDto[];
}

export class StorageUsageDto {
  @ApiProperty({
    type: 'number',
    nullable: true,
    description: 'Bytes; null for no quota',
  })
  quotaBytes: number | null;

  @ApiProperty({
    description: 'Bytes of the files that the requests of the user hold',
  })
  heldBytes: number;

  @ApiProperty({
    description:
      'Bytes that the downloads the requests of the user wait for are expected to take',
  })
  pendingBytes: number;
}
