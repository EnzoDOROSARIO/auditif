import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useActor } from '@xstate/react';
import { fbs } from 'fbtee';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BookId } from '../books/BookId.ts';
import { resumeBarMaxHeight } from '../player/resumeBarMaxHeight.ts';
import colors from '../ui/colors.ts';
import { FilledButton } from '../ui/FilledButton.tsx';
import { FloatingBottom } from '../ui/FloatingBottom.tsx';
import { RoundButton } from '../ui/RoundButton.tsx';
import { LibraryBookList } from './LibraryBookList.tsx';
import { libraryMachine } from './libraryMachine.ts';
import { LibraryMessageStrip, libraryMessageStripMaxHeight } from './LibraryMessageStrip.tsx';

type LibraryScreenProps = {
  readonly machine: typeof libraryMachine;
  readonly onOpenBook: (bookId: BookId) => void;
  readonly resumeBar: ReactNode;
};

const floatingBottomGap = 12;
const listBottomClearance = 24;

export function LibraryScreen({ machine, onOpenBook, resumeBar }: LibraryScreenProps) {
  const [snapshot, send] = useActor(machine);
  const insets = useSafeAreaInsets();
  const books = snapshot.context.books;
  const canImport = snapshot.matches('browsing');
  const hasResumeBar = Boolean(resumeBar);

  let message: ReactNode = null;
  if (snapshot.matches('importing')) {
    message = (
      <LibraryMessageStrip busy>
        <fbt desc="Import status that names the folder being imported">
          Importing <fbt:param name="folderTitle">{snapshot.context.pickedFolder.title}</fbt:param>
        </fbt>
      </LibraryMessageStrip>
    );
  } else if (snapshot.matches('browsing.cancelled')) {
    message = (
      <LibraryMessageStrip>
        <fbt desc="Quiet status shown after the folder picker is cancelled">
          No folder selected.
        </fbt>
      </LibraryMessageStrip>
    );
  } else if (snapshot.matches('browsing.noAudio')) {
    message = (
      <LibraryMessageStrip>
        <fbt desc="Status shown when the selected folder contains no audio files directly inside it">
          No audio files directly in this folder.
        </fbt>
      </LibraryMessageStrip>
    );
  } else if (snapshot.matches('browsing.importFailed')) {
    message = (
      <LibraryMessageStrip isError>
        <fbt desc="Error shown when a folder could not be imported">
          The folder could not be imported. Try again.
        </fbt>
      </LibraryMessageStrip>
    );
  }

  const hasMessage = message !== null;
  const listBottomPadding =
    insets.bottom +
    (hasMessage || hasResumeBar ? listBottomClearance : 0) +
    (hasMessage ? libraryMessageStripMaxHeight + (hasResumeBar ? floatingBottomGap : 0) : 0) +
    (hasResumeBar ? resumeBarMaxHeight : 0);

  let content: ReactNode = null;
  if (books.length > 0) {
    content = (
      <LibraryBookList
        books={books}
        contentPaddingBottom={listBottomPadding}
        onOpenBook={onOpenBook}
      />
    );
  } else if (snapshot.matches('loadFailed')) {
    content = (
      <View className="flex-1 items-center justify-center gap-4 px-6 pb-16">
        <Text
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          className="text-center text-lg text-secondary"
        >
          <fbt desc="Error shown when the saved books cannot be loaded">
            Your books could not be loaded.
          </fbt>
        </Text>
        <FilledButton onPress={() => send({ type: 'retry' })}>
          <Text className="text-base font-semibold text-background">
            <fbt desc="Button that retries loading the library">Try again</fbt>
          </Text>
        </FilledButton>
      </View>
    );
  } else if (snapshot.matches('browsing') || snapshot.matches('pickingFolder')) {
    content = (
      <View className="flex-1 items-center justify-center gap-6 px-6 pb-16">
        <Text className="text-center text-lg text-secondary">
          <fbt desc="Empty library message explaining there are no books and what to do next">
            No books yet. Each folder you import becomes a book.
          </fbt>
        </Text>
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
      </View>
    );
  }

  return (
    <View
      className="flex-1 bg-background"
      style={{
        paddingLeft: insets.left,
        paddingRight: insets.right,
        paddingTop: insets.top,
      }}
    >
      <View className="flex-row items-center justify-between gap-3 px-5 pt-4 pb-3">
        <Text
          accessibilityRole="header"
          className="flex-1 text-[2.125rem] font-bold tracking-tight text-foreground"
          numberOfLines={1}
        >
          <fbt desc="Title of the library screen">Auditif</fbt>
        </Text>
        <RoundButton
          disabled={!canImport}
          icon="plus"
          label={fbs('Import a folder', 'Primary button to import a folder of audiobooks')}
          onPress={() => send({ type: 'import' })}
        />
      </View>
      {content}
      {hasMessage || hasResumeBar ? (
        <FloatingBottom>
          {message}
          {resumeBar}
        </FloatingBottom>
      ) : null}
    </View>
  );
}
