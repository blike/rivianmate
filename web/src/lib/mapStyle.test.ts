import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';
import { BASEMAP, MAP_STYLES, mapStyleSpec, themedStyle } from './mapStyle';

describe('themedStyle', () => {
  it('is a valid MapLibre style', () => {
    const errors = validateStyleMin(themedStyle());
    expect(errors.map((e) => e.message)).toEqual([]);
  });

  it('uses OpenFreeMap', () => {
    const style = themedStyle();
    expect(style.glyphs).toBe(BASEMAP.glyphsUrl);
    expect(style.sources.basemap).toMatchObject({
      type: 'vector',
      url: BASEMAP.tilesUrl,
    });
  });
});

describe('mapStyleSpec', () => {
  it('uses the original inline style for RivianMate Night', () => {
    expect(mapStyleSpec('rivianmate-night')).toEqual(themedStyle());
  });

  it.each(['positron', 'bright', 'liberty', 'dark', 'fiord'] as const)(
    'uses the OpenFreeMap hosted style for %s',
    (style) => {
      expect(mapStyleSpec(style)).toBe(`https://tiles.openfreemap.org/styles/${style}`);
    },
  );
});

describe('MAP_STYLES', () => {
  it('offers all six styles without an automatic option', () => {
    expect(MAP_STYLES.map((style) => style.value)).toEqual([
      'rivianmate-night',
      'positron',
      'bright',
      'liberty',
      'dark',
      'fiord',
    ]);
  });
});
