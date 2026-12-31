import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useActorRef, useSelector } from '@xstate/react';
import { fbs } from 'fbtee';
import type { ReactNode } from 'react';
import { Image, Modal, Pressable, Text, useWindowDimensions, View } from 'react-native';
import type { ImageSourcePropType } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  SafeAreaProvider,
  useSafeAreaFrame,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import type { ActorRefFrom } from 'xstate';
import skipBack15Image from '../../assets/skip-back-15.png';
import skipForward15Image from '../../assets/skip-forward-15.png';
import { chapterAt } from '../books/ChapterIndex.ts';
import { BookCover } from '../ui/BookCover.tsx';
import colors from '../ui/colors.ts';
import { FilledButton } from '../ui/FilledButton.tsx';
import { formatPlaybackSpeed } from './formatPlaybackSpeed.ts';
import { formatPlaybackTime } from './formatPlaybackTime.ts';
import { playbackSpeeds, type PlaybackSpeed } from './playbackSpeed.ts';
import { PlayerBackdrop } from './PlayerBackdrop.tsx';
import type { PlayerMachine } from './playerMachine.ts';
import { showsPauseButton } from './playerMachine.ts';
import { SeekBar } from './SeekBar.tsx';
import { speedMenuMachine } from './speedMenuMachine.ts';

type PlayerScreenProps = {
  readonly onBack: () => void;
  readonly player: ActorRefFrom<PlayerMachine>;
};

const MAX_TEXT_SCALE = 1.4;
const CHAPTER_LINES = 2;
const CHAPTER_LINE_HEIGHT = 28;
const TITLE_LINE_HEIGHT = 28;
const TIME_LINE_HEIGHT = 20;
const MIN_TIME_HEIGHT = 24;
const GRABBER_TOP_PADDING = 8;
const GRABBER_HEIGHT = 44;
const CONTENT_TOP_PADDING = 8;
const COVER_SIDE_MARGIN = 64;
const COVER_TITLE_GAP = 20;
const TITLE_GAP = 4;
const SEEK_TOP_GAP = 20;
const SEEK_BAR_HEIGHT = 44;
const SEEK_TIME_GAP = 8;
const CONTROLS_TOP_PADDING = 8;
const CONTROLS_HEIGHT = 72;
const SPEED_ROW_HEIGHT = 44;
const SPEED_MENU_BOTTOM_GAP = 4;

const speedsFromFastest = [...playbackSpeeds].reverse();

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
  iconSource,
  label,
  onPress,
}: {
  readonly disabled: boolean;
  readonly iconSource: ImageSourcePropType;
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
      <Image aria-hidden fadeDuration={0} source={iconSource} style={{ height: 40, width: 40 }} />
    </Pressable>
  );
}

function PlayerErrorMessage({ children }: { readonly children: ReactNode }) {
  return (
    <Text
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      className="text-center text-lg text-white"
      maxFontSizeMultiplier={MAX_TEXT_SCALE}
    >
      {children}
    </Text>
  );
}

function PlaybackSpeedButton({
  isHidden,
  onPress,
  speed,
}: {
  readonly isHidden: boolean;
  readonly onPress: () => void;
  readonly speed: PlaybackSpeed;
}) {
  const text = formatPlaybackSpeed(speed);
  const label = fbs(
    ['Playback speed, ', fbs.param('speed', text)],
    'Accessibility label for the playback speed button on the player screen',
  );

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      className={`min-h-11 min-w-11 justify-center self-start active:opacity-60 ${isHidden ? 'opacity-0' : ''}`}
      onPress={onPress}
    >
      <Text className="text-lg text-white/80 tabular-nums" maxFontSizeMultiplier={MAX_TEXT_SCALE}>
        {text}
      </Text>
    </Pressable>
  );
}

function PlaybackSpeedMenu({
  onChoose,
  onClose,
  speed,
}: {
  readonly onChoose: (nextSpeed: PlaybackSpeed) => void;
  readonly onClose: () => void;
  readonly speed: PlaybackSpeed;
}) {
  const insets = useSafeAreaInsets();

  return (
    <Modal animationType="fade" onRequestClose={onClose} transparent visible>
      <View className="flex-1">
        <Pressable
          accessible={false}
          aria-hidden
          className="absolute inset-0"
          onPress={onClose}
          testID="playback-speed-backdrop"
        />
        <View
          accessibilityRole="radiogroup"
          className="absolute left-8 w-62.5 rounded-4xl border border-white/15 bg-strip py-2"
          onAccessibilityEscape={onClose}
          style={{ bottom: insets.bottom + SPEED_MENU_BOTTOM_GAP }}
        >
          {speedsFromFastest.map((choice) => {
            const isCurrent = choice === speed;
            return (
              <Pressable
                accessibilityRole="radio"
                aria-checked={isCurrent}
                className="h-11 flex-row items-center gap-2 px-4 active:bg-white/10"
                key={choice}
                onPress={() => {
                  onChoose(choice);
                }}
              >
                <View className="w-5 items-center">
                  {isCurrent ? (
                    <MaterialCommunityIcons
                      aria-hidden
                      color={colors.background}
                      name="check"
                      size={18}
                    />
                  ) : null}
                </View>
                <Text className="text-lg text-white" maxFontSizeMultiplier={MAX_TEXT_SCALE}>
                  {formatPlaybackSpeed(choice)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </Modal>
  );
}

function PlayerSheet({ onBack, player }: PlayerScreenProps) {
  const insets = useSafeAreaInsets();
  const frame = useSafeAreaFrame();
  const { fontScale } = useWindowDimensions();
  const speedMenu = useActorRef(speedMenuMachine);
  const isSpeedMenuOpen = useSelector(speedMenu, (current) => current.matches('open'));
  const snapshot = useSelector(player, (current) => current);
  const book = snapshot.context.book;
  const coverUri = book?.coverUri ?? null;
  const chapter = book === null ? null : chapterAt(book, snapshot.context.chapterIndex);
  const isPause = showsPauseButton(snapshot);
  const duration = snapshot.context.duration;
  const position = snapshot.context.position;
  const seekDisabled =
    duration === null ||
    snapshot.matches('finished') ||
    snapshot.matches({ openChapter: { seekBar: 'waitingForAudio' } });
  const playbackTime = duration === null ? null : formatPlaybackTime(position, duration);
  const textScale = Math.min(fontScale, MAX_TEXT_SCALE);
  const fixedHeight =
    GRABBER_TOP_PADDING +
    GRABBER_HEIGHT +
    CONTENT_TOP_PADDING +
    COVER_TITLE_GAP +
    CHAPTER_LINES * CHAPTER_LINE_HEIGHT * textScale +
    TITLE_GAP +
    TITLE_LINE_HEIGHT * textScale +
    SEEK_TOP_GAP +
    SEEK_BAR_HEIGHT +
    SEEK_TIME_GAP +
    Math.max(MIN_TIME_HEIGHT, TIME_LINE_HEIGHT * textScale) +
    CONTROLS_TOP_PADDING +
    CONTROLS_HEIGHT +
    SPEED_ROW_HEIGHT;
  const coverSize = Math.max(
    0,
    Math.floor(
      Math.min(
        frame.width - COVER_SIDE_MARGIN,
        frame.height - insets.top - insets.bottom - fixedHeight,
      ),
    ),
  );

  let content: ReactNode = null;
  if (snapshot.matches('fileMissing') || snapshot.matches('playbackFailed')) {
    content = (
      <View className="flex-1 items-center justify-center gap-4 px-2">
        <PlayerErrorMessage>
          {snapshot.matches('fileMissing') ? (
            <fbt desc="Error message when the current audio file is missing from the device">
              This audio file is missing.
            </fbt>
          ) : (
            <fbt desc="Error message when the audio file cannot be played">
              Could not play this chapter.
            </fbt>
          )}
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
        <View className="flex-1 pt-2">
          <View className="flex-1 items-center justify-center">
            <View className="flex-row items-center justify-center gap-8">
              <SkipButton
                disabled={seekDisabled}
                iconSource={skipBack15Image}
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
                iconSource={skipForward15Image}
                label={fbs(
                  'Forward 15 seconds',
                  'Accessibility label for the button that jumps forward 15 seconds on the player screen',
                )}
                onPress={() => player.send({ seconds: 15, type: 'skipButton.pressed' })}
              />
            </View>
          </View>
          <View className="h-11 w-full justify-center">
            <PlaybackSpeedButton
              isHidden={isSpeedMenuOpen}
              onPress={() => {
                speedMenu.send({ type: 'opened' });
              }}
              speed={snapshot.context.speed}
            />
          </View>
        </View>
      </>
    );
  }

  return (
    <GestureHandlerRootView style={{ backgroundColor: colors.strip, flex: 1, overflow: 'hidden' }}>
      <PlayerBackdrop coverUri={coverUri} />
      <View
        className="flex-1"
        onAccessibilityEscape={onBack}
        style={{ paddingBottom: insets.bottom, paddingTop: insets.top }}
      >
        <View className="items-center pt-2">
          <Pressable
            accessibilityLabel={fbs(
              'Back',
              'Accessibility label for the back button on the player screen',
            )}
            accessibilityRole="button"
            className="h-11 w-16 items-center justify-center"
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
      {isSpeedMenuOpen ? (
        <PlaybackSpeedMenu
          onChoose={(nextSpeed) => {
            player.send({ speed: nextSpeed, type: 'speed.chosen' });
            speedMenu.send({ type: 'closed' });
          }}
          onClose={() => {
            speedMenu.send({ type: 'closed' });
          }}
          speed={snapshot.context.speed}
        />
      ) : null}
    </GestureHandlerRootView>
  );
}

export function PlayerScreen(props: PlayerScreenProps) {
  return (
    <SafeAreaProvider>
      <PlayerSheet {...props} />
    </SafeAreaProvider>
  );
}
