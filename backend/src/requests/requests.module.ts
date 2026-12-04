import { MikroOrmModule } from '@mikro-orm/nestjs';
import { Module } from '@nestjs/common';
import { DownloadsModule } from '../downloads/downloads.module.js';
import { EventsModule } from '../events/events.module.js';
import { IndexersModule } from '../indexers/indexers.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { LibraryModule } from '../library/library.module.js';
import { MetadataModule } from '../metadata/metadata.module.js';
import { UsersModule } from '../users/users.module.js';
import { FulfilmentService } from './fulfilment.service.js';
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
 * Two layers inside. The intent is what users want: `RequestsService`,
 * `RequestSourcesService` and their rows. The fulfilment is what the
 * server does about it: `FulfilmentService`, `StorageService`,
 * `StatusService` and the bindings. The fulfilment reads the intent, never
 * the reverse: the intent tells it through `requests.reconcileBinding`.
 */
@Module({
  imports: [
    MikroOrmModule.forFeature([
      MediaRequest,
      RequestRule,
      RequestSource,
      RequestBinding,
    ]),
    MetadataModule,
    IndexersModule,
    DownloadsModule,
    LibraryModule,
    UsersModule,
    JobsModule,
    EventsModule,
  ],
  controllers: [
    RequestsController,
    RequestStatusController,
    UserStorageController,
  ],
  providers: [
    RequestsService,
    RequestSourcesService,
    FulfilmentService,
    StorageService,
    StatusService,
  ],
  exports: [RequestsService, FulfilmentService],
})
export class RequestsModule {}
