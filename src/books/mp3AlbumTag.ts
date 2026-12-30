export type ReadBytes = (offset: number, length: number) => Promise<Uint8Array>;

const ALBUM_LIMIT = 4096;
const FRAME_ID = /^[A-Z0-9]+$/;
const ENCODING_LABELS = ['windows-1252', undefined, 'utf-16be', 'utf8'];

const synchsafe = (bytes: Uint8Array, offset: number): number | null => {
  let value = 0;
  for (let index = offset; index < offset + 4; index += 1) {
    const byte = bytes[index];
    if (byte === undefined || byte > 0x7f) {
      return null;
    }
    value = value * 128 + byte;
  }
  return value;
};

const uint32 = (bytes: Uint8Array, offset: number): number =>
  ((bytes[offset] * 256 + bytes[offset + 1]) * 256 + bytes[offset + 2]) * 256 + bytes[offset + 3];

const readExact = async (readBytes: ReadBytes, offset: number, length: number) => {
  const bytes = await readBytes(offset, length);
  return bytes.length < length ? null : bytes;
};

const decodeAlbum = (data: Uint8Array): string | null => {
  const encoding = data[0];
  let payload = data.subarray(1);
  let label = ENCODING_LABELS[encoding];
  if (encoding === 1 && payload.length >= 2) {
    const bigEndian = payload[0] === 0xfe && payload[1] === 0xff;
    label = bigEndian ? 'utf-16be' : 'utf-16le';
    if (bigEndian || (payload[0] === 0xff && payload[1] === 0xfe)) {
      payload = payload.subarray(2);
    }
  }
  const value = label === undefined ? '' : new TextDecoder(label).decode(payload).split('\0', 1)[0];
  return value.trim() || null;
};

export async function readMp3AlbumTag(readBytes: ReadBytes): Promise<string | null> {
  const header = await readExact(readBytes, 0, 10);
  if (header === null || header[0] !== 0x49 || header[1] !== 0x44 || header[2] !== 0x33) {
    return null;
  }
  const version = header[3];
  const flags = header[5];
  if (
    (version !== 2 && version !== 3 && version !== 4) ||
    (flags & 0x80) !== 0 ||
    (version === 2 && (flags & 0x40) !== 0)
  ) {
    return null;
  }
  const tagSize = synchsafe(header, 6);
  if (tagSize === null) {
    return null;
  }
  const tagEnd = 10 + tagSize;
  let offset = 10;
  if (version !== 2 && (flags & 0x40) !== 0) {
    const sizeBytes = await readExact(readBytes, offset, 4);
    if (sizeBytes === null) {
      return null;
    }
    const extendedSize = version === 3 ? uint32(sizeBytes, 0) : synchsafe(sizeBytes, 0);
    if (extendedSize === null) {
      return null;
    }
    offset += version === 3 ? 4 + extendedSize : extendedSize;
    if (offset > tagEnd) {
      return null;
    }
  }
  const frameHeaderSize = version === 2 ? 6 : 10;
  const albumId = version === 2 ? 'TAL' : 'TALB';
  while (offset + frameHeaderSize <= tagEnd) {
    const frame = await readExact(readBytes, offset, frameHeaderSize);
    if (frame === null) {
      return null;
    }
    const id = String.fromCharCode(...frame.subarray(0, version === 2 ? 3 : 4));
    const size =
      version === 2
        ? frame[3] * 65_536 + frame[4] * 256 + frame[5]
        : version === 3
          ? uint32(frame, 4)
          : synchsafe(frame, 4);
    if (!FRAME_ID.test(id) || size === null) {
      return null;
    }
    const dataOffset = offset + frameHeaderSize;
    if (id !== albumId) {
      offset = dataOffset + size;
      continue;
    }
    if (size > ALBUM_LIMIT || dataOffset + size > tagEnd || (version !== 2 && frame[9] !== 0)) {
      return null;
    }
    const data = await readExact(readBytes, dataOffset, size);
    return data === null ? null : decodeAlbum(data);
  }
  return null;
}
