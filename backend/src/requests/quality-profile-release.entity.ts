import {
  Entity,
  PrimaryKey,
  Property,
  Unique,
} from '@mikro-orm/decorators/legacy';
import { randomUUID } from 'node:crypto';
import { MediaType } from '../common/common.dto.js';

/**
 * What a quality profile selected for a target: a season (episode 0, its
 * season pack), an episode or a movie (season and episode 0), keyed as the
 * source rows are. The row is the server's, shared by every user whose
 * source is the quality profile for the target, and made by the first
 * search for it. It has the release once one is selected, as it was
 * selected, with its magnet link or the fetched .torrent file; until then
 * the requests that resolve through it wait.
 */
@Entity({ tableName: 'quality_profile_release' })
@Unique({
  properties: ['qualityProfileId', 'mediaType', 'tmdbId', 'season', 'episode'],
})
export class QualityProfileRelease {
  @PrimaryKey({ type: 'uuid' })
  id: string = randomUUID();

  /** A setting of indexers, which nothing here cascades from */
  @Property()
  qualityProfileId: string;

  @Property({ type: 'string' })
  mediaType: MediaType;

  @Property()
  tmdbId: string;

  @Property()
  season: number;

  @Property()
  episode: number;

  /** The selected release, all null while there is none */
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

  /** The last search of the indexers for the target */
  @Property({ nullable: true })
  searchedAt?: Date;

  /** While nothing is selected: an accepted release is out, and a better one is waited for until then */
  @Property({ nullable: true })
  waitUntil?: Date;

  /** The releases that users skipped, which are not selected again */
  @Property({ type: 'json' })
  rejectedInfoHashes: string[] = [];

  @Property()
  createdAt: Date = new Date();
}
