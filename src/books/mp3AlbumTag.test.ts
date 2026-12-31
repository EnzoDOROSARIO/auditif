import { expect, test } from 'vite-plus/test';
import { readMp3AlbumTag, type ReadBytes } from './mp3AlbumTag.ts';

type Version = 2 | 3 | 4;

const concat = (...parts: ReadonlyArray<Uint8Array | number>): Uint8Array => {
  const arrays = parts.map((part) => (typeof part === 'number' ? Uint8Array.of(part) : part));
  const result = new Uint8Array(arrays.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of arrays) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};

const ascii = (text: string): Uint8Array =>
  Uint8Array.from(text, (character) => character.charCodeAt(0));

const uint = (value: number, byteCount: number): Uint8Array => {
  const result = new Uint8Array(byteCount);
  let remaining = value;
  for (let index = byteCount - 1; index >= 0; index -= 1) {
    result[index] = remaining % 256;
    remaining = Math.floor(remaining / 256);
  }
  return result;
};

const synchsafe = (value: number): Uint8Array =>
  Uint8Array.of(
    Math.floor(value / 2_097_152) % 128,
    Math.floor(value / 16_384) % 128,
    Math.floor(value / 128) % 128,
    value % 128,
  );

const utf16 = (text: string, littleEndian: boolean): Uint8Array => {
  const result = new Uint8Array(text.length * 2);
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    const high = Math.floor(code / 256);
    const low = code % 256;
    result[index * 2] = littleEndian ? low : high;
    result[index * 2 + 1] = littleEndian ? high : low;
  }
  return result;
};

const frame = (
  version: Version,
  id: string,
  data: Uint8Array,
  flags: readonly [number, number] = [0, 0],
): Uint8Array => {
  if (version === 2) {
    return concat(ascii(id), uint(data.length, 3), data);
  }
  return concat(
    ascii(id),
    version === 4 ? synchsafe(data.length) : uint(data.length, 4),
    Uint8Array.from(flags),
    data,
  );
};

const buildTag = (version: Version, body: Uint8Array, flags = 0): Uint8Array =>
  concat(ascii('ID3'), Uint8Array.of(version, 0, flags), synchsafe(body.length), body);

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

const utf8Album = (text: string): Uint8Array => concat(3, utf8(text));

const extendedHeader = (version: 3 | 4, extra: Uint8Array): Uint8Array =>
  version === 3 ? concat(uint(extra.length, 4), extra) : concat(synchsafe(extra.length + 4), extra);

const readerFor =
  (data: Uint8Array): ReadBytes =>
  async (offset, length) =>
    data.slice(offset, offset + length);

const recordReads = (data: Uint8Array) => {
  const reads: Array<{ readonly length: number; readonly offset: number }> = [];
  const readBytes: ReadBytes = async (offset, length) => {
    reads.push({ length, offset });
    return data.slice(offset, offset + length);
  };
  return { readBytes, reads };
};

const albumTag = (): Uint8Array => buildTag(3, frame(3, 'TALB', utf8Album('Dune')));

test.each([
  [2, 'TT2', 'TAL'],
  [3, 'TIT2', 'TALB'],
  [4, 'TIT2', 'TALB'],
] as const)(
  'reads the album from an ID3v2.%i tag after a frame larger than 127 bytes',
  async (version, titleId, albumId) => {
    const body = concat(
      frame(version, titleId, ascii('x'.repeat(130))),
      frame(version, albumId, utf8Album('Le Petit Prince')),
    );
    const file = concat(buildTag(version, body), ascii('audio'));
    expect(await readMp3AlbumTag(readerFor(file))).toBe('Le Petit Prince');
  },
);

test('reads a v2.4 album frame larger than 127 bytes', async () => {
  const value = 'é'.repeat(64);
  const body = frame(4, 'TALB', utf8Album(value));
  const file = concat(buildTag(4, body), ascii('audio'));
  expect(await readMp3AlbumTag(readerFor(file))).toBe(value);
});

test.each([
  ['Latin-1', concat(0, ascii('Café')), 'Café'],
  ['UTF-16 little-endian with BOM', concat(1, 0xff, 0xfe, utf16('Café', true)), 'Café'],
  ['UTF-16 big-endian with BOM', concat(1, 0xfe, 0xff, utf16('Café', false)), 'Café'],
  ['UTF-16 big-endian', concat(2, utf16('Les Misérables', false)), 'Les Misérables'],
  ['utf8', utf8Album('Les Misérables'), 'Les Misérables'],
] as const)('decodes a %s album', async (_name, data, expected) => {
  const body = frame(3, 'TALB', data);
  expect(await readMp3AlbumTag(readerFor(buildTag(3, body)))).toBe(expected);
});

test('keeps the trimmed text up to the first NUL separator', async () => {
  const body = frame(3, 'TALB', utf8Album('  Dune\0Frank Herbert'));
  expect(await readMp3AlbumTag(readerFor(buildTag(3, body)))).toBe('Dune');
});

test('reads a value ending with NUL', async () => {
  const body = frame(3, 'TALB', concat(0, ascii('Dune\0')));
  expect(await readMp3AlbumTag(readerFor(buildTag(3, body)))).toBe('Dune');
});

test.each([3, 4] as const)('skips a large extended header in an ID3v2.%i tag', async (version) => {
  const body = concat(
    extendedHeader(version, ascii('x'.repeat(130))),
    frame(version, 'TALB', utf8Album('Dune')),
  );
  const file = concat(buildTag(version, body, 0x40), ascii('audio'));
  expect(await readMp3AlbumTag(readerFor(file))).toBe('Dune');
});

test.each([2, 3, 4] as const)(
  'skips a large cover frame in an ID3v2.%i tag without reading its bytes',
  async (version) => {
    const cover = new Uint8Array(5000);
    const coverId = version === 2 ? 'PIC' : 'APIC';
    const albumId = version === 2 ? 'TAL' : 'TALB';
    const file = buildTag(
      version,
      concat(frame(version, coverId, cover), frame(version, albumId, utf8Album('Dune'))),
    );
    const { readBytes, reads } = recordReads(file);
    expect(await readMp3AlbumTag(readBytes)).toBe('Dune');
    const coverStart = 10 + (version === 2 ? 6 : 10);
    const coverEnd = coverStart + cover.length;
    expect(
      reads.some(({ length, offset }) => offset < coverEnd && offset + length > coverStart),
    ).toBe(false);
  },
);

test('returns null when there is no ID3v2 tag', async () => {
  expect(await readMp3AlbumTag(readerFor(ascii('not an mp3 file')))).toBeNull();
});

test('returns null when the file only has an ID3v1 tag', async () => {
  const file = concat(ascii('audio'), ascii('TAG'), new Uint8Array(125));
  expect(await readMp3AlbumTag(readerFor(file))).toBeNull();
});

test('returns null for an unsupported ID3 version', async () => {
  const file = albumTag();
  file[3] = 5;
  expect(await readMp3AlbumTag(readerFor(file))).toBeNull();
});

test('returns null for a tag size that is not synchsafe', async () => {
  const file = albumTag();
  file[6] = 0x80;
  expect(await readMp3AlbumTag(readerFor(file))).toBeNull();
});

test('returns null for a v2.4 frame size that is not synchsafe', async () => {
  const album = frame(4, 'TALB', utf8Album('Dune'));
  album[4] = 0x80;
  expect(await readMp3AlbumTag(readerFor(buildTag(4, album)))).toBeNull();
});

test('returns null when the tag is unsynchronised', async () => {
  const file = buildTag(3, frame(3, 'TALB', utf8Album('Dune')), 0x80);
  expect(await readMp3AlbumTag(readerFor(file))).toBeNull();
});

test('returns null when a v2.2 tag is compressed', async () => {
  const file = buildTag(2, frame(2, 'TAL', utf8Album('Dune')), 0x40);
  expect(await readMp3AlbumTag(readerFor(file))).toBeNull();
});

test('returns null when the tag has no album frame', async () => {
  const file = buildTag(3, frame(3, 'TIT2', utf8Album('Dune')));
  expect(await readMp3AlbumTag(readerFor(file))).toBeNull();
});

test('returns null when zero padding appears before the album', async () => {
  const body = concat(frame(3, 'TIT2', utf8Album('Dune')), new Uint8Array(20));
  expect(await readMp3AlbumTag(readerFor(buildTag(3, body)))).toBeNull();
});

test('reads the album when padding follows it', async () => {
  const body = concat(frame(3, 'TALB', utf8Album('Dune')), new Uint8Array(20));
  expect(await readMp3AlbumTag(readerFor(buildTag(3, body)))).toBe('Dune');
});

test('returns null when a frame identifier is not uppercase letters or digits', async () => {
  const body = frame(3, 'talB', utf8Album('Dune'));
  expect(await readMp3AlbumTag(readerFor(buildTag(3, body)))).toBeNull();
});

test.each([
  ['the tag header is truncated', () => albumTag().slice(0, 8)],
  ['a frame header is truncated', () => albumTag().slice(0, 15)],
  ['the album data is truncated', () => albumTag().slice(0, -2)],
])('returns null when %s', async (_name, makeFile) => {
  expect(await readMp3AlbumTag(readerFor(makeFile()))).toBeNull();
});

test('returns null when the album frame goes past the end of the tag', async () => {
  const body = concat(
    frame(3, 'TIT2', ascii('x'.repeat(115))),
    frame(3, 'TALB', utf8Album('Dune')),
  );
  const file = concat(ascii('ID3'), Uint8Array.of(3, 0, 0), synchsafe(130), body);
  expect(await readMp3AlbumTag(readerFor(file))).toBeNull();
});

test('returns null when the album frame has a non-zero second flag byte', async () => {
  const body = frame(3, 'TALB', utf8Album('Dune'), [0, 0x01]);
  expect(await readMp3AlbumTag(readerFor(buildTag(3, body)))).toBeNull();
});

test('returns null when the album frame is larger than 4096 bytes', async () => {
  const body = frame(3, 'TALB', utf8Album('a'.repeat(4096)));
  expect(await readMp3AlbumTag(readerFor(buildTag(3, body)))).toBeNull();
});

test('reads an album frame of exactly 4096 bytes', async () => {
  const value = 'a'.repeat(4095);
  const body = frame(4, 'TALB', utf8Album(value));
  expect(await readMp3AlbumTag(readerFor(buildTag(4, body)))).toBe(value);
});

test('returns null for an unsupported text encoding', async () => {
  const body = frame(3, 'TALB', concat(4, ascii('Dune')));
  expect(await readMp3AlbumTag(readerFor(buildTag(3, body)))).toBeNull();
});

test.each([
  ['zero-length frame', new Uint8Array()],
  ['encoding only', Uint8Array.of(3)],
  ['whitespace only', utf8Album('   ')],
  ['immediate NUL', utf8Album('\0Dune')],
])('returns null for an empty album (%s)', async (_name, data) => {
  const body = frame(3, 'TALB', data);
  expect(await readMp3AlbumTag(readerFor(buildTag(3, body)))).toBeNull();
});

test.each([0, 1, 2, 3] as const)(
  'returns null for a text frame with only encoding byte %i',
  async (encoding) => {
    const body = frame(3, 'TALB', Uint8Array.of(encoding));
    expect(await readMp3AlbumTag(readerFor(buildTag(3, body)))).toBeNull();
  },
);

test('returns null for a UTF-16 album with an incomplete byte-order mark', async () => {
  const body = frame(3, 'TALB', concat(1, 0xff));
  expect(await readMp3AlbumTag(readerFor(buildTag(3, body)))).toBeNull();
});

test('reads a tag inside a larger buffer with a non-zero byte offset', async () => {
  const prefix = ascii('junk-prefix');
  const buffer = concat(prefix, albumTag());
  const readBytes: ReadBytes = async (offset, length) =>
    buffer.subarray(prefix.length + offset, prefix.length + offset + length);

  expect(await readMp3AlbumTag(readBytes)).toBe('Dune');
});
