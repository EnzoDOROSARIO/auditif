import { File, Paths } from 'expo-file-system';
import { createAsyncLogic } from 'xstate';
import type { Book } from '../books/Book.ts';
import type { RestoredPlayback, SavedPlayback } from '../player/savedPlayback.ts';
import { readStoredBook } from './bookStorage.ts';

type StoredRecord = {
  readonly playback: SavedPlayback | null;
  readonly sequence: number;
};

const playbackFileNames = ['playback-0.json', 'playback-1.json'] as const;

let newestRecord: StoredRecord | null | undefined;

function parseSavedPlayback(value: unknown): SavedPlayback | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  if (
    !('bookId' in value) ||
    !('chapterIndex' in value) ||
    !('duration' in value) ||
    !('position' in value)
  ) {
    return null;
  }
  const { bookId, chapterIndex, duration, position } = value;
  if (
    typeof bookId !== 'string' ||
    typeof chapterIndex !== 'number' ||
    (duration !== null && typeof duration !== 'number') ||
    typeof position !== 'number'
  ) {
    return null;
  }
  return { bookId, chapterIndex, duration, position };
}

function parseStoredRecord(text: string): StoredRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  if (!('sequence' in value) || !('playback' in value)) {
    return null;
  }
  const { playback, sequence } = value;
  if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence < 0) {
    return null;
  }
  if (playback === null) {
    return { playback: null, sequence };
  }
  const savedPlayback = parseSavedPlayback(playback);
  return savedPlayback === null ? null : { playback: savedPlayback, sequence };
}

function readStoredRecord(fileName: string): StoredRecord | null {
  try {
    const file = new File(Paths.document, fileName);
    if (!file.exists) {
      return null;
    }
    return parseStoredRecord(file.textSync());
  } catch {
    return null;
  }
}

function loadNewestRecord(): StoredRecord | null {
  if (newestRecord !== undefined) {
    return newestRecord;
  }
  let newest: StoredRecord | null = null;
  for (const fileName of playbackFileNames) {
    const record = readStoredRecord(fileName);
    if (record !== null && (newest === null || record.sequence > newest.sequence)) {
      newest = record;
    }
  }
  newestRecord = newest;
  return newest;
}

function samePlayback(left: SavedPlayback | null, right: SavedPlayback | null): boolean {
  if (left === null || right === null) {
    return left === right;
  }
  return (
    left.bookId === right.bookId &&
    left.chapterIndex === right.chapterIndex &&
    left.duration === right.duration &&
    left.position === right.position
  );
}

function hasUsableProgress({ duration, position }: SavedPlayback): boolean {
  if (!Number.isFinite(position) || position < 0) {
    return false;
  }
  if (duration === null) {
    return true;
  }
  return Number.isFinite(duration) && duration > 0 && position <= duration;
}

function chapterFileExists(uri: string): boolean {
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
}

async function readPlaybackBook(bookId: string): Promise<Book | null> {
  try {
    return await readStoredBook(bookId);
  } catch {
    return null;
  }
}

export const restorePlayback = createAsyncLogic<RestoredPlayback | null, void>({
  run: async () => {
    const playback = loadNewestRecord()?.playback ?? null;
    if (playback === null || !hasUsableProgress(playback)) {
      return null;
    }

    const book = await readPlaybackBook(playback.bookId);
    if (book === null) {
      return null;
    }

    const { chapterIndex } = playback;
    if (
      !Number.isInteger(chapterIndex) ||
      chapterIndex < 0 ||
      chapterIndex >= book.chapters.length
    ) {
      return null;
    }
    const chapter = book.chapters[chapterIndex];
    if (!chapterFileExists(chapter.uri)) {
      return null;
    }

    return {
      book,
      chapterIndex,
      duration: playback.duration,
      position: playback.position,
    };
  },
});

function writeRecord(fileName: string, record: StoredRecord): boolean {
  try {
    new File(Paths.document, fileName).writeSync(JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

export function rememberPlayback(playback: SavedPlayback | null): void {
  const newest = loadNewestRecord();
  if (newest !== null && samePlayback(newest.playback, playback)) {
    return;
  }

  const sequence = (newest?.sequence ?? 0) + 1;
  const record: StoredRecord = { playback, sequence };
  const fileNames = newest === null ? playbackFileNames : [playbackFileNames[sequence % 2]];
  let written = false;
  for (const fileName of fileNames) {
    if (writeRecord(fileName, record)) {
      written = true;
    }
  }
  if (written) {
    newestRecord = record;
  }
}
