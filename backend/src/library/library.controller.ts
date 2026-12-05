import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiExtraModels,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { AdminAccessControl, UserAccessControl } from '../auth/auth.guard.js';
import { MediaType } from '../common/common.dto.js';
import {
  LibraryEpisodeFileDto,
  LibraryFileDto,
  LibraryFolderDto,
  LibrarySettingsDto,
  MediaFileDto,
} from './library.dto.js';
import { LibraryService } from './library.service.js';
import { PlaybackService } from './playback.service.js';

@ApiTags('library')
@ApiExtraModels(LibraryFolderDto)
@Controller('library')
@UseGuards(UserAccessControl)
export class LibraryController {
  constructor(
    private readonly libraryService: LibraryService,
    private readonly playbackService: PlaybackService,
  ) {}

  @Get('settings')
  @UseGuards(AdminAccessControl)
  @ApiOkResponse({ type: LibrarySettingsDto })
  getLibrarySettings(): Promise<LibrarySettingsDto> {
    return this.libraryService.getSettings();
  }

  @Put('settings')
  @UseGuards(AdminAccessControl)
  @ApiQuery({
    name: 'force',
    type: Boolean,
    required: false,
    description:
      'Removes library folders that have indexed files in them, forgetting the files',
  })
  @ApiOkResponse({ type: LibrarySettingsDto })
  updateLibrarySettings(
    @Body() settings: LibrarySettingsDto,
    @Query('force') force?: string,
  ): Promise<LibrarySettingsDto> {
    return this.libraryService.updateSettings(settings, {
      forgetFiles: force === 'true',
    });
  }

  @Get('movies/:tmdbId')
  @ApiOkResponse({ type: [LibraryFileDto] })
  getMovieFiles(@Param('tmdbId') tmdbId: string): Promise<LibraryFileDto[]> {
    return this.playbackService.listMovieFiles(tmdbId);
  }

  @Get('movies/:tmdbId/media-files')
  @ApiOkResponse({
    type: [MediaFileDto],
    description:
      'The files of the movie in the index, by path, whether or not they are on disk now',
  })
  getMovieMediaFiles(@Param('tmdbId') tmdbId: string): Promise<MediaFileDto[]> {
    return this.playbackService.describeTitleFiles(MediaType.Movie, tmdbId);
  }

  @Get('series/:tmdbId')
  @ApiOkResponse({ type: [LibraryEpisodeFileDto] })
  getSeriesFiles(
    @Param('tmdbId') tmdbId: string,
  ): Promise<LibraryEpisodeFileDto[]> {
    return this.playbackService.listSeriesFiles(tmdbId);
  }

  @Get('series/:tmdbId/media-files')
  @ApiOkResponse({
    type: [MediaFileDto],
    description:
      'The files of the series in the index, by path, whether or not they are on disk now',
  })
  getSeriesMediaFiles(
    @Param('tmdbId') tmdbId: string,
  ): Promise<MediaFileDto[]> {
    return this.playbackService.describeTitleFiles(MediaType.Series, tmdbId);
  }

  @Get('series/:tmdbId/seasons/:season/episodes/:episode')
  @ApiOkResponse({ type: [LibraryEpisodeFileDto] })
  getEpisodeFiles(
    @Param('tmdbId') tmdbId: string,
    @Param('season', ParseIntPipe) season: number,
    @Param('episode', ParseIntPipe) episode: number,
  ): Promise<LibraryEpisodeFileDto[]> {
    return this.playbackService.listEpisodeFiles(tmdbId, season, episode);
  }

  @Get('files/:id/subtitles/:fileName')
  @ApiOkResponse({
    description: 'A subtitle file next to the video, as WebVTT',
  })
  async getSubtitles(
    @Param('id') id: string,
    @Param('fileName') fileName: string,
    @Res() res: Response,
  ) {
    res
      .type('text/vtt')
      .send(await this.playbackService.readSubtitles(id, fileName));
  }

  @Get('files/:id/stream')
  @ApiOkResponse({
    description:
      'The video file. Supports range requests; pass the token as the reiverr_token query parameter.',
  })
  async streamFile(@Param('id') id: string, @Res() res: Response) {
    const filePath = await this.playbackService.getStreamPath(id);
    res.sendFile(filePath);
  }
}
