import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useSelector } from '@xstate/react';
import { fbs } from 'fbtee';
import type { ReactNode } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ActorRefFrom } from 'xstate';
import colors from '../ui/colors.ts';
import { FilledButton } from '../ui/FilledButton.tsx';
import { formatPlaybackTime } from './formatPlaybackTime.ts';
import { PlayerBackdrop } from './PlayerBackdrop.tsx';
import type { PlayerMachine } from './playerMachine.ts';
import { showsPauseButton } from './playerMachine.ts';
import { SeekBar } from './SeekBar.tsx';

type PlayerScreenProps = {
  readonly onBack: () => void;
  readonly player: ActorRefFrom<PlayerMachine>;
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
      className="size-24 items-center justify-center rounded-full bg-white/15 active:opacity-80"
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

function SkipButton({
  disabled,
  icon,
  label,
  onPress,
}: {
  readonly disabled: boolean;
  readonly icon: 'fast-forward-15' | 'rewind-15';
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      className="size-16 items-center justify-center rounded-full active:bg-white/15 disabled:opacity-40"
      disabled={disabled}
      onPress={onPress}
    >
      <MaterialCommunityIcons aria-hidden color={colors.background} name={icon} size={36} />
    </Pressable>
  );
}

function PlayerErrorMessage({ children }: { readonly children: ReactNode }) {
  return (
    <Text
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      className="text-center text-lg text-white"
    >
      {children}
    </Text>
  );
}

export function PlayerScreen({ onBack, player }: PlayerScreenProps) {
  const insets = useSafeAreaInsets();
  const snapshot = useSelector(player, (current) => current);
  const book = snapshot.context.book;
  const chapter = book?.chapters[snapshot.context.chapterIndex] ?? null;
  const isPause = showsPauseButton(snapshot);
  const duration = snapshot.context.duration;
  const position = snapshot.context.position;
  const seekDisabled =
    duration === null ||
    snapshot.matches('finished') ||
    snapshot.matches({ openChapter: { seekBar: 'waitingForAudio' } });
  const playbackTime = duration === null ? null : formatPlaybackTime(position, duration);

  let content: ReactNode = null;
  if (snapshot.matches('fileMissing')) {
    content = (
      <>
        <PlayerErrorMessage>
          <fbt desc="Error message when the current audio file is missing from the device">
            This audio file is missing.
          </fbt>
        </PlayerErrorMessage>
        <FilledButton onPress={() => player.send({ type: 'retry' })}>
          <Text className="text-base font-semibold text-background">
            <fbt desc="Button to try loading or playing again">Try again</fbt>
          </Text>
        </FilledButton>
      </>
    );
  } else if (snapshot.matches('playbackFailed')) {
    content = (
      <>
        <PlayerErrorMessage>
          <fbt desc="Error message when the audio file cannot be played">
            This book could not be played.
          </fbt>
        </PlayerErrorMessage>
        <FilledButton onPress={() => player.send({ type: 'retry' })}>
          <Text className="text-base font-semibold text-background">
            <fbt desc="Button to try loading or playing again">Try again</fbt>
          </Text>
        </FilledButton>
      </>
    );
  } else if (snapshot.matches('openChapter') || snapshot.matches('finished')) {
    content = (
      <>
        <View className="w-full gap-2">
          <SeekBar
            disabled={seekDisabled}
            duration={duration}
            onSeek={(nextPosition) =>
              player.send({ position: nextPosition, type: 'seekBar.dragged' })
            }
            position={position}
          />
          <View className="h-6 flex-row items-center justify-between">
            <Text className="text-sm text-white/60 tabular-nums">
              {playbackTime?.elapsed ?? ''}
            </Text>
            <Text className="text-sm text-white/60 tabular-nums">
              {playbackTime?.remaining ?? ''}
            </Text>
          </View>
        </View>
        <View className="flex-row items-center justify-center gap-6">
          <SkipButton
            disabled={seekDisabled}
            icon="rewind-15"
            label={fbs(
              'Back 15 seconds',
              'Accessibility label for the button that jumps back 15 seconds on the player screen',
            )}
            onPress={() => player.send({ seconds: -15, type: 'skipButton.pressed' })}
          />
          <PlayPauseButton
            isPause={isPause}
            onPress={() => player.send({ type: isPause ? 'pause' : 'play' })}
          />
          <SkipButton
            disabled={seekDisabled}
            icon="fast-forward-15"
            label={fbs(
              'Forward 15 seconds',
              'Accessibility label for the button that jumps forward 15 seconds on the player screen',
            )}
            onPress={() => player.send({ seconds: 15, type: 'skipButton.pressed' })}
          />
        </View>
      </>
    );
  }

  return (
    <GestureHandlerRootView style={{ backgroundColor: '#1f1f1f', flex: 1, overflow: 'hidden' }}>
      <PlayerBackdrop coverUri={null} />
      <View
        className="flex-1"
        onAccessibilityEscape={onBack}
        style={{
          paddingBottom: Platform.OS === 'ios' ? insets.bottom : 0,
        }}
      >
        <View className="items-center pt-2">
          <Pressable
            accessibilityLabel={fbs(
              'Back',
              'Accessibility label for the back button on the player screen',
            )}
            accessibilityRole="button"
            className="h-11 w-16 items-center justify-center"
            onAccessibilityEscape={onBack}
            onPress={onBack}
          >
            <View className="h-1 w-9 rounded-full bg-white/40" />
          </Pressable>
        </View>
        <View className="flex-1 px-6 pt-4 pb-10">
          <View className="gap-1">
            {chapter ? (
              <Text
                accessibilityRole="header"
                className="text-3xl font-semibold tracking-tight text-white"
                numberOfLines={4}
              >
                {chapter.name}
              </Text>
            ) : null}
            {book ? (
              <Text className="text-base text-white/60" numberOfLines={2}>
                {book.title}
              </Text>
            ) : null}
          </View>
          <View className="flex-1 items-center justify-end gap-6">{content}</View>
        </View>
      </View>
    </GestureHandlerRootView>
  );
}
