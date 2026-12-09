import { ApiProperty, OmitType } from '@nestjs/swagger';

/** The resolutions a quality profile can accept, the highest first */
export const QUALITY_PROFILE_RESOLUTIONS = [2160, 1080, 720, 480];

/** Which of the accepted releases a quality profile selects */
export enum QualityProfilePreference {
  /** The highest resolution, then the most seeders */
  Resolution = 'resolution',
  Smallest = 'smallest',
  Seeders = 'seeders',
}

export enum QualityProfileCodec {
  Any = 'any',
  /** A release that names another codec is rejected */
  H264 = 'h264',
}

/**
 * An admin's definition of which releases are accepted and which of them is
 * preferred
 *
 * @example
 * { id: '…', name: 'HD 1080p', resolutions: [1080, 720], prefer: 'resolution',
 *   codec: 'any', acceptsHdr: false, maxEpisodeBytes: 4e9, maxMovieBytes: 15e9,
 *   minSeeders: 5, indexerIds: null, rejectedWords: ['cam', 'hdcam', 'telesync', 'hdts'],
 *   waitHours: 6 }
 */
export class QualityProfileDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({
    type: [Number],
    description:
      'The accepted resolutions, of 2160, 1080, 720 and 480, the highest first. The first resolution is the one a release is waited for',
  })
  resolutions: number[];

  @ApiProperty({
    enum: QualityProfilePreference,
    description:
      'Which of the accepted releases is selected: the highest resolution and then the most seeders, the smallest, or the most seeders',
  })
  prefer: QualityProfilePreference;

  @ApiProperty({ enum: QualityProfileCodec })
  codec: QualityProfileCodec;

  @ApiProperty({ description: 'Whether HDR and Dolby Vision are accepted' })
  acceptsHdr: boolean;

  @ApiProperty({
    type: 'number',
    nullable: true,
    description:
      'The largest episode, in bytes. A season pack is measured by its size divided by the episodes of its season. Null for no limit',
  })
  maxEpisodeBytes: number | null;

  @ApiProperty({
    type: 'number',
    nullable: true,
    description: 'The largest movie, in bytes. Null for no limit',
  })
  maxMovieBytes: number | null;

  @ApiProperty({ description: 'The fewest seeders of an accepted release' })
  minSeeders: number;

  @ApiProperty({
    type: [String],
    nullable: true,
    description:
      'The indexers whose releases are accepted, by their ids. Null for every indexer',
  })
  indexerIds: string[] | null;

  @ApiProperty({
    type: [String],
    description:
      'A release with one of these words in its name is rejected, whatever the case',
  })
  rejectedWords: string[];

  @ApiProperty({
    description:
      'With the resolution preferred: for how many hours after the earliest accepted release came out a release below the first resolution is not selected. 0 for no wait',
  })
  waitHours: number;
}

/** A quality profile as an admin saves it: the server gives a new one its id */
export class SaveQualityProfileDto extends OmitType(QualityProfileDto, [
  'id',
]) {}

/** What a quality profile says of a release */
export class VerdictDto {
  @ApiProperty()
  qualityProfileId: string;

  @ApiProperty()
  accepted: boolean;

  @ApiProperty({
    required: false,
    description: 'Why the release is rejected, for the user to read',
  })
  reason?: string;

  @ApiProperty({
    description:
      'Whether this is the release the quality profile would select now, of the releases of the search',
  })
  selected: boolean;
}
