import { readExact, viewOf, walkId3Frames } from './mp3Id3Tag.ts';
import type { ReadBytes } from './mp3Id3Tag.ts';

export type { ReadBytes } from './mp3Id3Tag.ts';

const ALBUM_LIMIT = 4096;

const decodeAlbum = (data: Uint8Array): string | null => {
  if (data.length === 0) {
    return null;
  }
  const encoding = viewOf(data).getUint8(0);
  let payload = data.subarray(1);
  let label: string | undefined;
  if (encoding === 0) {
    label = 'windows-1252';
  } else if (encoding === 1) {
    if (payload.length >= 2) {
      const payloadView = viewOf(payload);
      const first = payloadView.getUint8(0);
      const second = payloadView.getUint8(1);
      const bigEndian = first === 0xfe && second === 0xff;
      label = bigEndian ? 'utf-16be' : 'utf-16le';
      if (bigEndian || (first === 0xff && second === 0xfe)) {
        payload = payload.subarray(2);
      }
    }
  } else if (encoding === 2) {
    label = 'utf-16be';
  } else if (encoding === 3) {
    label = 'utf8';
  }
  if (label === undefined) {
    return null;
  }
  const decoded = new TextDecoder(label).decode(payload);
  const terminator = decoded.indexOf('\0');
  const value = terminator === -1 ? decoded : decoded.slice(0, terminator);
  return value.trim() || null;
};

export async function readMp3AlbumTag(readBytes: ReadBytes): Promise<string | null> {
  const outcome = await walkId3Frames<string | null>(readBytes, async (frame) => {
    const albumId = frame.version === 2 ? 'TAL' : 'TALB';
    if (frame.id !== albumId) {
      return { action: 'continue' };
    }
    if (
      frame.size > ALBUM_LIMIT ||
      frame.dataOffset + frame.size > frame.tagEnd ||
      frame.hasSpecialFlags
    ) {
      return { action: 'stop', value: null };
    }
    const data = await readExact(readBytes, frame.dataOffset, frame.size);
    return { action: 'stop', value: data === null ? null : decodeAlbum(data) };
  });
  return outcome.status === 'stopped' ? outcome.value : null;
}
