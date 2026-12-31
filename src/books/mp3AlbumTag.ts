import { readExact, walkId3Frames } from './mp3Id3Tag.ts';
import type { ReadBytes } from './mp3Id3Tag.ts';

export type { ReadBytes } from './mp3Id3Tag.ts';

const ALBUM_LIMIT = 4096;
const ENCODING_LABELS = ['windows-1252', undefined, 'utf-16be', 'utf8'];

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
