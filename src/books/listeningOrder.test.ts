import { expect, test } from 'vite-plus/test';
import { isAudioFileName, sortInListeningOrder } from './listeningOrder.ts';

test.each([
  '01.mp3',
  'chapter.M4A',
  'book.m4b',
  'story.AAC',
  'sound.wav',
  'music.FLAC',
  'voice.ogg',
  'podcast.opus',
])('recognizes %s as an audio file', (name) => {
  expect(isAudioFileName(name)).toBe(true);
});

test.each(['cover.jpg', 'book', 'book.mp3.txt', '._01.mp3', '.hidden.mp3', '.mp3', 'audio.mp3 '])(
  'rejects %s as an audio file',
  (name) => {
    expect(isAudioFileName(name)).toBe(false);
  },
);

test('sorts files in natural listening order without mutating the input', () => {
  const numbers = [{ name: '10.mp3' }, { name: '2.mp3' }];
  const snapshot = [...numbers];

  const sortedNumbers = sortInListeningOrder(numbers);

  expect(sortedNumbers).not.toBe(numbers);
  expect(numbers).toEqual(snapshot);
  expect(sortedNumbers.map(({ name }) => name)).toEqual(['2.mp3', '10.mp3']);

  const chapters = [
    { name: 'Chapter 10.mp3' },
    { name: 'chapter 2.mp3' },
    { name: 'Chapter 2.mp3' },
    { name: 'chapter 10.mp3' },
  ];
  expect(sortInListeningOrder(chapters).map(({ name }) => name)).toEqual([
    'Chapter 2.mp3',
    'chapter 2.mp3',
    'Chapter 10.mp3',
    'chapter 10.mp3',
  ]);
});

test('sorts audio files by their names before comparing extensions', () => {
  const dune = [{ name: 'Dune 2.mp3' }, { name: 'Dune.mp3' }];
  expect(sortInListeningOrder(dune).map(({ name }) => name)).toEqual(['Dune.mp3', 'Dune 2.mp3']);

  const chapters = [{ name: 'Chapter 1 - part 2.mp3' }, { name: 'Chapter 1.mp3' }];
  expect(sortInListeningOrder(chapters).map(({ name }) => name)).toEqual([
    'Chapter 1.mp3',
    'Chapter 1 - part 2.mp3',
  ]);
});

test('keeps dots in titles that are not audio extensions', () => {
  const titles = [{ name: 'Mr. Fox' }, { name: 'Mr. 10' }, { name: 'Mr. 2' }];

  expect(sortInListeningOrder(titles).map(({ name }) => name)).toEqual([
    'Mr. 2',
    'Mr. 10',
    'Mr. Fox',
  ]);
});

test('handles leading zeros and very long numbers', () => {
  const files = [
    { name: 'chapter 9007199254740993.mp3' },
    { name: 'chapter 9007199254740992.mp3' },
    { name: 'chapter 0010.mp3' },
    { name: 'chapter 02.mp3' },
    { name: 'chapter 000.mp3' },
    { name: `chapter ${'9'.repeat(100)}.mp3` },
    { name: `chapter ${'1'.repeat(99)}.mp3` },
  ];

  expect(sortInListeningOrder(files).map(({ name }) => name)).toEqual([
    'chapter 000.mp3',
    'chapter 02.mp3',
    'chapter 0010.mp3',
    'chapter 9007199254740992.mp3',
    'chapter 9007199254740993.mp3',
    `chapter ${'1'.repeat(99)}.mp3`,
    `chapter ${'9'.repeat(100)}.mp3`,
  ]);
});

test('keeps equal names in their original order', () => {
  const files = [
    { id: 1, name: 'chapter.mp3' },
    { id: 2, name: 'chapter.mp3' },
    { id: 3, name: 'chapter.mp3' },
  ];

  expect(sortInListeningOrder(files).map(({ id }) => id)).toEqual([1, 2, 3]);
});

test('sorts names without numbers case-insensitively', () => {
  const files = [
    { name: 'zeta.mp3' },
    { name: 'beta.mp3' },
    { name: 'Alpha.mp3' },
    { name: 'Beta.mp3' },
  ];

  expect(sortInListeningOrder(files).map(({ name }) => name)).toEqual([
    'Alpha.mp3',
    'Beta.mp3',
    'beta.mp3',
    'zeta.mp3',
  ]);
});

test('sorts names with equal numbers by their raw names', () => {
  const files = [
    { name: 'chapter 2.mp3' },
    { name: 'chapter 002.mp3' },
    { name: 'chapter 02.mp3' },
  ];

  expect(sortInListeningOrder(files).map(({ name }) => name)).toEqual([
    'chapter 002.mp3',
    'chapter 02.mp3',
    'chapter 2.mp3',
  ]);
});

test('sorts a name before a longer name that starts with it', () => {
  const files = [
    { name: 'Chapter 1 - part 2.mp3' },
    { name: 'Chapter 1.mp3' },
    { name: 'Chapter.mp3' },
  ];

  expect(sortInListeningOrder(files).map(({ name }) => name)).toEqual([
    'Chapter.mp3',
    'Chapter 1.mp3',
    'Chapter 1 - part 2.mp3',
  ]);
});
