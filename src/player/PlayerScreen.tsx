import Slider from '@expo/ui/community/slider';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useSelector } from '@xstate/react';
import { fbs } from 'fbtee';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ActorRefFrom } from 'xstate';
import { AlertMessage } from '../ui/AlertMessage.tsx';
import { BackButton } from '../ui/BackButton.tsx';
import colors from '../ui/colors.ts';
import { FilledButton } from '../ui/FilledButton.tsx';
import { formatPlaybackTime } from './formatPlaybackTime.ts';
import type { PlayerMachine } from './playerMachine.ts';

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
      className="size-16 items-center justify-center rounded-full active:bg-muted disabled:opacity-40"
      disabled={disabled}
      onPress={onPress}
    >
      <MaterialCommunityIcons aria-hidden color={colors.text} name={icon} size={36} />
    </Pressable>
  );
}

export function PlayerScreen({ onBack, player }: PlayerScreenProps) {
  const insets = useSafeAreaInsets();
  const snapshot = useSelector(player, (current) => current);
  const book = snapshot.context.book;
  const chapter = book?.chapters[snapshot.context.chapterIndex] ?? null;
  const isPause =
    snapshot.matches({ openChapter: { playback: 'starting' } }) ||
    snapshot.matches({ openChapter: { playback: 'playing' } });
  const duration = snapshot.context.duration;
  const position = snapshot.context.position;
  const seekDisabled =
    duration === null ||
    snapshot.matches('finished') ||
    snapshot.matches({ openChapter: { seekBar: 'waitingForAudio' } });

  let content: ReactNode = null;
  if (snapshot.matches('fileMissing')) {
    content = (
      <>
        <AlertMessage>
          <fbt desc="Error message when the current audio file is missing from the device">
            This audio file is missing.
          </fbt>
        </AlertMessage>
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
        <AlertMessage>
          <fbt desc="Error message when the audio file cannot be played">
            This book could not be played.
          </fbt>
        </AlertMessage>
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
          <View className="w-full">
            <Slider
              accessibilityLabel={fbs(
                'Playback position',
                'Accessibility label for the playback position slider on the player screen',
              )}
              disabled={seekDisabled}
              maximumTrackTintColor={colors.track}
              maximumValue={duration ?? 1}
              minimumTrackTintColor={colors.accent}
              minimumValue={0}
              onValueChange={(value) => player.send({ position: value, type: 'seekBar.dragged' })}
              style={{ width: '100%' }}
              thumbTintColor={colors.accent}
              value={position}
            />
          </View>
          <Text className="h-6 text-center text-base text-foreground/70 tabular-nums">
            {duration === null ? '' : formatPlaybackTime(position, duration)}
          </Text>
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
    <View
      className="flex-1 bg-background"
      style={{ paddingBottom: insets.bottom, paddingTop: insets.top }}
    >
      <BackButton
        label={fbs('Back', 'Accessibility label for the back button on the player screen')}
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
