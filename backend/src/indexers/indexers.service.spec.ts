import axios from 'axios';
import type { IndexerDto } from './indexers.dto.js';
import { IndexersService } from './indexers.service.js';

vi.mock('axios', () => ({ default: { get: vi.fn() } }));

const indexer = (id: string): IndexerDto => ({
  id,
  name: id,
  url: `http://${id}`,
  apiKey: 'secret',
  watchFeed: true,
});
const CAPS = `<caps><searching>
  <search available="yes" supportedParams="q" />
  <tv-search available="yes" supportedParams="q,season,ep" />
  <movie-search available="yes" supportedParams="q" />
</searching></caps>`;
/** The answer of an indexer to a search: one release, of a torrent of its own */
const answer = (id: string) =>
  `<rss xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel><item>
    <title>Show.S01E02.1080p.WEB-${id}</title>
    <guid>${id}</guid>
    <size>1000</size>
    <link>magnet:?xt=urn:btih:${(id === 'one' ? 'a' : 'b').repeat(40)}</link>
    <torznab:attr name="seeders" value="10" />
    <torznab:attr name="peers" value="10" />
  </item></channel></rss>`;

/**
 * The service over the indexers `one` and `two`, each answering a search
 * with one release of the episode named after itself, unless it is failing
 */
function createService(failing: string[] = []) {
  const searched: string[] = [];
  vi.mocked(axios.get).mockImplementation(async (url, config) => {
    const id = new URL(url).hostname;
    if (config.params.t === 'caps') return { data: CAPS };

    searched.push(id);
    if (failing.includes(id)) throw new Error('timeout');

    return { data: answer(id) };
  });
  const settings = {
    getOrCreateValue: async (key: string, value: unknown) =>
      key === 'indexers' ? [indexer('one'), indexer('two')] : value,
  };
  const metadata = {
    getSeriesByTmdbId: async () => ({ tmdbSeries: { name: 'Show' } }),
  };
  const service = new IndexersService(
    undefined,
    settings as never,
    metadata as never,
  );
  const search = async (indexerIds?: string[] | null) =>
    (await service.searchSeriesReleases('100', 1, 2, indexerIds)).map(
      (release) => release.title,
    );

  return { search, searched };
}

describe('IndexersService.searchSeriesReleases', () => {
  it('searches every indexer, and leaves out one that fails', async () => {
    const all = createService();
    expect((await all.search()).sort()).toEqual([
      'Show.S01E02.1080p.WEB-one',
      'Show.S01E02.1080p.WEB-two',
    ]);
    expect((await all.search(null)).sort()).toHaveLength(2);

    const { search } = createService(['one']);
    expect(await search()).toEqual(['Show.S01E02.1080p.WEB-two']);
  });

  it('searches only the indexers it is given', async () => {
    const { search, searched } = createService();

    expect(await search(['two'])).toEqual(['Show.S01E02.1080p.WEB-two']);
    expect(searched).toEqual(['two']);
  });

  it('fails when every indexer it is given fails, whatever the others would answer', async () => {
    const { search, searched } = createService(['one']);

    await expect(search(['one'])).rejects.toThrow('one: timeout');
    expect(searched).toEqual(['one']);
  });

  it('finds nothing when no indexer it is given is configured', async () => {
    const { search, searched } = createService();

    expect(await search(['gone'])).toEqual([]);
    expect(searched).toEqual([]);
  });
});
