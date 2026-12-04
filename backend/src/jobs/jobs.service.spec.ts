import { RequestContext } from '@mikro-orm/core';
import { MikroORM } from '@mikro-orm/sqlite';
import { Logger } from '@nestjs/common';
import { MediaType } from '../common/common.dto.js';
import mikroOrmConfig from '../mikro-orm.config.js';
import { EventsService } from '../events/events.service.js';
import { Job, JobStatus } from './job.entity.js';
import { JobsService, retryDelay } from './jobs.service.js';

const MINUTE = 60 * 1000;

describe('JobsService', () => {
  let orm: MikroORM;
  let jobs: JobsService;

  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});

  const all = () =>
    orm.em.fork().find(Job, {}, { orderBy: { createdAt: 'asc' } });
  const cleanup = (tmdbId: string) => ({
    mediaType: MediaType.Series,
    tmdbId,
  });

  beforeEach(async () => {
    orm = await MikroORM.init({ ...mikroOrmConfig, dbName: ':memory:' });
    await orm.migrator.up();
    jobs = new JobsService(orm.em, new EventsService());
  });

  afterEach(async () => {
    await jobs.onModuleDestroy();
    await orm.close();
  });

  it('runs a job with its payload in a request context of its own', async () => {
    const contexts: unknown[] = [];
    const run = vi.fn(async () => {
      contexts.push(RequestContext.getEntityManager());
    });
    jobs.define('library.cleanUpTitle', { run });

    await jobs.enqueue(orm.em.fork(), 'library.cleanUpTitle', cleanup('1'));
    await jobs.enqueue(orm.em.fork(), 'library.cleanUpTitle', cleanup('2'));
    await jobs.drain();

    expect(run).toHaveBeenCalledWith(cleanup('1'));
    expect(contexts[0]).toBeDefined();
    expect(contexts[0]).not.toBe(orm.em);
    expect(contexts[1]).not.toBe(contexts[0]);
    expect(await all()).toEqual([]);
  });

  it('refuses a type that is defined twice', () => {
    jobs.define('requests.sweepRequests', { run: async () => {} });

    expect(() =>
      jobs.define('requests.sweepRequests', { run: async () => {} }),
    ).toThrow('defined already');
  });

  it('queues one job per key with the earlier of the run times', async () => {
    const em = orm.em.fork();
    const later = new Date(Date.now() + 10 * MINUTE);
    const sooner = new Date(Date.now() + 5 * MINUTE);

    await jobs.enqueue(em, 'library.cleanUpTitle', cleanup('1'), {
      runAt: later,
    });
    await jobs.enqueue(em, 'library.cleanUpTitle', cleanup('1'), {
      runAt: sooner,
    });
    await jobs.enqueue(em, 'library.cleanUpTitle', cleanup('1'), {
      runAt: later,
    });
    await jobs.enqueue(em, 'library.cleanUpTitle', cleanup('2'));

    expect((await all()).map((job) => [job.dedupeKey, job.runAt])).toEqual([
      ['library.cleanUpTitle:series:1', sooner],
      ['library.cleanUpTitle:series:2', expect.any(Date)],
    ]);
  });

  it('commits and rolls back a job with the transaction of the caller', async () => {
    await orm.em.fork().transactional(async (tx) => {
      await jobs.enqueue(tx, 'library.cleanUpTitle', cleanup('1'));
    });
    await orm.em
      .fork()
      .transactional(async (tx) => {
        await jobs.enqueue(tx, 'library.cleanUpTitle', cleanup('2'));
        throw new Error('rolled back');
      })
      .catch(() => {});

    expect((await all()).map((job) => job.dedupeKey)).toEqual([
      'library.cleanUpTitle:series:1',
    ]);
  });

  it('refuses an entity manager outside the transaction that is running', async () => {
    await orm.em.fork().transactional(async () => {
      expect(() =>
        jobs.enqueue(orm.em.fork(), 'library.cleanUpTitle', cleanup('1')),
      ).toThrow('outside the transaction');
    });
  });

  it('runs what the jobs enqueue, and leaves the jobs that are not due', async () => {
    const ran: string[] = [];
    jobs.define('requests.sweepRequests', {
      run: async () => {
        ran.push('sweep');
        await jobs.enqueue(orm.em, 'library.cleanUpTitle', cleanup('1'));
        await jobs.enqueue(orm.em, 'library.cleanUpTitle', cleanup('2'), {
          runAt: new Date(Date.now() + MINUTE),
        });
      },
    });
    jobs.define('library.cleanUpTitle', {
      run: async ({ tmdbId }) => {
        ran.push(tmdbId);
      },
    });

    await jobs.enqueue(orm.em.fork(), 'requests.sweepRequests', {});
    await jobs.drain();

    expect(ran).toEqual(['sweep', '1']);
    expect((await all()).map((job) => job.dedupeKey)).toEqual([
      'library.cleanUpTitle:series:2',
    ]);
  });

  it('runs one job per lock key and as many of a type as it allows', async () => {
    let running = 0;
    let most = 0;
    const run = async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
    };
    jobs.define('requests.importTorrentItem', { concurrency: 2, run });

    const em = orm.em.fork();
    // Two files of one torrent, then one of each of two others
    for (const [torrentId, fileIndex] of [
      ['a', 0],
      ['a', 1],
      ['b', 0],
      ['c', 0],
    ] as const) {
      await jobs.enqueue(em, 'requests.importTorrentItem', {
        infoHash: torrentId,
        torrentItemId: `${torrentId}-${fileIndex}`,
      });
    }
    await jobs.drain();

    expect(most).toBe(2);
    expect(await all()).toEqual([]);
  });

  it('queues a job that may retry again with a growing delay', async () => {
    jobs.define('downloads.reconcileTorrent', {
      retry: true,
      run: async () => {
        throw new Error('library not mounted');
      },
    });
    await jobs.enqueue(orm.em.fork(), 'downloads.reconcileTorrent', {
      infoHash: 'a',
    });

    const before = Date.now();
    await jobs.drain();

    const [job] = await all();
    expect(job).toMatchObject({
      status: JobStatus.Queued,
      attempts: 1,
      error: 'library not mounted',
    });
    expect(job.runAt.getTime()).toBeGreaterThanOrEqual(before + MINUTE);
    expect(retryDelay(8, 5 * MINUTE)).toBe(5 * MINUTE);
    expect([1, 2, 3, 7, 8].map((attempts) => retryDelay(attempts))).toEqual([
      MINUTE,
      2 * MINUTE,
      4 * MINUTE,
      60 * MINUTE,
      60 * MINUTE,
    ]);
  });

  it('merges a retry into the copy that was enqueued while the job ran', async () => {
    let calls = 0;
    jobs.define('downloads.reconcileTorrent', {
      retry: true,
      run: async (payload) => {
        calls++;
        if (calls > 1) return;

        await jobs.enqueue(orm.em, 'downloads.reconcileTorrent', payload);
        throw new Error('failed once');
      },
    });
    await jobs.enqueue(orm.em.fork(), 'downloads.reconcileTorrent', {
      infoHash: 'a',
    });

    await jobs.drain();

    // The copy kept its run time, ran at once and succeeded
    expect(calls).toBe(2);
    expect(await all()).toEqual([]);
  });

  it('fails a job that may not retry, and keeps the newest failure of a key', async () => {
    let fail = true;
    jobs.define('library.cleanUpTitle', {
      run: async () => {
        if (fail) throw new Error('unlink failed');
      },
    });
    const em = orm.em.fork();

    await jobs.enqueue(em, 'library.cleanUpTitle', cleanup('1'));
    await jobs.drain();
    await jobs.enqueue(em, 'library.cleanUpTitle', cleanup('1'));
    await jobs.drain();

    expect(await all()).toMatchObject([
      { status: JobStatus.Failed, error: 'unlink failed', attempts: 1 },
    ]);

    // A success clears the failure of its key
    fail = false;
    await jobs.enqueue(em, 'library.cleanUpTitle', cleanup('1'));
    await jobs.drain();
    expect(await all()).toEqual([]);
  });

  it('claims nothing of a paused type until it is resumed', async () => {
    const run = vi.fn(async () => {});
    jobs.define('requests.sweepRequests', { run });
    await jobs.enqueue(orm.em.fork(), 'requests.sweepRequests', {});

    const resume = jobs.pause('requests.sweepRequests');
    await jobs.drain();
    expect(run).not.toHaveBeenCalled();

    resume();
    await jobs.drain();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('fails the jobs that a restart interrupted', async () => {
    await orm.em.fork().insert(Job, {
      ...new Job(),
      type: 'requests.sweepRequests',
      dedupeKey: 'requests.sweepRequests',
      lockKey: 'requests',
      status: JobStatus.Running,
    });

    await jobs.start();

    expect(await all()).toMatchObject([
      { status: JobStatus.Failed, error: 'Interrupted by a restart' },
    ]);
  });

  it('keeps only the interrupted failure of a key at a restart', async () => {
    jobs.define('library.cleanUpTitle', {
      run: async () => {
        throw new Error('unlink failed');
      },
    });
    await jobs.enqueue(orm.em.fork(), 'library.cleanUpTitle', cleanup('1'));
    await jobs.drain();
    await orm.em.fork().insert(Job, {
      ...new Job(),
      type: 'library.cleanUpTitle',
      dedupeKey: 'library.cleanUpTitle:series:1',
      lockKey: 'title:series:1',
      status: JobStatus.Running,
    });

    await jobs.start();

    expect(await all()).toMatchObject([
      { status: JobStatus.Failed, error: 'Interrupted by a restart' },
    ]);
  });

  it('fails a job that rejects with something that is not an error', async () => {
    jobs.define('downloads.reconcileTorrent', {
      retry: true,
      run: () => Promise.reject(undefined),
    });
    await jobs.enqueue(orm.em.fork(), 'downloads.reconcileTorrent', {
      infoHash: 'a',
    });

    await jobs.drain();

    expect(await all()).toMatchObject([
      { status: JobStatus.Queued, error: 'undefined', attempts: 1 },
    ]);
  });

  it('fails the queued jobs of a type that does not wait across a restart', async () => {
    const cleaned = vi.fn(async () => {});
    let reconciled: () => void;
    const reconcile = new Promise<void>((resolve) => (reconciled = resolve));
    jobs.define('library.cleanUpTitle', {
      dropAtRestart: true,
      run: cleaned,
    });
    jobs.define('downloads.reconcileTorrent', {
      run: async () => reconciled(),
    });
    const em = orm.em.fork();
    await jobs.enqueue(em, 'library.cleanUpTitle', cleanup('1'));
    await jobs.enqueue(em, 'downloads.reconcileTorrent', { infoHash: 'a' });

    await jobs.start();
    await reconcile;

    expect(cleaned).not.toHaveBeenCalled();
    expect(
      (await all()).filter((job) => job.type === 'library.cleanUpTitle'),
    ).toMatchObject([{ status: JobStatus.Failed }]);
  });

  it('runs jobs from the loop once started', async () => {
    const ran = new Promise<void>((resolve) =>
      jobs.define('requests.sweepRequests', { run: async () => resolve() }),
    );

    await jobs.start();
    await jobs.enqueue(orm.em.fork(), 'requests.sweepRequests', {});

    await ran;
  });

  describe('for an admin', () => {
    const failed = async () => {
      jobs.define('library.cleanUpTitle', {
        run: async () => {
          throw new Error('unlink failed');
        },
      });
      await jobs.enqueue(orm.em.fork(), 'library.cleanUpTitle', cleanup('1'));
      await jobs.drain();

      return (await all())[0];
    };

    it('queues a failed job again', async () => {
      const job = await failed();

      await orm.em.fork().transactional(() => jobs.retry(job.id));

      expect(await all()).toMatchObject([
        { id: job.id, status: JobStatus.Queued },
      ]);
    });

    it('drops a failed job when its key is queued already', async () => {
      const job = await failed();
      await jobs.enqueue(orm.em.fork(), 'library.cleanUpTitle', cleanup('1'));

      await orm.em.fork().transactional(() => jobs.retry(job.id));

      expect(await all()).toMatchObject([{ status: JobStatus.Queued }]);
      expect((await all())[0].id).not.toBe(job.id);
    });

    it('deletes only a failed job', async () => {
      const job = await failed();
      await orm.em.fork().transactional(() => jobs.delete(job.id));
      expect(await all()).toEqual([]);

      await jobs.enqueue(orm.em.fork(), 'library.cleanUpTitle', cleanup('1'));
      const [queued] = await all();
      await expect(
        orm.em.fork().transactional(() => jobs.delete(queued.id)),
      ).rejects.toThrow('Only a failed job');
    });
  });
});
