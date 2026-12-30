import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useActor } from '@xstate/react';
import { fbs } from 'fbtee';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlertMessage } from '../ui/AlertMessage.tsx';
import { BackButton } from '../ui/BackButton.tsx';
import colors from '../ui/colors.ts';
import { FilledButton } from '../ui/FilledButton.tsx';
import type { PlayerMachine } from './playerMachine.ts';

type PlayerScreenProps = {
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly machine: PlayerMachine;
  readonly onBack: () => void;
};

function PlayPauseButton({
  isPause,
  onPress,
}: {
  readonly isPause: boolean;
  readonly onPress: () => void;
}) {
  const label = isPause
    ? fbs('Pause', 'Accessibility label for the pause button on the player screen')
    : fbs('Play', 'Accessibility label for the play button on the player screen');

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      className="size-24 items-center justify-center rounded-full bg-accent active:opacity-80"
      onPress={onPress}
    >
      {isPause ? (
        <MaterialCommunityIcons aria-hidden color={colors.background} name="pause" size={40} />
      ) : (
        <View className="translate-x-0.5">
          <MaterialCommunityIcons aria-hidden color={colors.background} name="play" size={40} />
        </View>
      )}
    </Pressable>
  );
}

export function PlayerScreen({ bookId, chapterIndex, machine, onBack }: PlayerScreenProps) {
  const insets = useSafeAreaInsets();
  const [snapshot, send] = useActor(machine, { input: { bookId, chapterIndex } });
  const book = snapshot.context.book;
  const chapter = book?.chapters[snapshot.context.chapterIndex] ?? null;
  const isPause =
    snapshot.matches({ openChapter: 'starting' }) || snapshot.matches({ openChapter: 'playing' });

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
  } else if (snapshot.matches('fileMissing')) {
    content = (
      <>
        <AlertMessage>
          <fbt desc="Error message when the current audio file is missing from the device">
            This audio file is missing.
          </fbt>
        </AlertMessage>
        <FilledButton onPress={() => send({ type: 'retry' })}>
          <Text className="text-base font-semibold text-background">
            <fbt desc="Button to try loading or playing again">Try again</fbt>
          </Text>
        </FilledButton>
      </>
    );
  } else if (snapshot.matches('playbackFailed')) {
    content = (
      <>
        <AlertMessage>
          <fbt desc="Error message when the audio file cannot be played">
            This book could not be played.
          </fbt>
        </AlertMessage>
        <FilledButton onPress={() => send({ type: 'retry' })}>
          <Text className="text-base font-semibold text-background">
            <fbt desc="Button to try loading or playing again">Try again</fbt>
          </Text>
        </FilledButton>
      </>
    );
  } else if (!snapshot.matches('loadingBook')) {
    content = (
      <PlayPauseButton
        isPause={isPause}
        onPress={() => send({ type: isPause ? 'pause' : 'play' })}
      />
    );
  }

  return (
    <View
      className="flex-1 bg-background"
      style={{ paddingBottom: insets.bottom, paddingTop: insets.top }}
    >
      <BackButton
        label={fbs(
          'Back to the chapters',
          'Accessibility label for the back button on the player screen',
        )}
        onPress={onBack}
      />
      <View className="flex-1 px-6 pt-4 pb-10">
        <View className="gap-1">
          {chapter ? (
            <Text
              accessibilityRole="header"
              className="text-3xl font-semibold tracking-tight text-foreground"
              numberOfLines={4}
            >
              {chapter.name}
            </Text>
          ) : null}
          {book ? (
            <Text className="text-base text-foreground/70" numberOfLines={2}>
              {book.title}
            </Text>
          ) : null}
        </View>
        <View className="flex-1 items-center justify-end gap-6">{content}</View>
      </View>
    </View>
  );
}
