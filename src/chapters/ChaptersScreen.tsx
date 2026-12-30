import { useActor } from '@xstate/react';
import { fbs } from 'fbtee';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlertMessage } from '../ui/AlertMessage.tsx';
import { BackButton } from '../ui/BackButton.tsx';
import { FilledButton } from '../ui/FilledButton.tsx';
import { RowList } from '../ui/RowList.tsx';
import type { ChaptersMachine } from './chaptersMachine.ts';

type ChaptersScreenProps = {
  readonly bookId: string;
  readonly machine: ChaptersMachine;
  readonly onBack: () => void;
  readonly onOpenChapter: (chapterIndex: number) => void;
};

export function ChaptersScreen({ bookId, machine, onBack, onOpenChapter }: ChaptersScreenProps) {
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
      <>
        <View className="px-6 pt-4">
          <Text
            accessibilityRole="header"
            className="text-3xl font-semibold tracking-tight text-foreground"
            numberOfLines={4}
          >
            {book.title}
          </Text>
        </View>
        <View className="flex-1 pt-8 pb-6">
          <RowList
            rows={book.chapters.map((chapter, index) => ({
              key: String(index),
              label: chapter.name,
              onPress: () => onOpenChapter(index),
            }))}
          />
        </View>
      </>
    );
  }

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
      <BackButton
        label={fbs(
          'Back to my books',
          'Accessibility label for the back button on the chapter list',
        )}
        onPress={onBack}
      />
      {snapshot.matches('choosingChapter') ? (
        content
      ) : content ? (
        <View className="flex-1 items-center justify-center gap-6 px-6 pb-16">{content}</View>
      ) : null}
    </View>
  );
}
