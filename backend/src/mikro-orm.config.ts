import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { Migrator } from '@mikro-orm/migrations';
import { defineConfig } from '@mikro-orm/sqlite';
import { DEV } from './consts.js';
import { TorrentItem } from './downloads/torrent-item.entity.js';
import { Torrent } from './downloads/torrent.entity.js';
import { Job } from './jobs/job.entity.js';
import { MediaFile } from './library/media-file.entity.js';
import { LogEntry } from './server-log/log-entry.entity.js';
import { QualityProfileRelease } from './requests/quality-profile-release.entity.js';
import { RequestBinding } from './requests/request-binding.entity.js';
import { RequestSource } from './requests/request-source.entity.js';
import { RequestRule } from './requests/request-rule.entity.js';
import { MediaRequest } from './requests/request.entity.js';
import { MovieMetadata, SeriesMetadata } from './metadata/metadata.entity.js';
import { Settings } from './settings/settings.entity.js';
import { TitleState } from './user-data/title-state.entity.js';
import { PlayState } from './user-data/play-state.entity.js';
import { User } from './users/user.entity.js';

export default defineConfig({
  dbName: `./config/reiverr${DEV ? '.dev' : ''}.sqlite`,
  // Every query with its parameters, in development only (the tests run as 'test')
  debug: DEV ? ['query', 'query-params'] : false,
  entities: [
    Job,
    TitleState,
    LogEntry,
    MediaFile,
    MediaRequest,
    MovieMetadata,
    PlayState,
    QualityProfileRelease,
    RequestBinding,
    RequestRule,
    RequestSource,
    SeriesMetadata,
    Settings,
    Torrent,
    TorrentItem,
    User,
  ],
  metadataProvider: ReflectMetadataProvider,
  // A read returns plain rows that nothing tracks, and the writes are
  // statements. A flow that loads an entity, changes it and flushes asks
  // for a managed one with `disableIdentityMap: false`, as the play state
  // updates do.
  disableIdentityMap: true,
  extensions: [Migrator],
  migrations: {
    path: './dist/src/migrations',
    pathTs: './src/migrations',
    snapshotName: '.snapshot-reiverr',
    snapshotOnMigrate: false,
  },
});
