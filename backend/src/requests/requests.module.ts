import { MikroOrmModule } from '@mikro-orm/nestjs';
import { Module } from '@nestjs/common';
import { DownloadsModule } from '../downloads/downloads.module.js';
import { EventsModule } from '../events/events.module.js';
import { IndexersModule } from '../indexers/indexers.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { LibraryModule } from '../library/library.module.js';
import { MetadataModule } from '../metadata/metadata.module.js';
import { ServerLogModule } from '../server-log/server-log.module.js';
import { UsersModule } from '../users/users.module.js';
import { FulfilmentService } from './fulfilment.service.js';
import { QualityProfileRelease } from './quality-profile-release.entity.js';
import { ReleaseSelectionController } from './release-selection.controller.js';
import { ReleaseSelectionService } from './release-selection.service.js';
import { RequestBinding } from './request-binding.entity.js';
import { RequestRule } from './request-rule.entity.js';
import { RequestSource } from './request-source.entity.js';
import { RequestSourcesService } from './request-sources.service.js';
import { RequestStatusController } from './request-status.controller.js';
import { MediaRequest } from './request.entity.js';
import { RequestsController } from './requests.controller.js';
import { RequestsService } from './requests.service.js';
import { StatusService } from './status.service.js';
import { StorageService } from './storage.service.js';
import { UserStorageController } from './user-storage.controller.js';

/**
 * The root of the modules it imports: it calls indexers, downloads, the
 * library and users, and none of them imports it. They tell it what
 * happened through the `requests.*` jobs.
 *
 * Three parts inside, one way. The intent is what users want:
 * `RequestsService`, `RequestSourcesService` and their rows. The release
 * selection selects the releases of the sources that are quality profiles:
 * `ReleaseSelectionService` and the quality profile releases. The
 * fulfilment is what the server does about a request whose source is
 * resolved: `FulfilmentService`, `StorageService`, `StatusService` and the
 * bindings. The two read the intent, never the reverse: the intent tells
 * them through `requests.selectRelease` and `requests.reconcileBinding`,
 * and the fulfilment does not learn of quality profiles.
 */
@Module({
  imports: [
    MikroOrmModule.forFeature([
      MediaRequest,
      RequestRule,
      RequestSource,
      QualityProfileRelease,
      RequestBinding,
    ]),
    MetadataModule,
    IndexersModule,
    DownloadsModule,
    LibraryModule,
    UsersModule,
    ServerLogModule,
    JobsModule,
    EventsModule,
  ],
  controllers: [
    RequestsController,
    ReleaseSelectionController,
    RequestStatusController,
    UserStorageController,
  ],
  providers: [
    RequestsService,
    RequestSourcesService,
    ReleaseSelectionService,
    FulfilmentService,
    StorageService,
    StatusService,
  ],
  exports: [RequestsService, ReleaseSelectionService, FulfilmentService],
})
export class RequestsModule {}
