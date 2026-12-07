import { RequestContext } from '@mikro-orm/core';
import { EntityManager } from '@mikro-orm/sqlite';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DownloadsService } from './downloads/downloads.service.js';
import { EventsService } from './events/events.service.js';
import { JobsService } from './jobs/jobs.service.js';
import { DeletionService } from './library/deletion.service.js';
import { ScanService } from './library/scan.service.js';
import { ReleaseSelectionService } from './requests/release-selection.service.js';
import { RequestsService } from './requests/requests.service.js';
import { ServerLogService } from './server-log/server-log.service.js';
import { TitleStateService } from './user-data/title-state.service.js';

/**
 * The upkeep of the server in one place: what runs at boot, every night and
 * every 15 minutes, in the order it runs. The work itself is the modules'.
 * Every step is a unit of work, as a request or a job is one: it runs in a
 * request context of its own, which the entity manager of the services
 * resolves to, and the clients are told what it changed when it is done.
 */
@Injectable()
export class AppService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AppService.name);

  constructor(
    private readonly em: EntityManager,
    private readonly jobs: JobsService,
    private readonly titleStates: TitleStateService,
    private readonly requests: RequestsService,
    private readonly releaseSelection: ReleaseSelectionService,
    private readonly deletion: DeletionService,
    private readonly scan: ScanService,
    private readonly serverLog: ServerLogService,
    private readonly downloads: DownloadsService,
    private readonly events: EventsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // The requests can be behind after a restart or a migration
    await this.unit(() => this.requests.reconcileAllRequests());
    // A change that was made while the server was down has no job
    await this.unit(() => this.enqueueRequestsSweep());
    // What waits for a quality profile to select a release is searched for again
    await this.unit(() => this.releaseSelection.selectWaitingReleases());
    // Engine handles live in memory, so every torrent decides again
    await this.unit(() => this.downloads.enqueueEveryTorrent());
    // Not awaited: the documents are refreshed on the way, which takes a while
    this.unit(() => this.titleStates.stampAll()).catch((e) =>
      this.logger.error(`Failed to stamp the next episodes: ${e.message}`),
    );
  }

  /** Before the cleanup hour: the requests this deletes let go of their files by then, so the files go tonight */
  @Cron('50 3 * * *')
  preNightly(): Promise<void> {
    return this.runSteps({
      // With the documents refreshed first: an episode TMDB added is stamped and requested tonight
      'reconcile requests': () =>
        this.requests.reconcileAllRequests({ refresh: true }),
      'requests sweep': () => this.enqueueRequestsSweep(),
    });
  }

  @Cron('0 4 * * *')
  nightly(): Promise<void> {
    return this.runSteps({
      cleanup: () => this.deletion.onCleanupHour(),
      scans: () => this.scan.scanNightly(),
      'purge jobs': () => this.jobs.purge(),
      'purge server log': () => this.serverLog.purge(),
      'purge torrents': () => this.downloads.purgeTorrents(),
      // The nightly search for what the quality profiles have not selected yet
      'select waiting releases': () =>
        this.releaseSelection.selectWaitingReleases(),
      // Last: the documents are refreshed on the way, which takes a while
      'stamp next episodes': () => this.titleStates.stampAll(),
    });
  }

  /** A release that appears in the feed of an indexer is searched for within the quarter, where the nightly search would find it the next night */
  @Cron('*/15 * * * *')
  quarterHourly(): Promise<void> {
    return this.runSteps({
      'sync feeds': () => this.releaseSelection.syncFeeds(),
    });
  }

  private enqueueRequestsSweep(): Promise<void> {
    return this.jobs.enqueue(this.em, 'requests.sweepRequests', {});
  }

  private unit<T>(work: () => Promise<T>): Promise<T> {
    return RequestContext.create(this.em, () => this.events.run(work));
  }

  /** One after the other: a step that fails is logged and does not stop the rest */
  private async runSteps(
    steps: Record<string, () => Promise<unknown>>,
  ): Promise<void> {
    for (const [name, run] of Object.entries(steps)) {
      try {
        await this.unit(run);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`Upkeep step "${name}" failed: ${message}`);
      }
    }
  }
}
