import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useActor } from '@xstate/react';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import colors from '../ui/colors.ts';
import { FilledButton } from '../ui/FilledButton.tsx';
import { RowList } from '../ui/RowList.tsx';
import { libraryMachine } from './libraryMachine.ts';

type LibraryScreenProps = {
  readonly machine: typeof libraryMachine;
  readonly onOpenBook: (bookId: string) => void;
  readonly resumeBar: ReactNode;
};

type StatusMessageProps = {
  readonly children: ReactNode;
  readonly isError?: boolean;
};

function StatusMessage({ children, isError = false }: StatusMessageProps) {
  return (
    <Text
      accessibilityLiveRegion="polite"
      accessibilityRole={isError ? 'alert' : undefined}
      className="text-base text-foreground/70"
    >
      {children}
    </Text>
  );
}

export function LibraryScreen({ machine, onOpenBook, resumeBar }: LibraryScreenProps) {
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
      <View className="flex-1 pt-4 pb-6">
        <Text
          accessibilityRole="header"
          className="px-6 text-4xl font-semibold tracking-tight text-foreground"
        >
          <fbt desc="Title of the library screen">Auditif</fbt>
        </Text>

        <View className="flex-1 pt-10">
          {books.length > 0 ? (
            <RowList
              rows={books.map((book) => ({
                key: book.id,
                label: book.title,
                onPress: () => onOpenBook(book.id),
              }))}
            />
          ) : snapshot.matches('loadFailed') ? (
            <View className="flex-1 justify-center px-6 pb-16">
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
            <View className="flex-1 justify-center px-6 pb-16">
              <Text className="text-lg text-foreground/70">
                <fbt desc="Empty library message explaining there are no books and what to do next">
                  No books yet. Import a folder to add one.
                </fbt>
              </Text>
            </View>
          ) : null}
        </View>

        <View className="gap-4 px-6 pt-4">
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
            <FilledButton onPress={() => send({ type: 'retry' })}>
              <Text className="text-base font-semibold text-background">
                <fbt desc="Button that retries loading the library">Try again</fbt>
              </Text>
            </FilledButton>
          ) : snapshot.matches('browsing') || snapshot.matches('pickingFolder') ? (
            <FilledButton onPress={() => send({ type: 'import' })}>
              <MaterialCommunityIcons
                aria-hidden
                color={colors.background}
                name="folder-plus-outline"
                size={24}
              />
              <Text className="text-base font-semibold text-background">
                <fbt desc="Primary button to import a folder of audiobooks">Import a folder</fbt>
              </Text>
            </FilledButton>
          ) : null}
        </View>
      </View>
      {resumeBar ? <View className="pb-4">{resumeBar}</View> : null}
    </View>
  );
}
