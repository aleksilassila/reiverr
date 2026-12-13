export type ReleaseCodec = 'h264' | 'hevc' | 'av1';

/**
 * What the title of a release says of its video
 *
 * @example
 * // "Show.Name.S01E02.2160p.WEB.DV.HDR.H265-GRP"
 * { resolution: 2160, codec: 'hevc', isHdr: true }
 * // "Show Name S01E02 HDTV"
 * { isHdr: false }
 * // "Movie.Name.2019.4K.WEB.H265-GRP"
 * { resolution: 2160, codec: 'hevc', isHdr: false }
 */
export interface ReleaseQuality {
  /** The lines of the picture: 2160, 1080, 720, 576, 540 or 480 */
  resolution?: number;
  codec?: ReleaseCodec;
  isHdr: boolean;
}

// The resolutions `QUALITY_PATTERN` of the release title parser knows
const RESOLUTION_PATTERN =
  /(?<![a-z0-9])(?:(480|540|576|720|1080|2160)[ip]|(?:848x(480)|1280x(720)|1920x(1080)|3840x(2160)))(?![a-z0-9])/i;

// "4K" and "UHD" are 2160 lines, in a title that names no lines: one that
// names them says what the release is ("4K.Remaster.1080p")
const UHD_PATTERN = /(?<![a-z0-9])(?:4k|uhd)(?![a-z0-9])/i;

const CODEC_PATTERNS: [ReleaseCodec, RegExp][] = [
  ['h264', /(?<![a-z0-9])(?:[xh][\W_]?264|avc)(?![a-z0-9])/i],
  ['hevc', /(?<![a-z0-9])(?:[xh][\W_]?265|hevc)(?![a-z0-9])/i],
  ['av1', /(?<![a-z0-9])av1(?![a-z0-9])/i],
];

// "HDR", "HDR10", "HDR10Plus", "DV", "DoVi", "Dolby Vision"
const HDR_PATTERN =
  /(?<![a-z0-9])(?:hdr(?:10)?(?:plus)?|dv|dovi|dolby[\W_]?vision)(?![a-z0-9])/i;

export function parseReleaseQuality(title: string): ReleaseQuality {
  const resolution =
    RESOLUTION_PATTERN.exec(title)?.slice(1).find(Boolean) ??
    (UHD_PATTERN.test(title) ? '2160' : undefined);
  const codec = CODEC_PATTERNS.find(([, pattern]) => pattern.test(title))?.[0];

  return {
    ...(resolution && { resolution: Number(resolution) }),
    ...(codec && { codec }),
    isHdr: HDR_PATTERN.test(title),
  };
}
