import { Directory, File, FileMode, Paths, type FileHandle } from 'expo-file-system';
import { createAsyncLogic } from 'xstate';
import type { Book, Chapter } from '../books/Book.ts';
import { bookIdSchema, type BookId } from '../books/BookId.ts';
import { fileUriSchema, type FileUri } from '../books/FileUri.ts';
import { sortInListeningOrder, stripAudioExtension } from '../books/listeningOrder.ts';
import { readMp3AlbumTag } from '../books/mp3AlbumTag.ts';
import { readMp3CoverPicture } from '../books/mp3CoverPicture.ts';
import type { ReadBytes } from '../books/mp3Id3Tag.ts';
import type { PickedAudioFolder } from '../library/PickedFolder.ts';
import { z } from '../zod.ts';

const manifestName = 'book.json';
const coverFileNames = ['cover.jpg', 'cover.png'] as const;
const coverTempName = 'cover.tmp';

const pendingCoverReads = new Map<BookId, Promise<FileUri | null>>();

const storedChapterSchema = z.object({
  fileName: z.string(),
  name: z.string(),
});

const manifestSchema = z.object({
  chapters: z.tuple([storedChapterSchema], storedChapterSchema),
  title: z.string(),
});

type StoredChapter = z.infer<typeof storedChapterSchema>;
type Manifest = z.infer<typeof manifestSchema>;

function getBooksDirectory(): Directory {
  return new Directory(Paths.document, 'books');
}

function getBookDirectory(bookId: BookId): Directory {
  return new Directory(Paths.document, 'books', bookId);
}

function createBookId(): BookId {
  const time = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 12).padEnd(10, '0');
  return bookIdSchema.parse(`${time}${random}`);
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) {
    return '';
  }
  const extension = name.slice(dot);
  return /^\.[a-z0-9]+$/i.test(extension) ? extension : '';
}

function copiedFileName(index: number, sourceName: string): string {
  return `${String(index + 1).padStart(3, '0')}${extensionOf(sourceName)}`;
}

function parseManifest(text: string): Manifest | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = manifestSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function buildBook(bookId: BookId, manifest: Manifest, coverUri: FileUri | null): Book {
  const directory = getBookDirectory(bookId);
  const [first, ...rest] = manifest.chapters;
  const makeChapter = (chapter: StoredChapter): Chapter => ({
    name: chapter.name,
    uri: fileUriSchema.parse(new File(directory, chapter.fileName).uri),
  });

  return {
    chapters: [makeChapter(first), ...rest.map((chapter) => makeChapter(chapter))],
    coverUri,
    id: bookId,
    title: manifest.title,
  };
}

async function readManifest(file: File): Promise<Manifest | null> {
  try {
    return parseManifest(await file.text());
  } catch {
    return null;
  }
}

function deleteDirectoryQuietly(directory: Directory): void {
  try {
    if (directory.exists) {
      directory.delete();
    }
  } catch {
    return;
  }
}

function closeHandleQuietly(handle: FileHandle | null): void {
  try {
    handle?.close();
  } catch {
    return;
  }
}

async function readMp3FromFile<T>(
  file: File,
  read: (readBytes: ReadBytes) => Promise<T | null>,
): Promise<T | null> {
  let handle: FileHandle | null = null;
  try {
    handle = file.open(FileMode.ReadOnly);
    const openHandle = handle;
    return await read(async (offset, length) => {
      openHandle.offset = offset;
      return await openHandle.readBytes(length);
    });
  } catch {
    return null;
  } finally {
    closeHandleQuietly(handle);
  }
}

function existingCoverUri(directory: Directory): FileUri | null {
  for (const fileName of coverFileNames) {
    try {
      const file = new File(directory, fileName);
      if (file.exists) {
        return fileUriSchema.parse(file.uri);
      }
    } catch {
      return null;
    }
  }
  return null;
}

async function writeCoverFile(
  bookId: BookId,
  firstChapterFileName: string,
): Promise<FileUri | null> {
  if (extensionOf(firstChapterFileName).toLowerCase() !== '.mp3') {
    return null;
  }
  const directory = getBookDirectory(bookId);
  const picture = await readMp3FromFile(
    new File(directory, firstChapterFileName),
    readMp3CoverPicture,
  );
  if (picture === null) {
    return null;
  }
  const finalFile = new File(directory, picture.format === 'png' ? 'cover.png' : 'cover.jpg');
  const temporaryFile = new File(directory, coverTempName);
  try {
    if (temporaryFile.exists) {
      temporaryFile.delete();
    }
    await temporaryFile.write(picture.bytes);
    await temporaryFile.move(finalFile, { overwrite: true });
    return fileUriSchema.parse(finalFile.uri);
  } catch {
    try {
      if (temporaryFile.exists) {
        temporaryFile.delete();
      }
    } catch {
      return null;
    }
    return null;
  }
}

function coverUriForBook(bookId: BookId, firstChapterFileName: string): Promise<FileUri | null> {
  const directory = getBookDirectory(bookId);
  const existing = existingCoverUri(directory);
  if (existing !== null) {
    return Promise.resolve(existing);
  }
  const pending = pendingCoverReads.get(bookId);
  if (pending) {
    return pending;
  }
  const promise = writeCoverFile(bookId, firstChapterFileName)
    .catch(() => null)
    .finally(() => {
      if (pendingCoverReads.get(bookId) === promise) {
        pendingCoverReads.delete(bookId);
      }
    });
  pendingCoverReads.set(bookId, promise);
  return promise;
}

export const importFolder = createAsyncLogic<Book, PickedAudioFolder>({
  run: async ({ input, signal }) => {
    const booksDirectory = getBooksDirectory();
    booksDirectory.create({ idempotent: true, intermediates: true });

    const bookId = createBookId();
    const directory = getBookDirectory(bookId);
    try {
      directory.create();

      const chapters: Array<StoredChapter> = [];
      for (const [index, audioFile] of input.audioFiles.entries()) {
        const fileName = copiedFileName(index, audioFile.name);
        await new File(audioFile.uri).copy(new File(directory, fileName));
        if (signal.aborted) {
          throw new Error('Import cancelled');
        }
        chapters.push({ fileName, name: stripAudioExtension(audioFile.name) });
      }

      const [first, ...rest] = chapters;
      if (first === undefined) {
        throw new Error('A picked folder must contain an audio file');
      }

      let title = input.title;
      if (extensionOf(input.audioFiles[0].name).toLowerCase() === '.mp3') {
        const album = await readMp3FromFile(new File(directory, first.fileName), readMp3AlbumTag);
        if (album !== null) {
          title = album;
        }
      }

      const manifest: Manifest = { chapters: [first, ...rest], title };
      await new File(directory, manifestName).write(JSON.stringify(manifest));
      if (signal.aborted) {
        throw new Error('Import cancelled');
      }
      const coverUri = await coverUriForBook(bookId, first.fileName);
      if (signal.aborted) {
        throw new Error('Import cancelled');
      }
      return buildBook(bookId, manifest, coverUri);
    } catch (error) {
      deleteDirectoryQuietly(directory);
      throw error;
    }
  },
});

export const loadBooks = createAsyncLogic<ReadonlyArray<Book>, void>({
  run: async () => {
    const directory = getBooksDirectory();
    if (!directory.exists) {
      return [];
    }

    const books: Array<Book> = [];
    for (const entry of directory.list()) {
      if (!('list' in entry)) {
        continue;
      }
      try {
        const manifestFile = new File(entry, manifestName);
        if (!manifestFile.exists) {
          deleteDirectoryQuietly(entry);
          continue;
        }

        const bookId = bookIdSchema.safeParse(entry.name);
        if (!bookId.success) {
          continue;
        }

        const manifest = await readManifest(manifestFile);
        if (manifest) {
          const coverUri = await coverUriForBook(bookId.data, manifest.chapters[0].fileName);
          books.push(buildBook(bookId.data, manifest, coverUri));
        }
      } catch {
        continue;
      }
    }

    return sortInListeningOrder(books.map((book) => ({ book, name: book.title }))).map(
      ({ book }) => book,
    );
  },
});

export async function readStoredBook(bookId: BookId): Promise<Book | null> {
  const directory = getBookDirectory(bookId);
  if (!directory.exists) {
    return null;
  }

  const manifestFile = new File(directory, manifestName);
  if (!manifestFile.exists) {
    return null;
  }

  const manifest = await readManifest(manifestFile);
  if (manifest === null) {
    return null;
  }
  const coverUri = await coverUriForBook(bookId, manifest.chapters[0].fileName);
  return buildBook(bookId, manifest, coverUri);
}

export const loadBook = createAsyncLogic<Book | null, { bookId: BookId | null }>({
  run: async ({ input }) => (input.bookId === null ? null : readStoredBook(input.bookId)),
});
