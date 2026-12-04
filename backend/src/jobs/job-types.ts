import { Pair, Title } from '../common/common.dto.js';

/**
 * Every job type with its payload. A type names the module that runs it and
 * what it does, like a method of that module. The payload names the resource
 * a job acts on and nothing else, and the dedupe key is the type and the
 * whole payload, so a job that is merged into a queued one loses nothing.
 *
 * The jobs table is also how a module tells the requests module, which is
 * above it, what happened, in the transaction of the change: downloads
 * enqueues `requests.importTorrentItem` for every torrent item that is
 * complete, downloads, the library and users enqueue
 * `requests.sweepRequests` when room may have been made or files are
 * forgotten, and user-data enqueues `requests.reconcileRequests` when a
 * watched flag changed. Inside requests, a change of a request or of its
 * source enqueues `requests.reconcileBinding`.
 */
export interface JobPayloads {
  'downloads.reconcileTorrent': { infoHash: string };
  'requests.reconcileRequests': Pair;
  'requests.reconcileBinding': { requestId: string };
  'requests.importTorrentItem': { infoHash: string; torrentItemId: string };
  'requests.sweepRequests': Record<string, never>;
  'library.scanTitle': Title;
  'library.scanFolder': { folder: string };
  'library.cleanUpTitle': Title;
}

export type JobType = keyof JobPayloads;

export interface JobKeys {
  /** Only one job per key is queued, an enqueue with the key merges into it */
  dedupe: string;
  /** Only one job per key runs at a time */
  lock: string;
}

/** What can run together with what: the lock key is the resource a job acts on */
export const JOB_KEYS: {
  [T in JobType]: (payload: JobPayloads[T]) => JobKeys;
} = {
  'downloads.reconcileTorrent': ({ infoHash }) => ({
    dedupe: `downloads.reconcileTorrent:${infoHash}`,
    lock: `torrent:${infoHash}`,
  }),
  // The rule of a pair is applied once, however many of its episodes
  // became watched
  'requests.reconcileRequests': ({ userId, mediaType, tmdbId }) => ({
    dedupe: `requests.reconcileRequests:${userId}:${mediaType}:${tmdbId}`,
    lock: `pair:${userId}:${mediaType}:${tmdbId}`,
  }),
  'requests.reconcileBinding': ({ requestId }) => ({
    dedupe: `requests.reconcileBinding:${requestId}`,
    lock: `request:${requestId}`,
  }),
  // An import never overlaps a start, stop or release of its torrent
  'requests.importTorrentItem': ({ infoHash, torrentItemId }) => ({
    dedupe: `requests.importTorrentItem:${torrentItemId}`,
    lock: `torrent:${infoHash}`,
  }),
  // Every active request bound to nothing is looked at, and every binding
  // whose request or file is gone: at boot, at night, and whenever room may
  // have been made for a request that was held back
  'requests.sweepRequests': () => ({
    dedupe: 'requests.sweepRequests',
    lock: 'requests',
  }),
  'library.scanTitle': ({ mediaType, tmdbId }) => ({
    dedupe: `library.scanTitle:${mediaType}:${tmdbId}`,
    lock: `title:${mediaType}:${tmdbId}`,
  }),
  'library.scanFolder': ({ folder }) => ({
    dedupe: `library.scanFolder:${folder}`,
    lock: `folder:${folder}`,
  }),
  'library.cleanUpTitle': ({ mediaType, tmdbId }) => ({
    dedupe: `library.cleanUpTitle:${mediaType}:${tmdbId}`,
    lock: `title:${mediaType}:${tmdbId}`,
  }),
};
