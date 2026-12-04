import { expectedBytes } from './request-binding.utils.js';

describe('expectedBytes', () => {
  it('is the release for a torrent picked for the episode, else its share of the season', () => {
    expect(expectedBytes(200, true, 3)).toBe(200);
    expect(expectedBytes(200, false, 3)).toBe(67);
    expect(expectedBytes(200, false, undefined)).toBe(200);
    expect(expectedBytes(200, false, 0)).toBe(200);
  });
});
