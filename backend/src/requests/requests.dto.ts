import { ApiProperty, IntersectionType, PickType } from '@nestjs/swagger';
import { EpisodeRefDto } from '../common/common.dto.js';
import { RequestRule } from './request-rule.entity.js';
import { MediaRequest } from './request.entity.js';
import { RuleEffect } from './rule-effects.js';

export class MediaRequestDto extends MediaRequest {}

export class RequestRuleDto extends PickType(RequestRule, [
  'keepNext',
  'keepWatched',
  'keepWatchedHours',
]) {}

/** The one limit of the rule of a movie: download ahead and keep last watched have no meaning for a single request */
export class MovieRequestRuleDto extends PickType(RequestRule, [
  'keepWatchedHours',
]) {}

/** A release as a user picked it, which downloads gets when a request needs it */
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

/**
 * What a user selected for a movie, a season or an episode: a release, or
 * for a movie or an episode a file in the library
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

/** What a user wants of a series: their requests, with the rule and the sources they are fulfilled by */
export class SeriesIntentDto {
  @ApiProperty({
    type: [MediaRequestDto],
    description: 'In season and episode order',
  })
  requests: MediaRequestDto[];

  @ApiProperty({ type: RequestRuleDto })
  rule: RequestRuleDto;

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
}

/** What a user wants of a movie: their request, with the rule and the source it is fulfilled by */
export class MovieIntentDto {
  @ApiProperty({ type: MediaRequestDto, required: false })
  request?: MediaRequestDto;

  @ApiProperty({ type: MovieRequestRuleDto })
  rule: MovieRequestRuleDto;

  @ApiProperty({ type: RequestSourceDto, required: false })
  source?: RequestSourceDto;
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

/** A release from an indexer search, or for an episode or a movie a file of it in the library */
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
}
