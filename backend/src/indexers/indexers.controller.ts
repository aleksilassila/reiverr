import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { AdminAccessControl, UserAccessControl } from '../auth/auth.guard.js';
import { MediaType, Target } from '../common/common.dto.js';
import {
  IndexerSettingsDto,
  ReleaseDto,
  SearchSettingsDto,
} from './indexers.dto.js';
import { IndexersService, Release } from './indexers.service.js';
import {
  QualityProfileDto,
  SaveQualityProfileDto,
  VerdictDto,
} from './quality-profile.dto.js';
import { QualityProfilesService } from './quality-profiles.service.js';
import { parseReleaseQuality } from './release-quality.utils.js';

@ApiTags('indexers')
@Controller('indexers')
@UseGuards(UserAccessControl)
export class IndexersController {
  constructor(
    private readonly indexersService: IndexersService,
    private readonly qualityProfilesService: QualityProfilesService,
  ) {}

  @Get()
  @UseGuards(AdminAccessControl)
  @ApiOkResponse({ type: IndexerSettingsDto })
  async getIndexers(): Promise<IndexerSettingsDto> {
    return { indexers: await this.indexersService.getIndexers() };
  }

  @Put()
  @UseGuards(AdminAccessControl)
  @ApiOkResponse({ type: IndexerSettingsDto })
  async updateIndexers(
    @Body() settings: IndexerSettingsDto,
  ): Promise<IndexerSettingsDto> {
    return {
      indexers: await this.indexersService.updateIndexers(settings?.indexers),
    };
  }

  @Get('search-settings')
  @UseGuards(AdminAccessControl)
  @ApiOkResponse({ type: SearchSettingsDto })
  getSearchSettings(): Promise<SearchSettingsDto> {
    return this.indexersService.getSearchSettings();
  }

  @Put('search-settings')
  @UseGuards(AdminAccessControl)
  @ApiOkResponse({ type: SearchSettingsDto })
  updateSearchSettings(
    @Body() settings: SearchSettingsDto,
  ): Promise<SearchSettingsDto> {
    return this.indexersService.updateSearchSettings(settings);
  }

  @Get('quality-profiles')
  @ApiOkResponse({ type: [QualityProfileDto] })
  getQualityProfiles(): Promise<QualityProfileDto[]> {
    return this.qualityProfilesService.getQualityProfiles();
  }

  @Post('quality-profiles')
  @UseGuards(AdminAccessControl)
  @ApiCreatedResponse({ type: QualityProfileDto })
  createQualityProfile(
    @Body() qualityProfile: SaveQualityProfileDto,
  ): Promise<QualityProfileDto> {
    return this.qualityProfilesService.createQualityProfile(qualityProfile);
  }

  @Put('quality-profiles/:id')
  @UseGuards(AdminAccessControl)
  @ApiOkResponse({ type: QualityProfileDto })
  updateQualityProfile(
    @Param('id') id: string,
    @Body() qualityProfile: SaveQualityProfileDto,
  ): Promise<QualityProfileDto> {
    return this.qualityProfilesService.updateQualityProfile(id, qualityProfile);
  }

  @Delete('quality-profiles/:id')
  @UseGuards(AdminAccessControl)
  @ApiOkResponse()
  deleteQualityProfile(@Param('id') id: string): Promise<void> {
    return this.qualityProfilesService.deleteQualityProfile(id);
  }

  @Get('search/series/:tmdbId')
  @ApiQuery({ name: 'season', type: Number })
  @ApiQuery({
    name: 'episode',
    type: Number,
    required: false,
    description: 'Omit to search for season packs',
  })
  @ApiOkResponse({ type: [ReleaseDto] })
  async searchSeriesReleases(
    @Param('tmdbId') tmdbId: string,
    @Query('season', ParseIntPipe) season: number,
    @Query('episode', new ParseIntPipe({ optional: true })) episode?: number,
  ): Promise<ReleaseDto[]> {
    const target: Target = {
      mediaType: MediaType.Series,
      tmdbId,
      season,
      episode: episode ?? 0,
    };
    const { strictManualSearches } =
      await this.indexersService.getSearchSettings();
    const releases = await this.indexersService.searchSeriesReleases(
      tmdbId,
      season,
      target.episode,
    );

    return this.describeReleases(
      target,
      strictManualSearches
        ? releases.filter((release) => release.isNamedAfterTitle)
        : releases,
    );
  }

  @Get('search/movies/:tmdbId')
  @ApiOkResponse({ type: [ReleaseDto] })
  async searchMovieReleases(
    @Param('tmdbId') tmdbId: string,
  ): Promise<ReleaseDto[]> {
    const releases = await this.indexersService.searchMovieReleases(tmdbId);

    return this.describeReleases(
      { mediaType: MediaType.Movie, tmdbId, season: 0, episode: 0 },
      releases,
    );
  }

  /** The releases with what every quality profile says of them */
  private async describeReleases(
    target: Target,
    releases: Release[],
  ): Promise<ReleaseDto[]> {
    const verdicts = await this.qualityProfilesService.judgeReleases(
      target,
      releases,
    );

    return releases.map((release) =>
      toReleaseDto(release, verdicts.get(release.id)),
    );
  }
}

function toReleaseDto(release: Release, verdicts: VerdictDto[]): ReleaseDto {
  return {
    id: release.id,
    title: release.title,
    indexer: release.indexer,
    size: release.size,
    seeders: release.seeders,
    peers: release.peers,
    publishedAt: release.publishedAt,
    infoHash: release.infoHash,
    seasons: release.seasons,
    episodes: release.episodes,
    ...parseReleaseQuality(release.title),
    verdicts,
  };
}
