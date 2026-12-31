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

export const viewOf = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const synchsafe = (bytes: Uint8Array, offset: number): number | null => {
  if (offset < 0 || offset + 4 > bytes.length) {
    return null;
  }
  const view = viewOf(bytes);
  let value = 0;
  for (let index = offset; index < offset + 4; index += 1) {
    const byte = view.getUint8(index);
    if (byte > 0x7f) {
      return null;
    }
    value = value * 128 + byte;
  }
  return value;
};

export const uint32 = (bytes: Uint8Array, offset: number): number =>
  viewOf(bytes).getUint32(offset);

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
  if (header === null) {
    return { status: 'refused' };
  }
  const headerView = viewOf(header);
  if (
    headerView.getUint8(0) !== 0x49 ||
    headerView.getUint8(1) !== 0x44 ||
    headerView.getUint8(2) !== 0x33
  ) {
    return { status: 'refused' };
  }
  const versionByte = headerView.getUint8(3);
  const flags = headerView.getUint8(5);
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
    const frameView = viewOf(frame);
    let isPadding = true;
    for (let index = 0; index < idLength; index += 1) {
      if (frameView.getUint8(index) !== 0) {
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
        ? frameView.getUint8(3) * 65_536 + frameView.getUint8(4) * 256 + frameView.getUint8(5)
        : version === 3
          ? uint32(frame, 4)
          : synchsafe(frame, 4);
    if (!FRAME_ID.test(id) || size === null) {
      return { status: 'refused' };
    }
    const dataOffset = offset + frameHeaderSize;
    const action = await visit({
      dataOffset,
      hasSpecialFlags: version !== 2 && frameView.getUint8(9) !== 0,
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
