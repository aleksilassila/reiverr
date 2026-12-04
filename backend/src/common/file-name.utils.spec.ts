import { parseEpisodeNumbers } from './file-name.utils.js';

describe('parseEpisodeNumbers', () => {
  it('parses single episodes', () => {
    expect(
      parseEpisodeNumbers('Show (2010) - S01E02 - Title [WEBDL-1080p].mkv'),
    ).toEqual({ season: 1, episodes: [2] });
    expect(parseEpisodeNumbers('show.s02e10.720p.mkv')).toEqual({
      season: 2,
      episodes: [10],
    });
    expect(parseEpisodeNumbers('Show - 1x02.mkv')).toEqual({
      season: 1,
      episodes: [2],
    });
    expect(parseEpisodeNumbers('Show - S00E01 - Special.mkv')).toEqual({
      season: 0,
      episodes: [1],
    });
  });

  it('parses multi-episode files', () => {
    expect(parseEpisodeNumbers('Show - S01E01-02 - Title.mkv')).toEqual({
      season: 1,
      episodes: [1, 2],
    });
    expect(parseEpisodeNumbers('Show - S01E01-E03.mkv')).toEqual({
      season: 1,
      episodes: [1, 2, 3],
    });
    expect(parseEpisodeNumbers('Show - S01E01E02.mkv')).toEqual({
      season: 1,
      episodes: [1, 2],
    });
    expect(parseEpisodeNumbers('Show - S01E01-S01E02.mkv')).toEqual({
      season: 1,
      episodes: [1, 2],
    });
  });

  it('does not read qualities or resolutions as episodes', () => {
    expect(parseEpisodeNumbers('Show - S01E01-720p.mkv')).toEqual({
      season: 1,
      episodes: [1],
    });
    expect(parseEpisodeNumbers('Show - S01E01 - Episode.mkv')).toEqual({
      season: 1,
      episodes: [1],
    });
    expect(parseEpisodeNumbers('Movie (2010) 1920x1080.mkv')).toBeUndefined();
    expect(parseEpisodeNumbers('Movie (2010).mkv')).toBeUndefined();
  });
});
