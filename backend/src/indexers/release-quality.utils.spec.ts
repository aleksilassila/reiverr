import { parseReleaseQuality } from './release-quality.utils.js';

describe('parseReleaseQuality', () => {
  it.each([
    ['Show.Name.S01E02.2160p.WEB.h264-GRP', 2160],
    ['Show.Name.S01E02.1080p.WEB.h264-GRP', 1080],
    ['Show Name S01E02 720p HDTV x264', 720],
    ['Show.Name.S01E02.480p.WEB.x264-mSD', 480],
    ['Show.Name.S01E02.1080i.HDTV', 1080],
    ['Show.Name.S01E02.576p.DVDRip', 576],
    ['[Group] Show Name - 02 [1920x1080]', 1080],
    ['Show Name S01E02 3840x2160 WEB', 2160],
    ['Show Name S01E02 1280x720', 720],
    // "4K" and "UHD" in a title that names no lines
    ['Movie.Name.2019.4K.WEB.H265-GRP', 2160],
    ['Movie Name (2019) 4k HDR', 2160],
    ['Show.Name.S01E02.UHD.BluRay.x265-GRP', 2160],
    // The lines a title names win
    ['Movie.Name.1998.4K.Remaster.1080p.BluRay', 1080],
    ['Movie.Name.2019.UHD.BluRay.1080p.x264', 1080],
  ])('reads the resolution of %s', (title, resolution) => {
    expect(parseReleaseQuality(title).resolution).toBe(resolution);
  });

  it.each([
    'Show.Name.S01E02.WEB.h264-GRP',
    'Show Name S01E02 HDTV',
    // Not a resolution: a year, a number of the name
    'Show.1080.S01E02.WEB',
    'Movie.2160.2019.WEB',
    // Not "4K" or "UHD": a part of a longer word
    'Show.4Kids.S01E02.WEB',
    'Show.Name.S01E02.UHDTV',
  ])('finds no resolution in %s', (title) => {
    expect(parseReleaseQuality(title).resolution).toBeUndefined();
  });

  it.each([
    ['Show.Name.S01E02.1080p.WEB.h264-GRP', 'h264'],
    ['Show.Name.S01E02.1080p.WEB.H.264-GRP', 'h264'],
    ['Show Name S01E02 720p HDTV x264', 'h264'],
    ['Show.Name.S01E02.1080p.BluRay.AVC.REMUX', 'h264'],
    ['Show.Name.S01E02.1080p.WEB.H265-MINX', 'hevc'],
    ['Show.Name.S01E02.2160p.WEB.x265-GRP', 'hevc'],
    ['Show.Name.S01E02.2160p.WEB.H.265-GRP', 'hevc'],
    ['Show.Name.S01E02.2160p.WEB.HEVC-GRP', 'hevc'],
    ['Show.Name.S01E02.1080p.WEB.AV1-GRP', 'av1'],
  ])('reads the codec of %s', (title, codec) => {
    expect(parseReleaseQuality(title).codec).toBe(codec);
  });

  it('finds no codec in a name without one', () => {
    expect(
      parseReleaseQuality('Movie Name (2019) [1080p] [BluRay] [YTS]').codec,
    ).toBeUndefined();
  });

  it.each([
    'Show.Name.S01E02.2160p.WEB.DV.HDR.H265-FLUX',
    'Show.Name.S01E02.2160p.WEB.HDR10.H265-GRP',
    'Show.Name.S01E02.2160p.WEB.HDR10Plus.H265-GRP',
    'Show.Name.S01E02.2160p.WEB.HDR10+.H265-GRP',
    'Show.Name.S01E02.2160p.WEB.DoVi.H265-GRP',
    'Show Name S01E02 2160p WEB Dolby Vision H265',
    'Show.Name.S01E02.2160p.WEB.Dolby.Vision.H265',
  ])('reads %s as HDR', (title) => {
    expect(parseReleaseQuality(title).isHdr).toBe(true);
  });

  it.each([
    'Show.Name.S01E02.1080p.WEB.h264-GRP',
    'Show.Name.S01E02.1080p.HDRip.x264',
    'Show.Name.S01E02.DVDRip.x264',
    'Show.Name.S01E02.1080p.HDTV.x264',
  ])('does not read %s as HDR', (title) => {
    expect(parseReleaseQuality(title).isHdr).toBe(false);
  });

  it('reads everything of a title', () => {
    expect(
      parseReleaseQuality('Show.Name.S01E02.2160p.WEB.DV.HDR.H265-FLUX'),
    ).toEqual({ resolution: 2160, codec: 'hevc', isHdr: true });
    expect(parseReleaseQuality('Show Name S01E02 HDTV')).toEqual({
      isHdr: false,
    });
  });
});
