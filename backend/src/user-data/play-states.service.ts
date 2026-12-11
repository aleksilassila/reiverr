import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityManager, EntityRepository } from '@mikro-orm/sqlite';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { MediaType, Pair } from '../common/common.dto.js';
import { Transaction, transactional } from '../common/transaction.utils.js';
import { JobsService } from '../jobs/jobs.service.js';
import { UpdatePlayStateDto } from './user-data.dto.js';
import { PlayState } from './play-state.entity.js';
import { TitleStateService } from './title-state.service.js';

@Injectable()
export class PlayStatesService {
  constructor(
    @InjectRepository(PlayState)
    private readonly playStateRepository: EntityRepository<PlayState>,
    private readonly em: EntityManager,
    private readonly jobs: JobsService,
    private readonly titleStateService: TitleStateService,
  ) {}

  /** The play states of a user for a title, read with the caller's entity manager */
  findPlayStates(
    em: EntityManager,
    { userId, mediaType, tmdbId }: Pair,
  ): Promise<PlayState[]> {
    return em.find(PlayState, { userId, mediaType, tmdbId });
  }

  async findMoviePlayState(userId: string, tmdbId: string) {
    return this.playStateRepository.findOne({
      userId,
      tmdbId,
      mediaType: MediaType.Movie,
    });
  }

  async findSeriesPlayStates(
    userId: string,
    tmdbId: string,
    season?: number,
    episode?: number,
  ): Promise<PlayState[]> {
    const playStates =
      (await this.playStateRepository.find({
        userId,
        tmdbId,
        mediaType: MediaType.Series,
        ...(season ? { season } : {}),
        ...(episode ? { episode } : {}),
      })) ?? [];

    playStates.sort((a, b) => {
      if (a.season !== b.season) {
        return a.season - b.season;
      }

      return a.episode - b.episode;
    });

    return playStates;
  }

  async findEpisodePlayState(
    userId: string,
    tmdbId: string,
    season: number,
    episode: number,
  ): Promise<PlayState | undefined> {
    return this.playStateRepository.findOne({
      userId,
      tmdbId,
      mediaType: MediaType.Series,
      season,
      episode,
    });
  }

  private async getOrCreatePlayState(
    tx: Transaction,
    userId: string,
    tmdbId: string,
    options: {
      season?: number;
      episode?: number;
      mediaType: MediaType;
    },
  ): Promise<PlayState> {
    const key = {
      userId,
      tmdbId,
      mediaType: options.mediaType,
      season: options.season ?? 0,
      episode: options.episode ?? 0,
    };

    // Two first reports for the same media, from the player and another
    // device, both create it
    await tx
      .createQueryBuilder(PlayState)
      .insert({
        id: randomUUID(),
        ...key,
        watched: false,
        progress: 0,
        lastPlayedAt: new Date(),
      })
      .onConflict(['userId', 'mediaType', 'tmdbId', 'season', 'episode'])
      .ignore()
      .execute();

    // Managed: the callers change it and flush
    return tx.findOneOrFail(PlayState, key, { disableIdentityMap: false });
  }

  async updateOrCreateMoviePlayState(
    userId: string,
    tmdbId: string,
    playState: UpdatePlayStateDto,
  ) {
    return transactional(this.em, async (tx) => {
      const state = await this.getOrCreatePlayState(tx, userId, tmdbId, {
        mediaType: MediaType.Movie,
      });
      const changed = applyUpdate(state, playState);

      await tx.flush();
      await this.played(tx, userId, tmdbId, MediaType.Movie);
      if (changed) {
        await this.watchStatusChanged(tx, userId, MediaType.Movie, tmdbId);
      }

      return state;
    });
  }

  async updateOrCreateEpisodePlayState(
    userId: string,
    tmdbId: string,
    season: number,
    episode: number,
    playState: UpdatePlayStateDto,
  ) {
    return transactional(this.em, async (tx) => {
      const state = await this.getOrCreatePlayState(tx, userId, tmdbId, {
        season,
        episode,
        mediaType: MediaType.Series,
      });
      const changed = applyUpdate(state, playState);

      await tx.flush();
      await this.played(tx, userId, tmdbId, MediaType.Series);
      if (changed) {
        await this.watchStatusChanged(tx, userId, MediaType.Series, tmdbId);
      }

      return state;
    });
  }

  deleteMoviePlayState(userId: string, tmdbId: string) {
    return this.deletePlayState({
      userId,
      tmdbId,
      mediaType: MediaType.Movie,
      season: 0,
      episode: 0,
    });
  }

  async deleteEpisodePlayState(
    userId: string,
    tmdbId: string,
    season: number,
    episode: number,
  ) {
    return this.deletePlayState({
      userId,
      tmdbId,
      mediaType: MediaType.Series,
      season,
      episode,
    });
  }

  /**
   * Deletes the play state of a movie or an episode, read in the
   * transaction that deletes it, so that whether it was watched is what
   * says that the watch status changed. The deleted play state, if there
   * was one
   */
  private deletePlayState(
    key: Pick<
      PlayState,
      'userId' | 'tmdbId' | 'mediaType' | 'season' | 'episode'
    >,
  ): Promise<PlayState | undefined> {
    return transactional(this.em, async (tx) => {
      const state = await tx.findOne(PlayState, key);
      if (!state) return undefined;

      await tx.nativeDelete(PlayState, { id: state.id });
      if (state.watched) {
        await this.watchStatusChanged(
          tx,
          key.userId,
          key.mediaType,
          key.tmdbId,
        );
      }

      return state;
    });
  }

  async updateOrCreateSeriesPlayStates(
    userId: string,
    tmdbId: string,
    playStates: UpdatePlayStateDto[],
  ) {
    return transactional(this.em, async (tx) => {
      let changed = false;
      // One at a time, because they share the entity manager
      const states: PlayState[] = [];
      for (const updatedState of playStates) {
        const state = await this.getOrCreatePlayState(tx, userId, tmdbId, {
          season: updatedState.season,
          episode: updatedState.episode,
          mediaType: MediaType.Series,
        });
        if (applyUpdate(state, updatedState)) changed = true;
        states.push(state);
      }

      await tx.flush();
      if (changed) {
        await this.watchStatusChanged(tx, userId, MediaType.Series, tmdbId);
      }

      return states;
    });
  }

  private played(
    tx: Transaction,
    userId: string,
    tmdbId: string,
    mediaType: MediaType,
  ) {
    return this.titleStateService.played(
      tx,
      { userId, mediaType, tmdbId },
      new Date(),
    );
  }

  /**
   * What the user would watch next of the title changes with it, and what
   * the rule of the user makes of their requests of the title, which the
   * requests module is told by a job in the same transaction
   */
  private async watchStatusChanged(
    tx: Transaction,
    userId: string,
    mediaType: MediaType,
    tmdbId: string,
  ) {
    await this.jobs.enqueue(tx, 'requests.reconcileRequests', {
      userId,
      mediaType,
      tmdbId,
    });
    await this.titleStateService.stamp(tx, { userId, mediaType, tmdbId });
  }
}

/** Applies an update and tells whether it changed whether the media is watched */
function applyUpdate(state: PlayState, update: UpdatePlayStateDto): boolean {
  const wasWatched = state.watched;

  if (update.progress !== undefined) state.progress = update.progress;
  if (update.watched !== undefined && update.watched !== state.watched) {
    state.watched = update.watched;
    state.watchedAt = update.watched ? new Date() : null;
  }

  return state.watched !== wasWatched;
}
