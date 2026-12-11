import { MikroOrmModule } from '@mikro-orm/nestjs';
import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MetadataModule } from '../metadata/metadata.module.js';
import { ServerLogModule } from '../server-log/server-log.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { DeletionService } from './deletion.service.js';
import { ImportService } from './import.service.js';
import { LibraryEntriesService } from './library-entries.service.js';
import { LibraryController } from './library.controller.js';
import { LibraryService } from './library.service.js';
import { MediaFile } from './media-file.entity.js';
import { PlaybackService } from './playback.service.js';
import { ScanService } from './scan.service.js';

@Module({
  imports: [
    MikroOrmModule.forFeature([MediaFile]),
    SettingsModule,
    MetadataModule,
    ServerLogModule,
    JobsModule,
    EventsModule,
  ],
  controllers: [LibraryController],
  providers: [
    LibraryService,
    LibraryEntriesService,
    ScanService,
    PlaybackService,
    ImportService,
    DeletionService,
  ],
  exports: [
    LibraryService,
    LibraryEntriesService,
    ScanService,
    PlaybackService,
    ImportService,
    DeletionService,
  ],
})
export class LibraryModule {}
