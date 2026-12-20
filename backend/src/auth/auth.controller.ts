import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { SignInDto, UserDto } from '../users/user.dto.js';
import {
  ApiExcludeEndpoint,
  ApiOkResponse,
  ApiProperty,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../common/common.dto.js';
import { OIDC } from '../consts.js';
import { User } from '../users/user.entity.js';
import { UsersService } from '../users/users.service.js';
import { GetAuthUser } from './auth.guard.js';
import { OIDC_COOKIE, OIDC_COOKIE_PATH, OidcService } from './oidc.service.js';
import { OidcError, readCookie } from './oidc.utils.js';

export class SignInResponseDto {
  @ApiProperty()
  accessToken: string;
  @ApiProperty()
  user: UserDto;
}

export class OidcProviderDto {
  @ApiProperty({
    type: 'string',
    nullable: true,
    description:
      'The name of the OpenID Connect provider, null when not set up',
  })
  name: string | null;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private authService: AuthService,
    private usersService: UsersService,
    private oidcService: OidcService,
  ) {}

  @Get('oidc')
  @ApiOkResponse({ type: OidcProviderDto })
  getOidcProvider(): OidcProviderDto {
    return { name: OIDC?.providerName ?? null };
  }

  /** Redirects to the provider; with `link=true` the provider's account is linked to the signed-in user */
  @ApiExcludeEndpoint()
  @Get('oidc/login')
  async startOidcSignIn(
    @Query('link') link: string | undefined,
    @GetAuthUser() user: User | undefined,
    @Res() res: Response,
  ) {
    if (!OIDC) throw new NotFoundException();
    if (link === 'true' && !user) throw new UnauthorizedException();

    const { url, cookie } = await this.oidcService.startSignIn(
      link === 'true' ? user.id : undefined,
    );
    res.cookie(OIDC_COOKIE, cookie, {
      httpOnly: true,
      sameSite: 'lax',
      secure: OIDC.redirectBaseUrl.startsWith('https:'),
      path: OIDC_COOKIE_PATH,
      maxAge: 10 * 60 * 1000,
    });
    res.redirect(url);
  }

  /** Back from the provider: to the app with the token in the fragment, or with the error */
  @ApiExcludeEndpoint()
  @Get('oidc/callback')
  async finishOidcSignIn(
    @Query() query: { code?: string; state?: string; error?: string },
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!OIDC) throw new NotFoundException();
    res.clearCookie(OIDC_COOKIE, { path: OIDC_COOKIE_PATH });

    const fragment = await this.oidcService
      .finishSignIn(query, readCookie(req.headers.cookie, OIDC_COOKIE))
      .then(async (user) => ({
        reiverr_oidc_token: await this.authService.signToken(user),
        reiverr_oidc_user: user.id,
      }))
      .catch((error) => {
        if (!(error instanceof OidcError)) console.error(error);
        return {
          reiverr_oidc_error:
            error instanceof OidcError
              ? error.message
              : 'The sign-in failed, see the server log',
        };
      });
    res.redirect(`${OIDC.redirectBaseUrl}/#${new URLSearchParams(fragment)}`);
  }

  @HttpCode(HttpStatus.OK)
  @Post()
  @ApiOkResponse({ description: 'User found', type: SignInResponseDto })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto })
  async signIn(@Body() signInDto: SignInDto) {
    const { token, user } = await this.authService.signIn(
      signInDto.name,
      signInDto.password,
    );

    return {
      accessToken: token,
      user: await this.usersService.getUserDto(user),
    };
  }
}
