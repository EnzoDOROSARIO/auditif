import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useSelector } from '@xstate/react';
import { fbs } from 'fbtee';
import type { ReactNode } from 'react';
import { Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ActorRefFrom } from 'xstate';
import { BookCover } from '../ui/BookCover.tsx';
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
      className="size-[72px] items-center justify-center active:opacity-60"
      onPress={onPress}
    >
      {isPause ? (
        <MaterialCommunityIcons aria-hidden color={colors.background} name="pause" size={72} />
      ) : (
        <View className="translate-x-1">
          <MaterialCommunityIcons aria-hidden color={colors.background} name="play" size={72} />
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
      className="size-14 items-center justify-center active:opacity-60 disabled:opacity-40"
      disabled={disabled}
      onPress={onPress}
    >
      <MaterialCommunityIcons aria-hidden color={colors.background} name={icon} size={40} />
    </Pressable>
  );
}

function PlayerErrorMessage({ children }: { readonly children: ReactNode }) {
  return (
    <Text
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      className="text-center text-lg text-white"
      maxFontSizeMultiplier={1.4}
    >
      {children}
    </Text>
  );
}

export function PlayerScreen({ onBack, player }: PlayerScreenProps) {
  const insets = useSafeAreaInsets();
  const { fontScale, height, width } = useWindowDimensions();
  const snapshot = useSelector(player, (current) => current);
  const book = snapshot.context.book;
  const coverUri = book?.coverUri ?? null;
  const chapter = book?.chapters[snapshot.context.chapterIndex] ?? null;
  const isPause = showsPauseButton(snapshot);
  const duration = snapshot.context.duration;
  const position = snapshot.context.position;
  const seekDisabled =
    duration === null ||
    snapshot.matches('finished') ||
    snapshot.matches({ openChapter: { seekBar: 'waitingForAudio' } });
  const playbackTime = duration === null ? null : formatPlaybackTime(position, duration);
  const coverSize = Math.max(
    0,
    Math.floor(Math.min(width - 64, height * (fontScale > 1.2 ? 0.3 : 0.39))),
  );

  let content: ReactNode = null;
  if (snapshot.matches('fileMissing')) {
    content = (
      <View className="flex-1 items-center justify-center gap-4 px-2">
        <PlayerErrorMessage>
          <fbt desc="Error message when the current audio file is missing from the device">
            This audio file is missing.
          </fbt>
        </PlayerErrorMessage>
        <FilledButton onPress={() => player.send({ type: 'retry' })} tone="white">
          <Text className="text-base font-semibold text-foreground" maxFontSizeMultiplier={1.4}>
            <fbt desc="Button to try loading or playing again">Try again</fbt>
          </Text>
        </FilledButton>
      </View>
    );
  } else if (snapshot.matches('playbackFailed')) {
    content = (
      <View className="flex-1 items-center justify-center gap-4 px-2">
        <PlayerErrorMessage>
          <fbt desc="Error message when the audio file cannot be played">
            This book could not be played.
          </fbt>
        </PlayerErrorMessage>
        <FilledButton onPress={() => player.send({ type: 'retry' })} tone="white">
          <Text className="text-base font-semibold text-foreground" maxFontSizeMultiplier={1.4}>
            <fbt desc="Button to try loading or playing again">Try again</fbt>
          </Text>
        </FilledButton>
      </View>
    );
  } else if (snapshot.matches('openChapter') || snapshot.matches('finished')) {
    content = (
      <>
        <View className="mt-5 w-full gap-2">
          <SeekBar
            disabled={seekDisabled}
            duration={duration}
            onSeek={(nextPosition) =>
              player.send({ position: nextPosition, type: 'seekBar.dragged' })
            }
            position={position}
          />
          <View className="min-h-6 flex-row items-center justify-between">
            <Text className="text-sm text-white/60 tabular-nums" maxFontSizeMultiplier={1.4}>
              {playbackTime?.elapsed ?? ''}
            </Text>
            <Text className="text-sm text-white/60 tabular-nums" maxFontSizeMultiplier={1.4}>
              {playbackTime?.remaining ?? ''}
            </Text>
          </View>
        </View>
        <View className="flex-1 items-center justify-center pt-2">
          <View className="flex-row items-center justify-center gap-8">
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
        </View>
      </>
    );
  }

  return (
    <GestureHandlerRootView style={{ backgroundColor: colors.strip, flex: 1, overflow: 'hidden' }}>
      <PlayerBackdrop coverUri={coverUri} />
      <View className="flex-1" style={{ paddingBottom: Platform.OS === 'ios' ? insets.bottom : 0 }}>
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
        <View className="flex-1 px-8 pt-2">
          <View className="items-center">
            <View style={{ height: coverSize, width: coverSize }}>
              <BookCover className="size-full rounded-xl" uri={coverUri} />
            </View>
          </View>
          <View className="mt-5 gap-1">
            {chapter ? (
              <Text
                accessibilityRole="header"
                className="text-xl font-bold text-white"
                maxFontSizeMultiplier={1.4}
                numberOfLines={2}
              >
                {chapter.name}
              </Text>
            ) : null}
            {book ? (
              <Text className="text-lg text-white/60" maxFontSizeMultiplier={1.4} numberOfLines={1}>
                {book.title}
              </Text>
            ) : null}
          </View>
          {content}
        </View>
      </View>
    </GestureHandlerRootView>
  );
}
