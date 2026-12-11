import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module.js';
import { MetadataModule } from '../metadata/metadata.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { IndexersController } from './indexers.controller.js';
import { IndexersService } from './indexers.service.js';
import { QualityProfilesService } from './quality-profiles.service.js';

@Module({
  imports: [SettingsModule, MetadataModule, JobsModule],
  controllers: [IndexersController],
  providers: [IndexersService, QualityProfilesService],
  exports: [IndexersService, QualityProfilesService],
})
export class IndexersModule {}
