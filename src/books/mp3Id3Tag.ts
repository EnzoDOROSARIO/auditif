export type ReadBytes = (offset: number, length: number) => Promise<Uint8Array>;

export type Id3Frame = {
  readonly dataOffset: number;
  readonly hasSpecialFlags: boolean;
  readonly id: string;
  readonly size: number;
  readonly tagEnd: number;
  readonly version: 2 | 3 | 4;
};

export type Id3FrameAction<T> =
  | { readonly action: 'continue' }
  | { readonly action: 'stop'; readonly value: T };

export type Id3WalkResult<T> =
  | { readonly status: 'stopped'; readonly value: T }
  | { readonly status: 'completed' }
  | { readonly status: 'refused' };

const FRAME_ID = /^[A-Z0-9]+$/;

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

export const readExact = async (
  readBytes: ReadBytes,
  offset: number,
  length: number,
): Promise<Uint8Array | null> => {
  const bytes = await readBytes(offset, length);
  return bytes.length < length ? null : bytes;
};

export async function walkId3Frames<T>(
  readBytes: ReadBytes,
  visit: (frame: Id3Frame) => Promise<Id3FrameAction<T>>,
): Promise<Id3WalkResult<T>> {
  const header = await readExact(readBytes, 0, 10);
  if (header === null || header[0] !== 0x49 || header[1] !== 0x44 || header[2] !== 0x33) {
    return { status: 'refused' };
  }
  const versionByte = header[3];
  const flags = header[5];
  if (
    (versionByte !== 2 && versionByte !== 3 && versionByte !== 4) ||
    (flags & 0x80) !== 0 ||
    (versionByte === 2 && (flags & 0x40) !== 0)
  ) {
    return { status: 'refused' };
  }
  const version = versionByte;
  const tagSize = synchsafe(header, 6);
  if (tagSize === null) {
    return { status: 'refused' };
  }
  const tagEnd = 10 + tagSize;
  let offset = 10;
  if (version !== 2 && (flags & 0x40) !== 0) {
    const sizeBytes = await readExact(readBytes, offset, 4);
    if (sizeBytes === null) {
      return { status: 'refused' };
    }
    const extendedSize = version === 3 ? uint32(sizeBytes, 0) : synchsafe(sizeBytes, 0);
    if (extendedSize === null) {
      return { status: 'refused' };
    }
    offset += version === 3 ? 4 + extendedSize : extendedSize;
    if (offset > tagEnd) {
      return { status: 'refused' };
    }
  }
  const frameHeaderSize = version === 2 ? 6 : 10;
  const idLength = version === 2 ? 3 : 4;
  while (offset + frameHeaderSize <= tagEnd) {
    const frame = await readExact(readBytes, offset, frameHeaderSize);
    if (frame === null) {
      return { status: 'refused' };
    }
    let isPadding = true;
    for (let index = 0; index < idLength; index += 1) {
      if (frame[index] !== 0) {
        isPadding = false;
        break;
      }
    }
    if (isPadding) {
      return { status: 'completed' };
    }
    const id = String.fromCharCode(...frame.subarray(0, idLength));
    const size =
      version === 2
        ? frame[3] * 65_536 + frame[4] * 256 + frame[5]
        : version === 3
          ? uint32(frame, 4)
          : synchsafe(frame, 4);
    if (!FRAME_ID.test(id) || size === null) {
      return { status: 'refused' };
    }
    const dataOffset = offset + frameHeaderSize;
    const action = await visit({
      dataOffset,
      hasSpecialFlags: version !== 2 && frame[9] !== 0,
      id,
      size,
      tagEnd,
      version,
    });
    if (action.action === 'stop') {
      return { status: 'stopped', value: action.value };
    }
    offset = dataOffset + size;
  }
  return { status: 'completed' };
}
