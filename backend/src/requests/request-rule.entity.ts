import {
  Entity,
  ManyToOne,
  PrimaryKey,
  Property,
  Unique,
} from '@mikro-orm/decorators/legacy';
import { ApiProperty } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { MediaType } from '../common/common.dto.js';
import { User } from '../users/user.entity.js';

/**
 * What a user wants done with their requests of a title as they watch it:
 * which are made for them and which are deleted, counted in episodes from
 * the next episode (`getRuleEffects`). A limit that is null does not apply.
 * The rule of a movie has only keepWatchedHours. Where the requests get
 * their files is their sources (`RequestSource`).
 */
@Entity()
@Unique({ properties: ['userId', 'mediaType', 'tmdbId'] })
export class RequestRule {
  @PrimaryKey({ type: 'uuid' })
  id: string = randomUUID();

  @ManyToOne(() => User, {
    mapToPk: true,
    fieldName: 'user_id',
    deleteRule: 'cascade',
  })
  userId: string;

  @Property({ type: 'string', default: MediaType.Series })
  mediaType: MediaType = MediaType.Series;

  @Property()
  tmdbId: string;

  @ApiProperty({
    type: 'number',
    nullable: true,
    description:
      'Download ahead: how many episodes from the next episode on get a request, when they are unwatched and have a source',
  })
  @Property({ type: 'integer', nullable: true })
  keepNext: number | null = null;

  @ApiProperty({
    type: 'number',
    nullable: true,
    description:
      'How many episodes before the next episode keep their requests; the requests before them are deleted',
  })
  @Property({ type: 'integer', nullable: true })
  keepWatched: number | null = null;

  @ApiProperty({
    type: 'number',
    nullable: true,
    description:
      'For how many hours after its episode was watched a request is kept. With keepWatched, either one keeps it',
  })
  @Property({ type: 'integer', nullable: true })
  keepWatchedHours: number | null = null;
}
