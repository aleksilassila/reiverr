import { ApiProperty } from '@nestjs/swagger';
import { VerdictDto } from './quality-profile.dto.js';
import type { ReleaseCodec } from './release-quality.utils.js';

export class IndexerDto {
  @ApiProperty({ required: false, description: 'Generated when missing' })
  id?: string;

  @ApiProperty()
  name: string;

  @ApiProperty({
    description: 'Torznab feed URL, as copied from Jackett or Prowlarr',
  })
  url: string;

  @ApiProperty()
  apiKey: string;

  @ApiProperty({
    required: false,
    description:
      'Whether the feed of the indexer is watched for releases of what waits for a quality profile to select one. True when missing',
  })
  watchFeed?: boolean;
}

export class IndexerSettingsDto {
  @ApiProperty({ type: [IndexerDto] })
  indexers: IndexerDto[];
}

export class SearchSettingsDto {
  @ApiProperty({
    description:
      'Whether the searches a user selects a release from list only the releases of a series that are named after it',
  })
  strictManualSearches: boolean;

  @ApiProperty({
    description:
      'Whether the quality profiles select only among the releases of a series that are named after it',
  })
  strictAutomaticSearches: boolean;
}

export class ReleaseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  indexer: string;

  @ApiProperty({ description: 'Bytes' })
  size: number;

  @ApiProperty()
  seeders: number;

  @ApiProperty({ description: 'Seeders and leechers' })
  peers: number;

  @ApiProperty({ required: false, type: 'string' })
  publishedAt?: Date;

  @ApiProperty({ required: false })
  infoHash?: string;

  @ApiProperty({ type: [Number], description: 'Empty for movies' })
  seasons: number[];

  @ApiProperty({
    type: [Number],
    description: 'Empty for movies and season packs',
  })
  episodes: number[];

  @ApiProperty({
    required: false,
    description:
      'The lines of the picture, as 1080, when the title names a resolution',
  })
  resolution?: number;

  @ApiProperty({
    required: false,
    enum: ['h264', 'hevc', 'av1'],
    description: 'The video codec, when the title names one',
  })
  codec?: ReleaseCodec;

  @ApiProperty({ description: 'Whether the title says HDR or Dolby Vision' })
  isHdr: boolean;

  @ApiProperty({
    type: [VerdictDto],
    description: 'What each quality profile says of the release',
  })
  verdicts: VerdictDto[];
}
