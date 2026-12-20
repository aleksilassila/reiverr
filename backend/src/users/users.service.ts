import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityManager, EntityRepository } from '@mikro-orm/sqlite';
import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { transactional } from '../common/transaction.utils.js';
import { EventsService } from '../events/events.service.js';
import { JobsService } from '../jobs/jobs.service.js';
import { hashPassword, verifyPassword } from './password.utils.js';
import { CreateUserDto, UpdateUserDto, UserDto } from './user.dto.js';
import { User } from './user.entity.js';

export enum UserServiceError {
  PasswordMismatch = 'PasswordMismatch',
  Unauthorized = 'Unauthorized',
  UsernameRequired = 'UsernameRequired',
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: EntityRepository<User>,
    private readonly em: EntityManager,
    private readonly jobs: JobsService,
    private readonly events: EventsService,
  ) {}

  // Finds
  async findAll(): Promise<User[]> {
    return this.userRepository.findAll();
  }

  async findOne(id: string): Promise<User | undefined> {
    return this.userRepository.findOne({ id });
  }

  async findOneByName(name: string): Promise<User | undefined> {
    return this.userRepository.findOne({ name });
  }

  async findOneByOidcSubject(oidcSubject: string): Promise<User | undefined> {
    return this.userRepository.findOne({ oidcSubject });
  }

  /** A user of the OpenID Connect provider, who has no password to sign in with */
  async createOidcUser(name: string, oidcSubject: string, isAdmin: boolean) {
    const user = new User();
    user.name = name;
    user.oidcSubject = oidcSubject;
    user.isAdmin = isAdmin;
    user.passwordHash = await hashPassword(randomBytes(32).toString('base64'));

    await this.em.persist(user).flush();
    return this.findOne(user.id);
  }

  async updateOidcUser(
    id: string,
    changes: Partial<Pick<User, 'oidcSubject' | 'isAdmin'>>,
  ) {
    await this.em.nativeUpdate(User, { id }, changes);
  }

  /** The quota of a user, in the caller's entity manager: null for no quota */
  async getQuota(em: EntityManager, userId: string): Promise<number | null> {
    const user = await em.findOne(
      User,
      { id: userId },
      { fields: ['quotaBytes'] },
    );

    return user?.quotaBytes ?? null;
  }

  // The rest
  async create(userCreateDto: CreateUserDto): Promise<User | undefined> {
    if (!userCreateDto.name) throw UserServiceError.UsernameRequired;

    const user = new User();
    user.name = userCreateDto.name;
    user.passwordHash = await hashPassword(userCreateDto.password);
    user.isAdmin = userCreateDto.isAdmin;

    try {
      if (userCreateDto.profilePicture) {
        user.profilePicture = Buffer.from(
          userCreateDto.profilePicture.split(';base64,').pop() as string,
          'base64',
        );
      }
    } catch (e) {
      console.error(e);
    }

    await this.em.persist(user).flush();
    return this.findOne(user.id);
  }

  async update(
    userId: string,
    callerUser: User,
    updateUserDto: UpdateUserDto,
  ): Promise<User | undefined> {
    const user = await this.userRepository.findOne({ id: userId });

    if (!user) throw new Error('Update user: User not found');

    const changes: Partial<User> = {};
    if (updateUserDto.name) changes.name = updateUserDto.name;

    const { password, oldPassword } = updateUserDto;
    if (password !== undefined && password !== oldPassword) {
      const setByAdmin = callerUser.isAdmin && callerUser.id !== userId;
      if (
        !setByAdmin &&
        !(
          oldPassword !== undefined &&
          (await verifyPassword(oldPassword, user.passwordHash))
        )
      )
        throw UserServiceError.PasswordMismatch;

      changes.passwordHash = await hashPassword(password);
    }

    if (updateUserDto.settings) changes.settings = updateUserDto.settings;

    if (updateUserDto.onboardingDone)
      changes.onboardingDone = updateUserDto.onboardingDone;

    if (updateUserDto.profilePicture) {
      try {
        changes.profilePicture = Buffer.from(
          updateUserDto.profilePicture.split(';base64,').pop() as string,
          'base64',
        );
      } catch (e) {
        console.error(e);
      }
    }

    if (updateUserDto.isAdmin !== undefined && callerUser.isAdmin)
      changes.isAdmin = updateUserDto.isAdmin;

    // Only admins set quotas
    const quotaChanged =
      updateUserDto.quotaBytes !== undefined &&
      callerUser.isAdmin &&
      updateUserDto.quotaBytes !== user.quotaBytes;
    if (quotaChanged) changes.quotaBytes = updateUserDto.quotaBytes;

    if (Object.keys(changes).length) {
      await transactional(this.em, async (tx) => {
        await tx.nativeUpdate(User, { id: userId }, changes);
        // Requests held back by the quota may fit the new one
        if (quotaChanged) {
          await this.jobs.enqueue(tx, 'requests.sweepRequests', {});
        }
      });
    }
    if (quotaChanged) this.events.emit({ type: 'storage', userId, data: {} });

    return this.findOne(userId);
  }

  /**
   * The admin of ADMIN_USERNAME and ADMIN_PASSWORD: created when no user has
   * the name, and its password set back when it was changed
   */
  async createOrResetAdmin(name: string, password: string) {
    const user = await this.findOneByName(name);

    if (!user) {
      await this.create({ name, password, isAdmin: true });
    } else if (
      user.isAdmin &&
      !(await verifyPassword(password, user.passwordHash))
    ) {
      await this.em.nativeUpdate(
        User,
        { id: user.id },
        { passwordHash: await hashPassword(password) },
      );
      console.log(`Reset the password of ${name} to ADMIN_PASSWORD`);
    }
  }

  /**
   * The requests and rules of the user go with it, and the sweep finds
   * what the requests had, which nothing holds or waits for any more
   */
  async remove(id: string) {
    return transactional(this.em, async (tx) => {
      const deleted = await tx.nativeDelete(User, { id });
      await this.jobs.enqueue(tx, 'requests.sweepRequests', {});

      return deleted;
    });
  }

  async noPreviousAdmins(): Promise<boolean> {
    const adminCount = await this.userRepository.count({ isAdmin: true });

    return adminCount === 0;
  }

  async getUserDto(
    user: User,
    options: { caller?: User } = {},
  ): Promise<UserDto> {
    const { caller = user } = options;

    const out = {
      ...user,
      // id: entity.id,
      // name: entity.name,
      // isAdmin: entity.isAdmin,
      // settings: entity.settings,
      // onboardingDone: entity.onboardingDone,
      passwordHash: '',
      profilePicture:
        'data:image;base64,' + user.profilePicture?.toString('base64'),
    };

    delete out.passwordHash;
    delete out.oidcSubject;

    return out;
  }
}
