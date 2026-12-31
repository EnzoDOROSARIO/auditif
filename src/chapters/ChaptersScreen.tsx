import { useActor } from '@xstate/react';
import { fbs } from 'fbtee';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Book } from '../books/Book.ts';
import type { BookId } from '../books/BookId.ts';
import { chapterEntries, type ChapterIndex } from '../books/ChapterIndex.ts';
import { resumeBarMaxHeight } from '../player/resumeBarMaxHeight.ts';
import { AlertMessage } from '../ui/AlertMessage.tsx';
import { BookCover } from '../ui/BookCover.tsx';
import { FilledButton } from '../ui/FilledButton.tsx';
import { FloatingBottom } from '../ui/FloatingBottom.tsx';
import { RoundButton } from '../ui/RoundButton.tsx';
import { RowList } from '../ui/RowList.tsx';
import type { ChaptersMachine } from './chaptersMachine.ts';

const resumeBarClearance = 16;

type ChaptersScreenProps = {
  readonly bookId: BookId | null;
  readonly machine: ChaptersMachine;
  readonly onBack: () => void;
  readonly onOpenChapter: (book: Book, chapterIndex: ChapterIndex) => void;
  readonly resumeBar: ReactNode;
};

export function ChaptersScreen({
  bookId,
  machine,
  onBack,
  onOpenChapter,
  resumeBar,
}: ChaptersScreenProps) {
  const [snapshot, send] = useActor(machine, { input: { bookId } });
  const insets = useSafeAreaInsets();

  let content: ReactNode = null;
  if (snapshot.matches('bookMissing')) {
    content = (
      <AlertMessage>
        <fbt desc="Message when the opened book is no longer in the library">
          This book is no longer in the app.
        </fbt>
      </AlertMessage>
    );
  } else if (snapshot.matches('bookFailed')) {
    content = (
      <>
        <AlertMessage>
          <fbt desc="Error message when the book details cannot be loaded">
            This book could not be opened.
          </fbt>
        </AlertMessage>
        <FilledButton onPress={() => send({ type: 'retry' })}>
          <Text className="text-base font-semibold text-background">
            <fbt desc="Button to try loading or playing again">Try again</fbt>
          </Text>
        </FilledButton>
      </>
    );
  } else if (snapshot.matches('choosingChapter')) {
    const { book } = snapshot.context;
    content = (
      <RowList
        contentPaddingBottom={
          resumeBar ? insets.bottom + 8 + resumeBarMaxHeight + resumeBarClearance : insets.bottom
        }
        header={
          <View className="gap-5 px-5 pb-4" style={{ paddingTop: insets.top + 72 }}>
            <BookCover className="size-32 rounded-xl" uri={book.coverUri} />
            <Text
              accessibilityRole="header"
              className="text-3xl font-bold tracking-tight text-foreground"
              numberOfLines={4}
            >
              {book.title}
            </Text>
          </View>
        }
        rows={chapterEntries(book).map(({ chapter, index }) => ({
          key: String(index),
          label: chapter.name,
          onPress: () => onOpenChapter(book, index),
        }))}
      />
    );
  }

  return (
    <View
      className="flex-1 bg-background"
      style={{ paddingLeft: insets.left, paddingRight: insets.right }}
    >
      {snapshot.matches('choosingChapter') ? (
        content
      ) : content ? (
        <View
          className="flex-1 items-center justify-center gap-6 px-6"
          style={{ paddingBottom: insets.bottom + 64, paddingTop: insets.top }}
        >
          {content}
        </View>
      ) : null}
      <View
        className="absolute inset-x-0 top-0 z-10 bg-background"
        pointerEvents="none"
        style={{ height: insets.top }}
      />
      <View className="absolute z-20" style={{ left: insets.left + 12, top: insets.top + 8 }}>
        <RoundButton
          icon="chevron-left"
          label={fbs(
            'Back to your books',
            'Accessibility label for the back button on the chapter list',
          )}
          onPress={onBack}
        />
      </View>
      {resumeBar ? <FloatingBottom>{resumeBar}</FloatingBottom> : null}
    </View>
  );
}
