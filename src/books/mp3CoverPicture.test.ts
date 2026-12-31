import { expect, test } from 'vite-plus/test';
import { readMp3CoverPicture } from './mp3CoverPicture.ts';
import type { ReadBytes } from './mp3CoverPicture.ts';

type Version = 2 | 3 | 4;
type Encoding = 0 | 1 | 2 | 3;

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

const encodedDescription = (encoding: Encoding, text: string): Uint8Array => {
  if (encoding === 0) {
    return concat(ascii(text), 0);
  }
  if (encoding === 1) {
    return concat(0xff, 0xfe, utf16(text, true), 0, 0);
  }
  if (encoding === 2) {
    return concat(utf16(text, false), 0, 0);
  }
  return concat(new TextEncoder().encode(text), 0);
};

const apicData = (
  encoding: Encoding,
  mime: string,
  kind: number,
  description: string,
  image: Uint8Array,
): Uint8Array =>
  concat(encoding, ascii(mime), 0, kind, encodedDescription(encoding, description), image);

const picData = (
  encoding: Encoding,
  format: string,
  kind: number,
  description: string,
  image: Uint8Array,
): Uint8Array =>
  concat(encoding, ascii(format), kind, encodedDescription(encoding, description), image);

const pngImage = (width: number, height: number): Uint8Array =>
  concat(
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    uint(13, 4),
    ascii('IHDR'),
    uint(width, 4),
    uint(height, 4),
    Uint8Array.of(8, 6, 0, 0, 0),
  );

const jpegImage = (width: number, height: number): Uint8Array =>
  concat(
    Uint8Array.of(0xff, 0xd8, 0xff, 0xc0),
    uint(17, 2),
    Uint8Array.of(8),
    uint(height, 2),
    uint(width, 2),
    Uint8Array.of(3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1),
  );

const JPEG_IMAGE = jpegImage(100, 100);
const PNG_IMAGE = pngImage(100, 100);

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

test.each([2, 3, 4] as const)('reads a JPEG cover from an ID3v2.%i tag', async (version) => {
  const data =
    version === 2
      ? picData(3, 'JPG', 3, 'Front', JPEG_IMAGE)
      : apicData(3, 'image/jpeg', 3, 'Front', JPEG_IMAGE);
  const body = frame(version, version === 2 ? 'PIC' : 'APIC', data);
  const file = concat(buildTag(version, body), ascii('audio'));
  await expect(readMp3CoverPicture(readerFor(file))).resolves.toEqual({
    bytes: JPEG_IMAGE,
    format: 'jpeg',
  });
});

test.each([
  [1, concat(0xff, 0xfe, utf16('Couverture', true), 0, 0)],
  [2, concat(utf16('Couverture', false), 0, 0)],
] as const)(
  'reads a cover after a UTF-16 description in encoding %i',
  async (encoding, description) => {
    const data = concat(encoding, ascii('image/jpeg'), 0, 3, description, JPEG_IMAGE);
    const body = frame(3, 'APIC', data);
    await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toEqual({
      bytes: JPEG_IMAGE,
      format: 'jpeg',
    });
  },
);

test('prefers the front cover over an earlier picture without loading its image', async () => {
  const backImage = new Uint8Array(5000);
  backImage.set(JPEG_IMAGE);
  const firstData = apicData(3, 'image/jpeg', 0, 'Back', backImage);
  const secondData = apicData(3, 'image/jpeg', 3, 'Front', JPEG_IMAGE);
  const body = concat(frame(3, 'APIC', firstData), frame(3, 'APIC', secondData));
  const file = buildTag(3, body);
  const firstImageStart = 10 + 10 + firstData.length - backImage.length;
  const firstImageEnd = 10 + 10 + firstData.length;
  const { readBytes, reads } = recordReads(file);

  await expect(readMp3CoverPicture(readBytes)).resolves.toEqual({
    bytes: JPEG_IMAGE,
    format: 'jpeg',
  });
  expect(
    reads.some(({ length, offset }) => offset < firstImageEnd && offset + length > firstImageStart),
  ).toBe(false);
});

test('returns the first valid picture when there is no front cover', async () => {
  const invalid = apicData(3, 'image/jpeg', 0, 'Broken', ascii('not an image'));
  const first = apicData(3, 'image/jpeg', 4, 'Other', JPEG_IMAGE);
  const body = concat(
    frame(3, 'APIC', invalid),
    frame(3, 'APIC', first),
    frame(3, 'APIC', apicData(3, 'image/jpeg', 0, 'Second', PNG_IMAGE)),
  );

  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toEqual({
    bytes: JPEG_IMAGE,
    format: 'jpeg',
  });
});

test('recognises a PNG from its bytes, not from the MIME type', async () => {
  const data = apicData(3, 'image/jpeg', 3, '', PNG_IMAGE);
  const body = frame(3, 'APIC', data);

  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toEqual({
    bytes: PNG_IMAGE,
    format: 'png',
  });
});

test('reads a long description header in a few chunks', async () => {
  const description = 'a'.repeat(40_000);
  const data = apicData(0, 'image/jpeg', 3, description, JPEG_IMAGE);
  const file = buildTag(3, frame(3, 'APIC', data));
  const { readBytes, reads } = recordReads(file);

  await expect(readMp3CoverPicture(readBytes)).resolves.toEqual({
    bytes: JPEG_IMAGE,
    format: 'jpeg',
  });
  expect(reads.length).toBeLessThan(25);
});

test('skips a picture frame with special flags and keeps reading later frames', async () => {
  const laterImage = jpegImage(120, 80);
  const body = concat(
    frame(3, 'APIC', apicData(3, 'image/jpeg', 3, 'Front', JPEG_IMAGE), [0, 0x01]),
    frame(3, 'APIC', apicData(3, 'image/jpeg', 3, 'Front', laterImage)),
  );

  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toEqual({
    bytes: laterImage,
    format: 'jpeg',
  });
});

test('keeps an earlier fallback when a later picture frame has special flags', async () => {
  const fallbackImage = jpegImage(120, 80);
  const body = concat(
    frame(3, 'APIC', apicData(3, 'image/jpeg', 4, 'Other', fallbackImage)),
    frame(3, 'APIC', apicData(3, 'image/jpeg', 3, 'Front', JPEG_IMAGE), [0, 0x01]),
  );

  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toEqual({
    bytes: fallbackImage,
    format: 'jpeg',
  });
});

test('tries fallbacks when a damaged frame makes the frame walk refuse the tag', async () => {
  const fallbackImage = jpegImage(120, 80);
  const body = concat(
    frame(3, 'APIC', apicData(3, 'image/jpeg', 4, 'Other', fallbackImage)),
    frame(3, 'bad!', ascii('x')),
  );

  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toEqual({
    bytes: fallbackImage,
    format: 'jpeg',
  });
});

test.each([
  ['png', pngImage(4096, 4095), pngImage(4097, 4096)],
  ['jpeg', jpegImage(4096, 4095), jpegImage(4097, 4096)],
] as const)(
  'accepts a %s just under the pixel limit and refuses it just over',
  async (format, acceptedImage, refusedImage) => {
    const accepted = buildTag(
      3,
      frame(3, 'APIC', apicData(3, 'image/jpeg', 3, 'Front', acceptedImage)),
    );
    const refused = buildTag(
      3,
      frame(3, 'APIC', apicData(3, 'image/jpeg', 3, 'Front', refusedImage)),
    );

    await expect(readMp3CoverPicture(readerFor(accepted))).resolves.toEqual({
      bytes: acceptedImage,
      format,
    });
    await expect(readMp3CoverPicture(readerFor(refused))).resolves.toBeNull();
  },
);

test('tries the next candidate when a picture is over the pixel limit', async () => {
  const fallbackImage = jpegImage(120, 80);
  const body = concat(
    frame(3, 'APIC', apicData(3, 'image/jpeg', 3, 'Front', pngImage(4097, 4096))),
    frame(3, 'APIC', apicData(3, 'image/jpeg', 4, 'Other', fallbackImage)),
  );

  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toEqual({
    bytes: fallbackImage,
    format: 'jpeg',
  });
});

test('refuses a truncated JPEG whose dimensions cannot be read', async () => {
  const data = apicData(3, 'image/jpeg', 3, 'Front', jpegImage(100, 100).slice(0, -2));
  const body = frame(3, 'APIC', data);

  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toBeNull();
});

test('skips DHT, JPG and DAC markers before the JPEG frame header', async () => {
  const image = concat(
    Uint8Array.of(0xff, 0xd8),
    Uint8Array.of(0xff, 0xc4),
    uint(4, 2),
    Uint8Array.of(0, 0),
    Uint8Array.of(0xff, 0xc8),
    uint(4, 2),
    Uint8Array.of(0, 0),
    Uint8Array.of(0xff, 0xcc),
    uint(4, 2),
    Uint8Array.of(0, 0),
    jpegImage(800, 600).slice(2),
  );
  const body = frame(3, 'APIC', apicData(3, 'image/jpeg', 3, 'Front', image));

  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toEqual({
    bytes: image,
    format: 'jpeg',
  });
});

test('refuses an oversized picture after reading only the start', async () => {
  const image = concat(pngImage(4097, 4096), new Uint8Array(1024 * 1024));
  const data = apicData(3, 'image/png', 3, '', image);
  const file = buildTag(3, frame(3, 'APIC', data));
  const imageStart = 10 + 10 + data.length - image.length;
  const { readBytes, reads } = recordReads(file);

  await expect(readMp3CoverPicture(readBytes)).resolves.toBeNull();
  expect(reads.length).toBeGreaterThan(0);
  expect(Math.max(...reads.map(({ length, offset }) => offset + length))).toBeLessThanOrEqual(
    imageStart + 64 * 1024,
  );
  expect(reads.reduce((sum, { length }) => sum + length, 0)).toBeLessThan(image.length);
});

test('skips stray bytes between JPEG segments', async () => {
  const image = concat(
    Uint8Array.of(0xff, 0xd8, 0xff, 0xe1),
    uint(6, 2),
    Uint8Array.of(0x45, 0x78, 0x69, 0x66),
    Uint8Array.of(0x00, 0x11, 0x22),
    JPEG_IMAGE.slice(2),
  );
  const body = frame(3, 'APIC', apicData(3, 'image/jpeg', 3, 'Front', image));

  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toEqual({
    bytes: image,
    format: 'jpeg',
  });
});

test('refuses a picture over 10 MB', async () => {
  const image = new Uint8Array(10 * 1024 * 1024 + 1);
  image.set(JPEG_IMAGE);
  const data = apicData(3, 'image/jpeg', 3, '', image);
  const body = frame(3, 'APIC', data);

  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toBeNull();
});

test('refuses a picture that goes past the end of the tag', async () => {
  const data = apicData(3, 'image/jpeg', 3, '', JPEG_IMAGE);
  const body = frame(3, 'APIC', data);
  const file = concat(ascii('ID3'), Uint8Array.of(3, 0, 0), synchsafe(body.length - 5), body);

  await expect(readMp3CoverPicture(readerFor(file))).resolves.toBeNull();
});

test('refuses a picture whose bytes are not JPEG or PNG', async () => {
  const data = apicData(3, 'image/jpeg', 3, 'Front', ascii('GIF89a'));
  const body = frame(3, 'APIC', data);

  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toBeNull();
});

test('refuses a picture frame with special flags', async () => {
  const data = apicData(3, 'image/jpeg', 3, 'Front', JPEG_IMAGE);
  const body = frame(3, 'APIC', data, [0, 0x01]);

  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toBeNull();
});

test('refuses an unsynchronised tag', async () => {
  const data = apicData(3, 'image/jpeg', 3, 'Front', JPEG_IMAGE);
  const body = frame(3, 'APIC', data);

  await expect(readMp3CoverPicture(readerFor(buildTag(3, body, 0x80)))).resolves.toBeNull();
});

test('returns null when there is no ID3v2 tag or no picture', async () => {
  await expect(readMp3CoverPicture(readerFor(ascii('not an mp3 file')))).resolves.toBeNull();
  const body = frame(3, 'TALB', concat(3, ascii('Dune')));
  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toBeNull();
});

test('returns null when the tag header is truncated', async () => {
  const data = apicData(3, 'image/jpeg', 3, 'Front', JPEG_IMAGE);
  const file = buildTag(3, frame(3, 'APIC', data)).slice(0, 8);
  await expect(readMp3CoverPicture(readerFor(file))).resolves.toBeNull();
});

test('returns null when the picture frame header is truncated', async () => {
  const data = apicData(3, 'image/jpeg', 3, 'Front', JPEG_IMAGE);
  const file = buildTag(3, frame(3, 'APIC', data)).slice(0, 15);
  await expect(readMp3CoverPicture(readerFor(file))).resolves.toBeNull();
});

test.each([
  ['truncated before the frame header', jpegImage(100, 100).slice(0, 3)],
  ['truncated inside the frame header', jpegImage(100, 100).slice(0, 5)],
  ['truncated before the dimensions header', pngImage(100, 100).slice(0, 8)],
  ['truncated inside the dimensions header', pngImage(100, 100).slice(0, 23)],
] as const)('returns null for a picture %s', async (_name, image) => {
  const body = frame(3, 'APIC', apicData(3, 'image/jpeg', 3, 'Front', image));
  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toBeNull();
});

test.each([
  ['encoding only', Uint8Array.of(3)],
  ['incomplete MIME type', ascii('\u0003image/jpe')],
  ['without a picture type', concat(3, ascii('image/jpeg'), 0)],
  ['without a description terminator', concat(3, ascii('image/jpeg'), 0, 3)],
] as const)('returns null when the picture frame header is cut (%s)', async (_name, data) => {
  const body = frame(3, 'APIC', data);
  await expect(readMp3CoverPicture(readerFor(buildTag(3, body)))).resolves.toBeNull();
});

test('reads a picture tag inside a larger buffer with a non-zero byte offset', async () => {
  const prefix = ascii('junk-prefix');
  const data = apicData(3, 'image/jpeg', 3, 'Front', JPEG_IMAGE);
  const file = buildTag(3, frame(3, 'APIC', data));
  const buffer = concat(prefix, file);
  const readBytes: ReadBytes = async (offset, length) =>
    buffer.subarray(prefix.length + offset, prefix.length + offset + length);

  await expect(readMp3CoverPicture(readBytes)).resolves.toEqual({
    bytes: JPEG_IMAGE,
    format: 'jpeg',
  });
});
