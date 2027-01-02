type NativeDirectory = {
  create(options?: { readonly idempotent?: boolean; readonly intermediates?: boolean }): void;
  readonly uri: string;
};

type NativeFile = {
  create(options?: { readonly overwrite?: boolean }): void;
  delete(): void;
  readonly exists: boolean;
  write(content: Uint8Array): Promise<void>;
};

type NativeFileSystem = {
  readonly cacheDirectory: string;
  readonly FileSystemDirectory: new (uri: string) => NativeDirectory;
  readonly FileSystemFile: new (uri: string) => NativeFile;
  pickDirectoryAsync: (initialUri?: string) => Promise<NativeDirectory>;
};

const folderName = 'Smoke Book';
const encodedFolder = encodeURIComponent(folderName);
const chapterNames = ['Chapter 1.mp3', 'Chapter 2.mp3'] as const;

function isNativeFileSystem(value: unknown): value is NativeFileSystem {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return (
    'cacheDirectory' in value &&
    typeof value.cacheDirectory === 'string' &&
    'FileSystemDirectory' in value &&
    typeof value.FileSystemDirectory === 'function' &&
    'FileSystemFile' in value &&
    typeof value.FileSystemFile === 'function'
  );
}

function getFileSystem(): NativeFileSystem {
  const modules: unknown = globalThis.expo.modules;
  const fileSystem: unknown =
    typeof modules === 'object' && modules !== null && 'FileSystem' in modules
      ? modules.FileSystem
      : undefined;
  if (!isNativeFileSystem(fileSystem)) {
    throw new Error('Missing Expo FileSystem module');
  }
  return fileSystem;
}

const fileSystem = getFileSystem();

const serverUrl: unknown = process.env['EXPO_PUBLIC_SMOKE_FOLDER_URL'];
if (typeof serverUrl !== 'string' || serverUrl === '') {
  throw new Error('EXPO_PUBLIC_SMOKE_FOLDER_URL is not set');
}

const folderUri = new URL(encodedFolder, fileSystem.cacheDirectory).href;

async function pickServedSmokeBook(): Promise<NativeDirectory> {
  const directory = new fileSystem.FileSystemDirectory(folderUri);
  directory.create({ idempotent: true, intermediates: true });
  for (const name of chapterNames) {
    const response = await fetch(`${serverUrl}/${encodedFolder}/${encodeURIComponent(name)}`);
    if (!response.ok) {
      throw new Error(`HTTP ${String(response.status)} for ${name}`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const file = new fileSystem.FileSystemFile(
      new URL(encodeURIComponent(name), `${folderUri}/`).href,
    );
    if (file.exists) {
      file.delete();
    }
    file.create({ overwrite: true });
    await file.write(bytes);
  }
  return directory;
}

fileSystem.pickDirectoryAsync = pickServedSmokeBook;
export default fileSystem;
