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
 * A user's wish for a movie or an episode on disk, made by the user or by
 * the download ahead of their rule. The row says what the user wants; how
 * it is fulfilled is the library's business.
 */
@Entity({ tableName: 'request' })
@Unique({
  properties: ['userId', 'mediaType', 'tmdbId', 'season', 'episode'],
})
export class MediaRequest {
  @ApiProperty({ type: 'string' })
  @PrimaryKey({ type: 'uuid' })
  id: string = randomUUID();

  @ApiProperty({ type: 'string' })
  @ManyToOne(() => User, {
    mapToPk: true,
    fieldName: 'user_id',
    deleteRule: 'cascade',
  })
  userId: string;

  @ApiProperty({ type: 'string' })
  @Property()
  tmdbId: string;

  @ApiProperty({ enum: MediaType })
  @Property({ type: 'string' })
  mediaType: MediaType;

  @ApiProperty({ type: 'number', description: '0 for movies' })
  @Property({ default: 0 })
  season: number = 0;

  @ApiProperty({ type: 'number', description: '0 for movies' })
  @Property({ default: 0 })
  episode: number = 0;

  /** Every request is approved when it is created: there is no approval, the gate stays for now */
  @ApiProperty({ type: 'boolean' })
  @Property({ default: false })
  approved: boolean = false;

  /** The keep settings of the rule of its user do not delete a pinned request once it is watched */
  @ApiProperty({ type: 'boolean' })
  @Property({ default: false })
  pinned: boolean = false;

  @ApiProperty({ type: 'string' })
  @Property()
  createdAt: Date = new Date();

  /** Set by the statements that update the row */
  @ApiProperty({ type: 'string' })
  @Property()
  updatedAt: Date = new Date();
}
