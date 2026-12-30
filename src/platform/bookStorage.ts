import { Directory, File, Paths } from 'expo-file-system';
import { createAsyncLogic } from 'xstate';
import type { Book, NonEmptyArray, Track } from '../books/Book.ts';
import { sortInListeningOrder } from '../books/listeningOrder.ts';
import type { PickedAudioFolder } from '../library/PickedFolder.ts';

const manifestName = 'book.json';
const bookIdPattern = /^[0-9a-z]{8,32}$/;

type Manifest = {
  readonly fileNames: NonEmptyArray<string>;
  readonly title: string;
};

function getBooksDirectory(): Directory {
  return new Directory(Paths.document, 'books');
}

function getBookDirectory(bookId: string): Directory {
  return new Directory(Paths.document, 'books', bookId);
}

function createBookId(): string {
  const time = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 12).padEnd(10, '0');
  return `${time}${random}`;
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

function isUnknownArray(value: unknown): value is ReadonlyArray<unknown> {
  return Array.isArray(value);
}

function isSafeFileName(name: string): boolean {
  return (
    name.length > 0 && name !== '.' && name !== '..' && !name.includes('/') && !name.includes('\\')
  );
}

function parseManifest(text: string): Manifest | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }

  if (typeof value !== 'object' || value === null) {
    return null;
  }
  if (!('title' in value) || !('fileNames' in value)) {
    return null;
  }

  const { fileNames, title } = value;
  if (typeof title !== 'string' || !isUnknownArray(fileNames)) {
    return null;
  }

  const names: Array<string> = [];
  for (const fileName of fileNames) {
    if (typeof fileName !== 'string' || !isSafeFileName(fileName)) {
      return null;
    }
    names.push(fileName);
  }

  const [first, ...rest] = names;
  if (first === undefined) {
    return null;
  }
  return { fileNames: [first, ...rest], title };
}

function buildBook(bookId: string, manifest: Manifest): Book {
  const directory = getBookDirectory(bookId);
  const [first, ...rest] = manifest.fileNames;
  const makeTrack = (fileName: string): Track => ({
    fileName,
    uri: new File(directory, fileName).uri,
  });

  return {
    id: bookId,
    title: manifest.title,
    tracks: [makeTrack(first), ...rest.map((fileName) => makeTrack(fileName))],
  };
}

async function readManifest(file: File): Promise<Manifest | null> {
  try {
    return parseManifest(await file.text());
  } catch {
    return null;
  }
}

function importCancelledError(): Error {
  const error = new Error('Import cancelled');
  error.name = 'AbortError';
  return error;
}

function deleteDirectoryQuietly(directory: Directory): void {
  try {
    if (directory.exists) {
      directory.delete();
    }
  } catch {
    // The import failure is the error worth reporting.
  }
}

export const importFolder = createAsyncLogic<Book, PickedAudioFolder>({
  run: async ({ input, signal }) => {
    const booksDirectory = getBooksDirectory();
    booksDirectory.create({ idempotent: true, intermediates: true });

    const bookId = createBookId();
    const directory = getBookDirectory(bookId);
    const removeDirectory = () => deleteDirectoryQuietly(directory);
    signal.addEventListener('abort', removeDirectory, { once: true });

    try {
      if (signal.aborted) {
        throw importCancelledError();
      }
      directory.create();

      const fileNames: Array<string> = [];
      for (const [index, audioFile] of input.audioFiles.entries()) {
        if (signal.aborted) {
          throw importCancelledError();
        }
        const fileName = copiedFileName(index, audioFile.name);
        await new File(audioFile.uri).copy(new File(directory, fileName));
        if (signal.aborted) {
          throw importCancelledError();
        }
        fileNames.push(fileName);
      }

      if (signal.aborted) {
        throw importCancelledError();
      }
      const [first, ...rest] = fileNames;
      if (first === undefined) {
        throw new Error('A picked folder must contain an audio file');
      }

      const manifest: Manifest = { fileNames: [first, ...rest], title: input.title };
      await new File(directory, manifestName).write(JSON.stringify(manifest));
      if (signal.aborted) {
        throw importCancelledError();
      }
      return buildBook(bookId, manifest);
    } catch (error) {
      removeDirectory();
      throw error;
    } finally {
      signal.removeEventListener('abort', removeDirectory);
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

      const manifestFile = new File(entry, manifestName);
      if (!manifestFile.exists) {
        entry.delete();
        continue;
      }

      const manifest = await readManifest(manifestFile);
      if (manifest) {
        books.push(buildBook(entry.name, manifest));
      }
    }

    return sortInListeningOrder(books.map((book) => ({ book, name: book.title }))).map(
      ({ book }) => book,
    );
  },
});

export const loadBook = createAsyncLogic<Book | null, { bookId: string }>({
  run: async ({ input }) => {
    if (!bookIdPattern.test(input.bookId)) {
      return null;
    }

    const directory = getBookDirectory(input.bookId);
    if (!directory.exists) {
      return null;
    }

    const manifestFile = new File(directory, manifestName);
    if (!manifestFile.exists) {
      return null;
    }

    const manifest = await readManifest(manifestFile);
    return manifest ? buildBook(input.bookId, manifest) : null;
  },
});
