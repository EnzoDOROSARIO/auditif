import { IntlVariations, setupFbtee } from 'fbtee';
import { afterEach, expect, test } from 'vite-plus/test';
import { seconds } from '../tests/testBook.ts';
import catalogs from '../translations/catalogs.json' with { type: 'json' };
import { formatTimeLeft } from './formatTimeLeft.ts';

afterEach(() => {
  setupFbtee({ translations: {} });
});

test.each([
  [0, 'Less than 1 min left'],
  [59, 'Less than 1 min left'],
  [60, '1 min left'],
  [899, '14 min left'],
  [3599, '59 min left'],
  [3600, '1 h left'],
  [3900, '1 h 5 min left'],
  [7200, '2 h left'],
])('formats %i seconds left as %s', (secondsLeft, expected) => {
  expect(formatTimeLeft(seconds(secondsLeft))).toBe(expected);
});

test.each([
  [59, 'Il reste moins d’une minute'],
  [60, 'Il reste 1 min'],
  [899, 'Il reste 14 min'],
  [3900, 'Il reste 1 h 5 min'],
  [7200, 'Il reste 2 h'],
])('formats %i seconds left in French as %s', (secondsLeft, expected) => {
  setupFbtee({
    hooks: {
      getViewerContext: () => ({ GENDER: IntlVariations.GENDER_UNKNOWN, locale: 'fr-FR' }),
    },
    translations: catalogs,
  });

  expect(formatTimeLeft(seconds(secondsLeft))).toBe(expected);
});
