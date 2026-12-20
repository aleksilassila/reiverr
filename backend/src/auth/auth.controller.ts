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
  UseGuards,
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
import { GetAuthUser, UserAccessControl } from './auth.guard.js';
import { OIDC_COOKIE, OidcService } from './oidc.service.js';
import { OidcError, readCookie } from './oidc.utils.js';

export class SignInResponseDto {
  @ApiProperty()
  accessToken: string;
  @ApiProperty()
  user: UserDto;
}

export class OidcLinkDto {
  @ApiProperty()
  url: string;
}

export class OidcCodeDto {
  @ApiProperty()
  code: string;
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

  /** Redirects the browser to the provider to sign in */
  @ApiExcludeEndpoint()
  @Get('oidc/login')
  async startOidcSignIn(@Res() res: Response) {
    if (!OIDC) throw new NotFoundException();

    const { url, cookie } = await this.oidcService.startSignIn();
    this.setOidcCookie(res, cookie);
    res.redirect(url);
  }

  /** The provider's page where the account is linked to the signed-in user, which the app opens */
  @Post('oidc/link')
  @HttpCode(HttpStatus.OK)
  @UseGuards(UserAccessControl)
  @ApiOkResponse({ type: OidcLinkDto })
  async linkOidcAccount(
    @GetAuthUser() user: User,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OidcLinkDto> {
    if (!OIDC) throw new NotFoundException();

    const { url, cookie } = await this.oidcService.startSignIn(user.id);
    this.setOidcCookie(res, cookie);
    return { url };
  }

  /** Back from the provider: to the app with a one-time code, or with the code of the error */
  @ApiExcludeEndpoint()
  @Get('oidc/callback')
  async finishOidcSignIn(
    @Query() query: { code?: string; state?: string; error?: string },
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!OIDC) throw new NotFoundException();

    const fragment = await this.oidcService
      .finishSignIn(query, readCookie(req.headers.cookie, OIDC_COOKIE))
      .then((code) => ({ reiverr_oidc_code: code }))
      .catch((error) => {
        if (!(error instanceof OidcError)) console.error(error);
        return {
          reiverr_oidc_error:
            error instanceof OidcError ? error.code : 'failed',
        };
      });
    res.redirect(`${OIDC.redirectBaseUrl}/#${new URLSearchParams(fragment)}`);
  }

  /** The token of a one-time code of the callback, for the browser that started its sign-in */
  @Post('oidc/token')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: SignInResponseDto })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto })
  async exchangeOidcCode(
    @Body() body: OidcCodeDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SignInResponseDto> {
    if (!OIDC) throw new NotFoundException();

    const user = await this.oidcService
      .exchangeCode(body.code, readCookie(req.headers.cookie, OIDC_COOKIE))
      .catch((error) => {
        if (error instanceof OidcError) throw new UnauthorizedException();
        throw error;
      });
    res.clearCookie(OIDC_COOKIE, { path: OidcService.cookiePath });

    return {
      accessToken: await this.authService.signToken(user),
      user: await this.usersService.getUserDto(user),
    };
  }

  private setOidcCookie(res: Response, cookie: string) {
    res.cookie(OIDC_COOKIE, cookie, {
      httpOnly: true,
      sameSite: 'lax',
      secure: OIDC.redirectBaseUrl.startsWith('https:'),
      path: OidcService.cookiePath,
      maxAge: 10 * 60 * 1000,
    });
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
