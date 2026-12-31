import { readExact, uint32, viewOf, walkId3Frames } from './mp3Id3Tag.ts';
import type { Id3Frame, ReadBytes } from './mp3Id3Tag.ts';

export type { ReadBytes } from './mp3Id3Tag.ts';

const MAX_COVER_BYTES = 10 * 1024 * 1024;
const MAX_PICTURE_HEADER_BYTES = 64 * 1024;
const MAX_PICTURE_PIXELS = 4096 * 4096;
const FIRST_HEADER_CHUNK_BYTES = 16;
const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPEG_SIGNATURE = Uint8Array.of(0xff, 0xd8, 0xff);

export type Mp3CoverPicture = {
  readonly bytes: Uint8Array;
  readonly format: 'jpeg' | 'png';
};

type PictureCandidate = {
  readonly dataOffset: number;
  readonly imageLength: number;
  readonly imageOffset: number;
  readonly kind: number;
};

type PictureStart = {
  readonly encoding: number;
  readonly kind: number;
  readonly position: number;
};

type HeaderReader = {
  readonly buffer: Uint8Array;
  readonly ensure: (needed: number) => Promise<boolean>;
  readonly loaded: number;
  readonly loadMore: () => Promise<boolean>;
  readonly view: DataView;
};

type PictureDimensions = {
  readonly height: number;
  readonly width: number;
};

const matchesPrefix = (bytes: Uint8Array, prefix: Uint8Array): boolean => {
  if (bytes.length < prefix.length) {
    return false;
  }
  const bytesView = viewOf(bytes);
  const prefixView = viewOf(prefix);
  for (let index = 0; index < prefix.length; index += 1) {
    if (bytesView.getUint8(index) !== prefixView.getUint8(index)) {
      return false;
    }
  }
  return true;
};

const uint16 = (bytes: Uint8Array, offset: number): number => viewOf(bytes).getUint16(offset);

const pictureFormat = (signature: Uint8Array, imageLength: number): 'jpeg' | 'png' | null => {
  if (imageLength >= PNG_SIGNATURE.length && matchesPrefix(signature, PNG_SIGNATURE)) {
    return 'png';
  }
  if (imageLength >= JPEG_SIGNATURE.length && matchesPrefix(signature, JPEG_SIGNATURE)) {
    return 'jpeg';
  }
  return null;
};

const pngDimensions = (bytes: Uint8Array): PictureDimensions | null => {
  if (bytes.length < 24) {
    return null;
  }
  const view = viewOf(bytes);
  if (
    !matchesPrefix(bytes, PNG_SIGNATURE) ||
    view.getUint8(12) !== 0x49 ||
    view.getUint8(13) !== 0x48 ||
    view.getUint8(14) !== 0x44 ||
    view.getUint8(15) !== 0x52
  ) {
    return null;
  }
  return { height: uint32(bytes, 20), width: uint32(bytes, 16) };
};

const isJpegSofMarker = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

const jpegDimensions = (bytes: Uint8Array): PictureDimensions | null => {
  if (bytes.length < 4) {
    return null;
  }
  const view = viewOf(bytes);
  if (view.getUint8(0) !== 0xff || view.getUint8(1) !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 1 < bytes.length) {
    while (offset < bytes.length && view.getUint8(offset) !== 0xff) {
      offset += 1;
    }
    while (offset < bytes.length && view.getUint8(offset) === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) {
      return null;
    }
    const marker = view.getUint8(offset);
    offset += 1;
    if (marker === 0x00) {
      return null;
    }
    if (marker === 0xd9 || marker === 0xda) {
      return null;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > bytes.length) {
      return null;
    }
    const segmentLength = uint16(bytes, offset);
    if (segmentLength < 2) {
      return null;
    }
    const segmentEnd = offset + segmentLength;
    if (segmentEnd > bytes.length) {
      return null;
    }
    if (isJpegSofMarker(marker)) {
      if (segmentLength < 7) {
        return null;
      }
      return { height: uint16(bytes, offset + 3), width: uint16(bytes, offset + 5) };
    }
    offset = segmentEnd;
  }
  return null;
};

const dimensionsWithinLimit = ({ height, width }: PictureDimensions): boolean => {
  if (width <= 0 || height <= 0 || width > MAX_PICTURE_PIXELS || height > MAX_PICTURE_PIXELS) {
    return false;
  }
  return width * height <= MAX_PICTURE_PIXELS;
};

const pictureDimensionsWithinLimit = (format: 'jpeg' | 'png', bytes: Uint8Array): boolean => {
  const dimensions = format === 'png' ? pngDimensions(bytes) : jpegDimensions(bytes);
  return dimensions !== null && dimensionsWithinLimit(dimensions);
};

const createHeaderReader = (readBytes: ReadBytes, frame: Id3Frame): HeaderReader => {
  const buffer = new Uint8Array(Math.min(frame.size, MAX_PICTURE_HEADER_BYTES));
  const view = viewOf(buffer);
  let loaded = 0;
  let nextChunkLength = FIRST_HEADER_CHUNK_BYTES;

  const loadMore = async (): Promise<boolean> => {
    if (loaded >= buffer.length) {
      return false;
    }
    const length = Math.min(nextChunkLength, buffer.length - loaded);
    const chunk = await readExact(readBytes, frame.dataOffset + loaded, length);
    if (chunk === null) {
      return false;
    }
    buffer.set(chunk, loaded);
    loaded += length;
    nextChunkLength = Math.min(nextChunkLength * 2, MAX_PICTURE_HEADER_BYTES);
    return true;
  };

  const ensure = async (needed: number): Promise<boolean> => {
    while (loaded < needed) {
      if (!(await loadMore())) {
        return false;
      }
    }
    return true;
  };

  return {
    buffer,
    ensure,
    get loaded() {
      return loaded;
    },
    loadMore,
    view,
  };
};

const findZero = async (reader: HeaderReader, start: number): Promise<number | null> => {
  let searchFrom = start;
  while (true) {
    const found = reader.buffer.subarray(searchFrom, reader.loaded).indexOf(0);
    if (found !== -1) {
      return searchFrom + found;
    }
    searchFrom = reader.loaded;
    if (!(await reader.loadMore())) {
      return null;
    }
  }
};

const parsePictureStart = async (
  reader: HeaderReader,
  version: Id3Frame['version'],
): Promise<PictureStart | null> => {
  if (!(await reader.ensure(1))) {
    return null;
  }
  const encoding = reader.view.getUint8(0);
  if (encoding > 3) {
    return null;
  }
  let position = 1;
  if (version === 2) {
    if (!(await reader.ensure(position + 3))) {
      return null;
    }
    position += 3;
  } else {
    const zero = await findZero(reader, position);
    if (zero === null) {
      return null;
    }
    position = zero + 1;
  }
  if (!(await reader.ensure(position + 1))) {
    return null;
  }
  const kind = reader.view.getUint8(position);
  return { encoding, kind, position: position + 1 };
};

const findDescriptionEnd = async (
  reader: HeaderReader,
  encoding: number,
  position: number,
): Promise<number | null> => {
  if (encoding === 0 || encoding === 3) {
    const zero = await findZero(reader, position);
    return zero === null ? null : zero + 1;
  }
  let cursor = position;
  while (true) {
    while (cursor + 1 < reader.loaded) {
      if (reader.view.getUint8(cursor) === 0 && reader.view.getUint8(cursor + 1) === 0) {
        return cursor + 2;
      }
      cursor += 2;
    }
    if (!(await reader.loadMore())) {
      return null;
    }
  }
};

const completePictureCandidate = async (
  reader: HeaderReader,
  frame: Id3Frame,
  start: PictureStart,
): Promise<PictureCandidate | null> => {
  const imageOffset = await findDescriptionEnd(reader, start.encoding, start.position);
  if (imageOffset === null) {
    return null;
  }
  const imageLength = frame.size - imageOffset;
  if (imageLength <= 0 || imageLength > MAX_COVER_BYTES) {
    return null;
  }
  return {
    dataOffset: frame.dataOffset,
    imageLength,
    imageOffset,
    kind: start.kind,
  };
};

const canReadPictureFrame = (frame: Id3Frame): boolean =>
  frame.dataOffset + frame.size <= frame.tagEnd &&
  frame.size <= MAX_COVER_BYTES + MAX_PICTURE_HEADER_BYTES;

async function readPictureCandidate(
  readBytes: ReadBytes,
  frame: Id3Frame,
): Promise<PictureCandidate | null> {
  if (!canReadPictureFrame(frame)) {
    return null;
  }
  const reader = createHeaderReader(readBytes, frame);
  const start = await parsePictureStart(reader, frame.version);
  if (start === null) {
    return null;
  }
  return completePictureCandidate(reader, frame, start);
}

async function readKeptPicture(
  readBytes: ReadBytes,
  candidate: PictureCandidate,
): Promise<Mp3CoverPicture | null> {
  const imageStart = candidate.dataOffset + candidate.imageOffset;
  const startLength = Math.min(candidate.imageLength, MAX_PICTURE_HEADER_BYTES);
  const start = await readExact(readBytes, imageStart, startLength);
  if (start === null) {
    return null;
  }
  const format = pictureFormat(start, candidate.imageLength);
  if (format === null) {
    return null;
  }
  const startDimensions = format === 'png' ? pngDimensions(start) : jpegDimensions(start);
  if (startDimensions !== null && !dimensionsWithinLimit(startDimensions)) {
    return null;
  }
  const bytes =
    startLength === candidate.imageLength
      ? start
      : await readExact(readBytes, imageStart, candidate.imageLength);
  if (bytes === null || !pictureDimensionsWithinLimit(format, bytes)) {
    return null;
  }
  return { bytes, format };
}

export async function readMp3CoverPicture(readBytes: ReadBytes): Promise<Mp3CoverPicture | null> {
  const fallbacks: Array<Id3Frame> = [];
  const outcome = await walkId3Frames<Mp3CoverPicture | null>(readBytes, async (frame) => {
    const pictureId = frame.version === 2 ? 'PIC' : 'APIC';
    if (frame.id !== pictureId || frame.hasSpecialFlags || !canReadPictureFrame(frame)) {
      return { action: 'continue' };
    }
    const reader = createHeaderReader(readBytes, frame);
    const start = await parsePictureStart(reader, frame.version);
    if (start === null) {
      return { action: 'continue' };
    }
    if (start.kind !== 3) {
      fallbacks.push(frame);
      return { action: 'continue' };
    }
    const candidate = await completePictureCandidate(reader, frame, start);
    if (candidate === null) {
      return { action: 'continue' };
    }
    const kept = await readKeptPicture(readBytes, candidate);
    return kept === null ? { action: 'continue' } : { action: 'stop', value: kept };
  });

  if (outcome.status === 'stopped') {
    return outcome.value;
  }
  for (const frame of fallbacks) {
    const candidate = await readPictureCandidate(readBytes, frame);
    if (candidate === null) {
      continue;
    }
    const kept = await readKeptPicture(readBytes, candidate);
    if (kept !== null) {
      return kept;
    }
  }
  return null;
}
