import { readExact, walkId3Frames } from './mp3Id3Tag.ts';
import type { Id3Frame, ReadBytes } from './mp3Id3Tag.ts';

export type { ReadBytes } from './mp3Id3Tag.ts';

const MAX_COVER_BYTES = 10 * 1024 * 1024;
const MAX_PICTURE_HEADER_BYTES = 64 * 1024;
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

const matchesPrefix = (bytes: Uint8Array, prefix: Uint8Array): boolean => {
  for (let index = 0; index < prefix.length; index += 1) {
    if (bytes[index] !== prefix[index]) {
      return false;
    }
  }
  return true;
};

const pictureFormat = (signature: Uint8Array, imageLength: number): 'jpeg' | 'png' | null => {
  if (imageLength >= PNG_SIGNATURE.length && matchesPrefix(signature, PNG_SIGNATURE)) {
    return 'png';
  }
  if (imageLength >= JPEG_SIGNATURE.length && matchesPrefix(signature, JPEG_SIGNATURE)) {
    return 'jpeg';
  }
  return null;
};

async function readPictureCandidate(
  readBytes: ReadBytes,
  frame: Id3Frame,
): Promise<PictureCandidate | null> {
  if (
    frame.dataOffset + frame.size > frame.tagEnd ||
    frame.size > MAX_COVER_BYTES + MAX_PICTURE_HEADER_BYTES
  ) {
    return null;
  }

  let position = 0;
  const readOne = async (): Promise<number | null> => {
    if (position >= frame.size || position > MAX_PICTURE_HEADER_BYTES) {
      return null;
    }
    const bytes = await readExact(readBytes, frame.dataOffset + position, 1);
    if (bytes === null) {
      return null;
    }
    position += 1;
    return bytes[0];
  };

  const encoding = await readOne();
  if (encoding === null || encoding > 3) {
    return null;
  }

  if (frame.version === 2) {
    if (position + 3 > frame.size) {
      return null;
    }
    const formatBytes = await readExact(readBytes, frame.dataOffset + position, 3);
    if (formatBytes === null) {
      return null;
    }
    position += 3;
  } else {
    while (true) {
      const byte = await readOne();
      if (byte === null) {
        return null;
      }
      if (byte === 0) {
        break;
      }
    }
  }

  const kind = await readOne();
  if (kind === null) {
    return null;
  }

  let terminated = false;
  if (encoding === 0 || encoding === 3) {
    while (position < frame.size && position <= MAX_PICTURE_HEADER_BYTES) {
      const byte = await readOne();
      if (byte === null) {
        return null;
      }
      if (byte === 0) {
        terminated = true;
        break;
      }
    }
  } else {
    while (position + 1 < frame.size && position + 1 <= MAX_PICTURE_HEADER_BYTES) {
      const bytes = await readExact(readBytes, frame.dataOffset + position, 2);
      if (bytes === null) {
        return null;
      }
      position += 2;
      if (bytes[0] === 0 && bytes[1] === 0) {
        terminated = true;
        break;
      }
    }
  }

  if (!terminated) {
    return null;
  }
  const imageOffset = position;
  const imageLength = frame.size - imageOffset;
  if (imageLength <= 0 || imageLength > MAX_COVER_BYTES) {
    return null;
  }
  return {
    dataOffset: frame.dataOffset,
    imageLength,
    imageOffset,
    kind,
  };
}

async function readKeptPicture(
  readBytes: ReadBytes,
  candidate: PictureCandidate,
): Promise<Mp3CoverPicture | null> {
  const imageStart = candidate.dataOffset + candidate.imageOffset;
  const signature = await readExact(readBytes, imageStart, Math.min(8, candidate.imageLength));
  if (signature === null) {
    return null;
  }
  const format = pictureFormat(signature, candidate.imageLength);
  if (format === null) {
    return null;
  }
  const bytes =
    candidate.imageLength === signature.length
      ? signature
      : await readExact(readBytes, imageStart, candidate.imageLength);
  if (bytes === null) {
    return null;
  }
  return { bytes, format };
}

export async function readMp3CoverPicture(readBytes: ReadBytes): Promise<Mp3CoverPicture | null> {
  const fallbacks: Array<PictureCandidate> = [];
  const outcome = await walkId3Frames<Mp3CoverPicture | null>(readBytes, async (frame) => {
    const pictureId = frame.version === 2 ? 'PIC' : 'APIC';
    if (frame.id !== pictureId) {
      return { action: 'continue' };
    }
    if (frame.hasSpecialFlags) {
      return { action: 'stop', value: null };
    }
    const candidate = await readPictureCandidate(readBytes, frame);
    if (candidate === null) {
      return { action: 'continue' };
    }
    if (candidate.kind === 3) {
      const kept = await readKeptPicture(readBytes, candidate);
      return kept === null ? { action: 'continue' } : { action: 'stop', value: kept };
    }
    fallbacks.push(candidate);
    return { action: 'continue' };
  });

  if (outcome.status === 'stopped') {
    return outcome.value;
  }
  if (outcome.status === 'refused') {
    return null;
  }
  for (const candidate of fallbacks) {
    const kept = await readKeptPicture(readBytes, candidate);
    if (kept !== null) {
      return kept;
    }
  }
  return null;
}
