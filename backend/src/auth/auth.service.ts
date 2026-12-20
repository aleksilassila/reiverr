import { Injectable, UnauthorizedException } from '@nestjs/common';
import { UsersService } from '../users/users.service.js';
import { JwtService } from '@nestjs/jwt';
import { User } from '../users/user.entity.js';
import { verifyPassword } from '../users/password.utils.js';

export interface AccessTokenPayload {
  sub: string;
}

@Injectable()
export class AuthService {
  constructor(
    private userService: UsersService,
    private jwtService: JwtService,
  ) {}

  async signIn(
    name: string,
    password: string,
  ): Promise<{
    token: string;
    user: User;
  }> {
    let user = await this.userService.findOneByName(name);
    if (!user && (await this.userService.noPreviousAdmins()))
      user = await this.userService.create({
        name,
        password,
        isAdmin: true,
      });

    if (!(user && (await verifyPassword(password, user.passwordHash)))) {
      throw new UnauthorizedException();
    }

    return {
      token: await this.signToken(user),
      user,
    };
  }

  signToken(user: User) {
    const payload: AccessTokenPayload = {
      sub: user.id,
    };

    return this.jwtService.signAsync(payload);
  }
}
