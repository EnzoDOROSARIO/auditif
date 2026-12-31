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

const JPEG_IMAGE = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46);
const PNG_IMAGE = Uint8Array.of(
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0x00,
  0x00,
  0x00,
  0x0d,
);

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
