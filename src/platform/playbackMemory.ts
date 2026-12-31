import { File, Paths } from 'expo-file-system';
import { createAsyncLogic } from 'xstate';
import type { Book } from '../books/Book.ts';
import { bookIdSchema, type BookId } from '../books/BookId.ts';
import { chapterAt, chapterIndexIn } from '../books/ChapterIndex.ts';
import { normalSpeed, playbackSpeedSchema, type PlaybackSpeed } from '../player/playbackSpeed.ts';
import type { RestoredPlayback, SavedPlayback } from '../player/savedPlayback.ts';
import { secondsSchema, type Seconds } from '../player/seconds.ts';
import { z } from '../zod.ts';
import { readStoredBook } from './bookStorage.ts';

const anyNumberSchema = z.custom<number>((value) => typeof value === 'number');

const rawPlaybackSchema = z.object({
  bookId: z.string(),
  chapterIndex: anyNumberSchema,
  duration: anyNumberSchema.nullable(),
  position: anyNumberSchema,
});

const storedRecordSchema = z.object({
  playback: rawPlaybackSchema.nullable(),
  sequence: z.int().nonnegative(),
  speed: z.unknown().optional(),
});

type RawPlayback = z.infer<typeof rawPlaybackSchema>;
type StoredRecord = {
  readonly playback: RawPlayback | null;
  readonly sequence: number;
  readonly speed: PlaybackSpeed;
};

const playbackFileNames = ['playback-0.json', 'playback-1.json'] as const;

let newestRecord: StoredRecord | null | undefined;

function parseStoredRecord(text: string): StoredRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = storedRecordSchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  const speed = playbackSpeedSchema.safeParse(parsed.data.speed);
  return {
    playback: parsed.data.playback,
    sequence: parsed.data.sequence,
    speed: speed.success ? speed.data : normalSpeed,
  };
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

function samePlayback(left: RawPlayback | null, right: RawPlayback | null): boolean {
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

function hasUsableProgress({ duration, position }: RawPlayback): boolean {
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

async function readPlaybackBook(bookId: BookId): Promise<Book | null> {
  try {
    return await readStoredBook(bookId);
  } catch {
    return null;
  }
}

export const restorePlayback = createAsyncLogic<RestoredPlayback | null, void>({
  run: async () => {
    const newest = loadNewestRecord();
    if (newest === null || newest.playback === null) {
      return null;
    }
    const { playback } = newest;
    if (!hasUsableProgress(playback)) {
      return null;
    }

    const bookId = bookIdSchema.safeParse(playback.bookId);
    const position = secondsSchema.safeParse(playback.position);
    if (!bookId.success || !position.success) {
      return null;
    }
    let duration: Seconds | null = null;
    if (playback.duration !== null) {
      const parsedDuration = secondsSchema.safeParse(playback.duration);
      if (!parsedDuration.success) {
        return null;
      }
      duration = parsedDuration.data;
    }

    const book = await readPlaybackBook(bookId.data);
    if (book === null) {
      return null;
    }

    const chapterIndex = chapterIndexIn(book, playback.chapterIndex);
    if (chapterIndex === null) {
      return null;
    }
    const chapter = chapterAt(book, chapterIndex);
    if (!chapterFileExists(chapter.uri)) {
      return null;
    }

    return {
      book,
      chapterIndex,
      duration,
      position: position.data,
    };
  },
});

function playbackFileName(sequence: number): (typeof playbackFileNames)[number] {
  return sequence % 2 === 0 ? playbackFileNames[0] : playbackFileNames[1];
}

function writeRecord(fileName: string, record: StoredRecord): boolean {
  try {
    new File(Paths.document, fileName).writeSync(JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

export function savedSpeed(): PlaybackSpeed {
  return loadNewestRecord()?.speed ?? normalSpeed;
}

export function rememberPlayback(playback: SavedPlayback | null, speed: PlaybackSpeed): void {
  const newest = loadNewestRecord();
  if (newest !== null && newest.speed === speed && samePlayback(newest.playback, playback)) {
    return;
  }

  const sequence = (newest?.sequence ?? 0) + 1;
  const record: StoredRecord = { playback, sequence, speed };
  const fileNames = newest === null ? playbackFileNames : [playbackFileName(sequence)];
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
