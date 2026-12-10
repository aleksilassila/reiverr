import { EntityManager } from '@mikro-orm/sqlite';
import { Injectable } from '@nestjs/common';
import { LibraryService } from '../library/library.service.js';
import { UsersService } from '../users/users.service.js';
import { StorageUsageDto } from './fulfilment.dto.js';
import type { MediaRequest } from './request.entity.js';

/**
 * What the requests of users take, against the quotas of the users. The
 * fulfilment asks before it gives a request a file or a download; nothing
 * is taken back for being over. Whether a disk is full is the library's to
 * say.
 */
@Injectable()
export class StorageService {
  constructor(
    private readonly em: EntityManager,
    private readonly usersService: UsersService,
    private readonly libraryService: LibraryService,
  ) {}

  /**
   * Whether bytes more fit the quota of the user of a request, beside what
   * their other requests take, in the caller's entity manager
   */
  async fitsQuota(
    em: EntityManager,
    request: Pick<MediaRequest, 'id' | 'userId'>,
    bytes: number,
  ): Promise<boolean> {
    const quota = await this.usersService.getQuota(em, request.userId);
    if (quota === null) return true;

    const { heldBytes, pendingBytes } = await this.findUsage(
      em,
      request.userId,
      request.id,
    );

    return heldBytes + pendingBytes + bytes <= quota;
  }

  /** The quota of a user and what their requests take */
  async describeUser(userId: string): Promise<StorageUsageDto> {
    return {
      quotaBytes: await this.usersService.getQuota(this.em, userId),
      ...(await this.findUsage(this.em, userId)),
    };
  }

  /**
   * What the requests of a user take, leaving out the binding of one
   * request: the files they hold, a file held by several of them once, and
   * what the downloads they wait for are expected to take
   */
  private async findUsage(
    em: EntityManager,
    userId: string,
    except?: string,
  ): Promise<{ heldBytes: number; pendingBytes: number }> {
    // "is not" leaves out the one request, and none when there is none
    const bindings: {
      mediaFileId: string | null;
      pendingBytes: number | null;
    }[] = await em.execute(
      `select b.media_file_id as mediaFileId, b.pending_bytes as pendingBytes
       from request_binding b
       join request r on r.id = b.request_id
       where r.user_id = ? and r.id is not ?`,
      [userId, except ?? null],
    );
    const files = await this.libraryService.findFiles(em, [
      ...new Set(bindings.flatMap((binding) => binding.mediaFileId ?? [])),
    ]);

    return {
      heldBytes: files.reduce((sum, file) => sum + file.size, 0),
      pendingBytes: bindings.reduce((sum, b) => sum + (b.pendingBytes ?? 0), 0),
    };
  }
}
