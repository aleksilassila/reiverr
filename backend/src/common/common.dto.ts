import { Type } from '@nestjs/common';
import {
  ApiProperty,
  IntersectionType,
  OmitType,
  PartialType,
  PickType,
} from '@nestjs/swagger';

export const PickAndPartial = <T, K extends keyof T>(
  clazz: Type<T>,
  pick: K[] = [],
  partial: K[] = [],
) =>
  IntersectionType(
    OmitType(PickType(clazz, pick), partial),
    PickType(PartialType(clazz), partial),
  );

export class PaginatedResponseDto<T> {
  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  itemsPerPage: number;

  // @ApiProperty()
  items: T[];
}

export class PaginationDto {
  @ApiProperty()
  page: number;

  @ApiProperty()
  itemsPerPage: number;
}

export class SuccessResponseDto {
  @ApiProperty()
  success: boolean;
}

export class EpisodeRefDto {
  @ApiProperty()
  season: number;

  @ApiProperty()
  episode: number;
}

export const toEpisodeKey = ({ season, episode }: EpisodeRefDto) =>
  `${season}/${episode}`;

export class ErrorResponseDto {
  @ApiProperty()
  statusCode: number;

  @ApiProperty()
  message: string;

  @ApiProperty({ required: false })
  error?: string;
}

export enum MediaType {
  Movie = 'movie',
  Series = 'series',
}

/** A movie or a series, as TMDB knows it */
export interface Title {
  mediaType: MediaType;
  tmdbId: string;
}

/** The title of a row without its other fields, for data that is sent as it is, as that of a client event */
export const titleOf = ({ mediaType, tmdbId }: Title): Title => ({
  mediaType,
  tmdbId,
});

/** A user and a title, which the rules and the title states are kept per */
export interface Pair extends Title {
  userId: string;
}

/** The pair of a row without its other fields, as a request's or a source's */
export const pairOf = ({ userId, mediaType, tmdbId }: Pair): Pair => ({
  userId,
  mediaType,
  tmdbId,
});

export const pairKey = ({ userId, mediaType, tmdbId }: Pair) =>
  `${userId}/${mediaType}/${tmdbId}`;

export const uniquePairs = (pairs: Pair[]): Pair[] => [
  ...new Map(pairs.map((pair) => [pairKey(pair), pairOf(pair)])).values(),
];

/**
 * A season (episode 0), an episode or a movie (season and episode 0) of a
 * title: what a source, a quality profile release or a release search is
 * for, and what a file in the library is of
 */
export interface Target extends Title {
  season: number;
  episode: number;
}

/** The target of a row without its other fields, as a request's or a source's */
export const targetOf = ({
  mediaType,
  tmdbId,
  season,
  episode,
}: Target): Target => ({ mediaType, tmdbId, season, episode });

export const targetKey = ({ mediaType, tmdbId, season, episode }: Target) =>
  `${mediaType}/${tmdbId}/${season}/${episode}`;

/** A target with the quality profile that selects its release: the key of a quality profile release */
export interface QualityProfileTarget extends Target {
  qualityProfileId: string;
}

/**
 * The quality profile target of a row without its other fields, as a
 * quality profile release's or a quality profile source's, whose column is
 * nullable
 */
export const qualityProfileTargetOf = ({
  qualityProfileId,
  mediaType,
  tmdbId,
  season,
  episode,
}: Target & { qualityProfileId?: string }): QualityProfileTarget => ({
  qualityProfileId,
  mediaType,
  tmdbId,
  season,
  episode,
});

/** A target with the user who selects its source */
export interface SelectionTarget extends Pair, Target {}

export enum OrderDirection {
  Asc = 'asc',
  Desc = 'desc',
}

/** The initials a list of titles is filtered by: a letter, or '#' for a name that starts with none */
export const LETTERS = [
  '#',
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
  'L',
  'M',
  'N',
  'O',
  'P',
  'Q',
  'R',
  'S',
  'T',
  'U',
  'V',
  'W',
  'X',
  'Y',
  'Z',
] as const;
export type Letter = (typeof LETTERS)[number];

/** The letter a name is listed under: its first character in upper case, '#' when that is no letter (as the catalogue's SQL filter) */
export function initialOf(name: string): Letter {
  const initial = name.charAt(0).toUpperCase();
  return /^[A-Z]$/.test(initial) ? (initial as Letter) : '#';
}
