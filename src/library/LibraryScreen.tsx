import { useActor } from '@xstate/react';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Book } from '../books/Book.ts';
import { FolderPlusIcon } from '../ui/FolderPlusIcon.tsx';
import { libraryMachine } from './libraryMachine.ts';

type LibraryScreenProps = {
  readonly machine: typeof libraryMachine;
  readonly onOpenBook: (bookId: string) => void;
};

type PrimaryButtonProps = {
  readonly children: ReactNode;
  readonly onPress: () => void;
};

function PrimaryButton({ children, onPress }: PrimaryButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-14 flex-row items-center justify-center gap-2 rounded-2xl bg-accent px-5 py-3 active:opacity-80"
      onPress={onPress}
    >
      {children}
    </Pressable>
  );
}

type StatusMessageProps = {
  readonly children: ReactNode;
  readonly isError?: boolean;
};

function StatusMessage({ children, isError = false }: StatusMessageProps) {
  return (
    <Text
      accessibilityLiveRegion="polite"
      accessibilityRole={isError ? 'alert' : undefined}
      className="pb-4 text-base text-foreground/70"
    >
      {children}
    </Text>
  );
}

type BookListProps = {
  readonly books: ReadonlyArray<Book>;
  readonly onOpenBook: (bookId: string) => void;
};

function BookList({ books, onOpenBook }: BookListProps) {
  return (
    <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
      {books.map((book, index) => (
        <Pressable
          accessibilityRole="button"
          className={
            index < books.length - 1
              ? 'min-h-14 justify-center border-b border-border py-4 active:bg-muted'
              : 'min-h-14 justify-center py-4 active:bg-muted'
          }
          key={book.id}
          onPress={() => onOpenBook(book.id)}
        >
          <Text className="text-lg text-foreground">{book.title}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

export function LibraryScreen({ machine, onOpenBook }: LibraryScreenProps) {
  const [snapshot, send] = useActor(machine);
  const insets = useSafeAreaInsets();
  const books = snapshot.context.books;

  return (
    <View
      className="flex-1 bg-background"
      style={{
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
        paddingRight: insets.right,
        paddingTop: insets.top,
      }}
    >
      <View className="flex-1 px-6 pt-4 pb-6">
        <Text
          accessibilityRole="header"
          className="text-4xl font-semibold tracking-tight text-foreground"
        >
          <fbt desc="Title of the library screen">Auditif</fbt>
        </Text>

        <View className="flex-1 pt-10">
          {books.length > 0 ? (
            <BookList books={books} onOpenBook={onOpenBook} />
          ) : snapshot.matches('loadFailed') ? (
            <View className="flex-1 justify-center pb-16">
              <Text
                accessibilityLiveRegion="polite"
                accessibilityRole="alert"
                className="text-lg text-foreground/70"
              >
                <fbt desc="Error shown when the saved books cannot be loaded">
                  Your books could not be loaded.
                </fbt>
              </Text>
            </View>
          ) : snapshot.matches('browsing.idle') || snapshot.matches('pickingFolder') ? (
            <View className="flex-1 justify-center pb-16">
              <Text className="text-lg text-foreground/70">
                <fbt desc="Empty library message explaining there are no books and what to do next">
                  No books yet. Import a folder to add one.
                </fbt>
              </Text>
            </View>
          ) : null}
        </View>

        <View className="pt-4">
          {snapshot.matches('browsing.cancelled') ? (
            <StatusMessage>
              <fbt desc="Quiet status shown after the folder picker is cancelled">
                No folder selected.
              </fbt>
            </StatusMessage>
          ) : null}
          {snapshot.matches('browsing.noAudio') ? (
            <StatusMessage>
              <fbt desc="Status shown when the selected folder contains no audio files directly inside it">
                No audio files directly in this folder.
              </fbt>
            </StatusMessage>
          ) : null}
          {snapshot.matches('browsing.importFailed') ? (
            <StatusMessage isError>
              <fbt desc="Error shown when a folder could not be imported">
                The folder could not be imported. Try again.
              </fbt>
            </StatusMessage>
          ) : null}

          {snapshot.matches('importing') ? (
            <View className="min-h-14 justify-center rounded-2xl bg-muted px-5 py-3">
              <Text
                accessibilityLiveRegion="polite"
                accessibilityRole="alert"
                accessibilityState={{ busy: true }}
                aria-busy={true}
                className="text-center text-base font-medium text-foreground"
              >
                <fbt desc="Import status that names the folder being imported">
                  Importing{' '}
                  <fbt:param name="folderTitle">{snapshot.context.pickedFolder.title}</fbt:param>
                </fbt>
              </Text>
            </View>
          ) : snapshot.matches('loadFailed') ? (
            <PrimaryButton onPress={() => send({ type: 'retry' })}>
              <Text className="text-base font-semibold text-background">
                <fbt desc="Button that retries loading the library">Try again</fbt>
              </Text>
            </PrimaryButton>
          ) : snapshot.matches('browsing') || snapshot.matches('pickingFolder') ? (
            <PrimaryButton onPress={() => send({ type: 'import' })}>
              <FolderPlusIcon />
              <Text className="text-base font-semibold text-background">
                <fbt desc="Primary button to import a folder of audiobooks">Import a folder</fbt>
              </Text>
            </PrimaryButton>
          ) : null}
        </View>
      </View>
    </View>
  );
}
