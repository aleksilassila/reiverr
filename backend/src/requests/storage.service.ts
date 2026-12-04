import { EntityManager } from '@mikro-orm/sqlite';
import { Injectable } from '@nestjs/common';
import { LibraryService } from '../library/library.service.js';
import { UsersService } from '../users/users.service.js';
import { StorageUsageDto } from './fulfilment.dto.js';
import { RequestBinding } from './request-binding.entity.js';
import type { MediaRequest } from './request.entity.js';
import { RequestsService } from './requests.service.js';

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
    private readonly requestsService: RequestsService,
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
    const requestIds = (
      await this.requestsService.findRequestIds(em, userId)
    ).filter((id) => id !== except);
    const bindings = await em.find(RequestBinding, {
      requestId: { $in: requestIds },
    });
    const files = await this.libraryService.findFiles(em, [
      ...new Set(bindings.flatMap((binding) => binding.mediaFileId ?? [])),
    ]);

    return {
      heldBytes: files.reduce((sum, file) => sum + file.size, 0),
      pendingBytes: bindings.reduce((sum, b) => sum + (b.pendingBytes ?? 0), 0),
    };
  }
}
