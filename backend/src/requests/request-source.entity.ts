import {
  Entity,
  ManyToOne,
  PrimaryKey,
  Property,
  Unique,
} from '@mikro-orm/decorators/legacy';
import { randomUUID } from 'node:crypto';
import { MediaType } from '../common/common.dto.js';
import { User } from '../users/user.entity.js';

export type RequestSourceKind = 'torrent' | 'file' | 'quality-profile';

/**
 * Where the requests of a user for a season (episode 0), an episode or a
 * movie (season and episode 0) get their files: the release the user
 * picked, kept with its magnet link or the fetched .torrent file so that
 * it can be downloaded long after the search result has expired, a file in
 * the library, or a quality profile, which has the server select the
 * release (`QualityProfileRelease`): a season pack for a season, the
 * release of the episode or the movie for its own. An episode's own source
 * wins over its season's.
 */
@Entity({ tableName: 'request_source' })
@Unique({ properties: ['userId', 'mediaType', 'tmdbId', 'season', 'episode'] })
export class RequestSource {
  @PrimaryKey({ type: 'uuid' })
  id: string = randomUUID();

  @ManyToOne(() => User, {
    mapToPk: true,
    fieldName: 'user_id',
    deleteRule: 'cascade',
  })
  userId: string;

  @Property({ type: 'string' })
  mediaType: MediaType;

  @Property()
  tmdbId: string;

  @Property()
  season: number;

  @Property()
  episode: number;

  @Property({ type: 'string' })
  kind: RequestSourceKind;

  /** A quality profile source: the quality profile, a setting of indexers that nothing here cascades from */
  @Property({ nullable: true })
  qualityProfileId?: string;

  /** A file source: the file in the library */
  @Property({ nullable: true })
  mediaFileId?: string;

  /** A torrent source: the release as it was picked */
  @Property({ nullable: true })
  infoHash?: string;

  @Property({ nullable: true })
  title?: string;

  @Property({ nullable: true })
  indexer?: string;

  /** Bytes */
  @Property({ type: 'integer', nullable: true })
  size?: number;

  @Property({ type: 'text', nullable: true })
  magnetUrl?: string;

  @Property({ type: 'blob', nullable: true, lazy: true })
  torrentFile?: Buffer;

  @Property()
  createdAt: Date = new Date();
}
