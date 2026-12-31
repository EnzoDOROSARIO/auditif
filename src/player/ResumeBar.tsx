import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { fbs } from 'fbtee';
import { Pressable, Text, View } from 'react-native';
import colors from '../ui/colors.ts';
import { formatTimeLeft } from './formatTimeLeft.ts';

type ResumeBarProps = {
  readonly chapterName: string;
  readonly onClose: () => void;
  readonly onOpenPlayer: () => void;
  readonly onPause: () => void;
  readonly onPlay: () => void;
  readonly secondsLeft: number | null;
  readonly status: 'fileMissing' | 'paused' | 'playbackFailed' | 'playing';
};

export function ResumeBar({
  chapterName,
  onClose,
  onOpenPlayer,
  onPause,
  onPlay,
  secondsLeft,
  status,
}: ResumeBarProps) {
  const isPaused = status === 'paused';
  const showPlayPause = status === 'paused' || status === 'playing';

  let subtitle = '';
  if (status === 'fileMissing') {
    subtitle = fbs(
      'This audio file is missing.',
      'Error message when the current audio file is missing from the device',
    );
  } else if (status === 'playbackFailed') {
    subtitle = fbs(
      'This book could not be played.',
      'Error message when the audio file cannot be played',
    );
  } else if (secondsLeft !== null) {
    subtitle = formatTimeLeft(secondsLeft);
  }

  const openPlayerLabel = fbs(
    'Open the player',
    'Accessibility label for the resume bar that opens the player screen',
  );
  const openLabel = [chapterName, subtitle, openPlayerLabel]
    .filter((part) => part !== '')
    .join(', ');
  const playPauseLabel = isPaused
    ? fbs('Play', 'Accessibility label for the play button on the resume bar')
    : fbs('Pause', 'Accessibility label for the pause button on the resume bar');

  return (
    <View className="mx-4">
      <View className="flex-row items-center gap-1 rounded-full border border-border bg-background py-1 pr-1 pl-4 shadow-sm">
        <Pressable
          accessibilityLabel={openLabel}
          accessibilityRole="button"
          className="min-h-12 min-w-0 flex-1 justify-center py-1 active:opacity-70"
          onPress={onOpenPlayer}
        >
          <Text
            className="text-base font-semibold text-foreground"
            maxFontSizeMultiplier={1.4}
            numberOfLines={1}
          >
            {chapterName}
          </Text>
          <Text
            className="min-h-5 text-sm text-foreground/70"
            maxFontSizeMultiplier={1.4}
            numberOfLines={1}
          >
            {subtitle}
          </Text>
        </Pressable>
        {showPlayPause ? (
          <Pressable
            accessibilityLabel={playPauseLabel}
            accessibilityRole="button"
            className="size-12 shrink-0 items-center justify-center rounded-full active:bg-muted"
            onPress={isPaused ? onPlay : onPause}
          >
            <MaterialCommunityIcons
              aria-hidden
              color={colors.foreground}
              name={isPaused ? 'play' : 'pause'}
              size={24}
            />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityLabel={fbs(
            'Close the player',
            'Accessibility label for the button that closes the player on the resume bar',
          )}
          accessibilityRole="button"
          className="size-12 shrink-0 items-center justify-center rounded-full active:bg-muted"
          onPress={onClose}
        >
          <MaterialCommunityIcons aria-hidden color={colors.foreground} name="close" size={24} />
        </Pressable>
      </View>
    </View>
  );
}
