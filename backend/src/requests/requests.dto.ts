import { ApiProperty, IntersectionType, PickType } from '@nestjs/swagger';
import { EpisodeRefDto } from '../common/common.dto.js';
import { FulfilmentStatusDto } from './fulfilment.dto.js';
import { RequestRule } from './request-rule.entity.js';
import { MediaRequest } from './request.entity.js';
import { RuleEffect } from './rule-effects.js';

export class MediaRequestDto extends MediaRequest {}

export class RequestRuleDto extends PickType(RequestRule, [
  'keepNext',
  'keepWatched',
  'keepWatchedHours',
  'upcomingQualityProfileId',
]) {}

/** The limits of a rule: what a list of titles says of it */
export class RequestRuleLimitsDto extends PickType(RequestRule, [
  'keepNext',
  'keepWatched',
  'keepWatchedHours',
]) {}

/** The one limit of the rule of a movie: download ahead and keep last watched have no meaning for a single request */
export class MovieRequestRuleDto extends PickType(RequestRule, [
  'keepWatchedHours',
]) {}

/** A release as a user picked it or a quality profile selected it, which downloads gets when a request needs it */
export class SelectedReleaseDto {
  @ApiProperty()
  infoHash: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  indexer: string;

  @ApiProperty({ description: 'Bytes' })
  size: number;
}

/** What a quality profile selected for a season, an episode or a movie so far: the row of the server, shared by the users of the quality profile */
export class QualityProfileReleaseDto {
  @ApiProperty({
    type: SelectedReleaseDto,
    required: false,
    description:
      'The release the quality profile selected. Without it, the requests wait for one',
  })
  release?: SelectedReleaseDto;

  @ApiProperty({
    type: 'string',
    format: 'date-time',
    required: false,
    description: 'The last search of the indexers for a release',
  })
  searchedAt?: Date;

  @ApiProperty({
    type: 'string',
    format: 'date-time',
    required: false,
    description:
      'Without a release: an accepted release is out, and one of the first resolution of the quality profile is waited for until then',
  })
  waitUntil?: Date;

  @ApiProperty({
    type: [String],
    description:
      'The info hashes of the releases that users skipped, which the quality profile does not select again',
  })
  rejectedInfoHashes: string[];
}

/**
 * What a user selected for a movie, a season or an episode: a release, a
 * quality profile that selects the release, or for a movie or an episode a
 * file in the library
 */
export class RequestSourceDto {
  @ApiProperty({
    type: SelectedReleaseDto,
    required: false,
    description: 'The release the user picked, as it was picked',
  })
  release?: SelectedReleaseDto;

  @ApiProperty({
    required: false,
    description:
      'The id of the file in the library the user picked. The status of the request tells whether it is still there',
  })
  mediaFileId?: string;

  @ApiProperty({
    required: false,
    description: 'The quality profile the user selected',
  })
  qualityProfileId?: string;

  @ApiProperty({
    type: QualityProfileReleaseDto,
    required: false,
    description:
      'With a quality profile: what it selected for the season, the episode or the movie, once the indexers were searched for it',
  })
  qualityProfileRelease?: QualityProfileReleaseDto;
}

/** A source of a series: for a season (episode 0) or an episode */
export class EpisodeRequestSourceDto extends IntersectionType(
  EpisodeRefDto,
  RequestSourceDto,
) {}

/** What the rule of the user does with the request of an episode */
export class EpisodeRuleEffectDto extends EpisodeRefDto {
  @ApiProperty({
    enum: RuleEffect,
    description:
      'requested: download ahead makes the request, also after it is deleted, so it can only be pinned or unpinned. deleted: the keep settings delete the request as it is made, so it can only be made pinned',
  })
  effect: RuleEffect;
}

/**
 * The requests of the user for a series as the series page reads them: what
 * the user wants, with the rule and the sources the requests are fulfilled
 * by, and how each request is fulfilled
 */
export class SeriesRequestsDto {
  @ApiProperty({
    type: [MediaRequestDto],
    description: 'In season and episode order',
  })
  requests: MediaRequestDto[];

  @ApiProperty({ type: RequestRuleDto })
  rule: RequestRuleDto;

  @ApiProperty({
    type: EpisodeRefDto,
    required: false,
    description:
      'With an upcoming quality profile: the last episode it has looked at. The episodes TMDB adds after it get the quality profile as their source. Season and episode 0 when the series had no episodes',
  })
  upcomingAfter?: EpisodeRefDto;

  @ApiProperty({
    type: [EpisodeRuleEffectDto],
    description:
      'The episodes the rule does something with: what it does with a request of the episode that is not pinned',
  })
  ruleEffects: EpisodeRuleEffectDto[];

  @ApiProperty({
    type: [EpisodeRequestSourceDto],
    description:
      'For seasons (episode 0) and episodes, in season and episode order',
  })
  sources: EpisodeRequestSourceDto[];

  @ApiProperty({
    type: [FulfilmentStatusDto],
    description:
      'Of the requests of the user that have a file or that are acted on',
  })
  fulfilments: FulfilmentStatusDto[];
}

/**
 * The request of the user for a movie as the movie page reads it: what the
 * user wants, with the rule and the source the request is fulfilled by, and
 * how it is fulfilled
 */
export class MovieRequestsDto {
  @ApiProperty({ type: MediaRequestDto, required: false })
  request?: MediaRequestDto;

  @ApiProperty({ type: MovieRequestRuleDto })
  rule: MovieRequestRuleDto;

  @ApiProperty({ type: RequestSourceDto, required: false })
  source?: RequestSourceDto;

  @ApiProperty({
    type: FulfilmentStatusDto,
    required: false,
    description:
      'Of the request of the user, when it has a file or is acted on',
  })
  fulfilment?: FulfilmentStatusDto;
}

export class UpdateSeriesRequestsDto {
  @ApiProperty({ type: [EpisodeRefDto] })
  episodes: EpisodeRefDto[];

  @ApiProperty({ description: 'Whether the episodes are requested' })
  requested: boolean;

  @ApiProperty({
    required: false,
    description:
      'Pins or unpins the requests of the episodes, the ones they had included. Left out, the requests stay as they are. Only with requested',
  })
  pinned?: boolean;
}

/** Exactly one of: a release from an indexer search, a quality profile, or for an episode or a movie a file of it in the library */
export class SetRequestSourceDto {
  @ApiProperty({
    required: false,
    description: 'Id of a release from an indexer search',
  })
  releaseId?: string;

  @ApiProperty({
    required: false,
    description: 'Id of a file of the episode or the movie in the library',
  })
  mediaFileId?: string;

  @ApiProperty({
    required: false,
    description:
      'Id of a quality profile, which selects a season pack for a season and the release of the episode or the movie for its own',
  })
  qualityProfileId?: string;
}
