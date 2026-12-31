import { fbs } from 'fbtee';
import { useRef } from 'react';
import { View } from 'react-native';
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import { formatPlaybackTime } from './formatPlaybackTime.ts';
import { clampSeconds, type Seconds } from './seconds.ts';

const DRAG_THRESHOLD = 8;

type SeekBarProps = {
  readonly disabled: boolean;
  readonly duration: Seconds | null;
  readonly onSeek: (position: Seconds) => void;
  readonly position: Seconds;
};

export function SeekBar({ disabled, duration, onSeek, position }: SeekBarProps) {
  const trackWidth = useRef(0);

  const seekAt = (x: number) => {
    if (duration === null || duration <= 0 || trackWidth.current <= 0) {
      return;
    }
    const ratio = Math.min(1, Math.max(0, x / trackWidth.current));
    onSeek(clampSeconds(ratio * duration, duration));
  };

  const tapGesture = useTapGesture({
    enabled: !disabled,
    maxDistance: DRAG_THRESHOLD,
    maxDuration: 60_000,
    onActivate: (event) => {
      seekAt(event.x);
    },
    runOnJS: true,
  });

  const panGesture = usePanGesture({
    activeOffsetX: [-DRAG_THRESHOLD, DRAG_THRESHOLD],
    enabled: !disabled,
    failOffsetY: [-DRAG_THRESHOLD, DRAG_THRESHOLD],
    onActivate: (event) => {
      seekAt(event.x);
    },
    onUpdate: (event) => {
      seekAt(event.x);
    },
    runOnJS: true,
  });

  const gesture = useCompetingGestures(tapGesture, panGesture);

  const max = duration ?? 1;
  const current = duration === null ? position : clampSeconds(position, duration);
  const elapsed = duration === null ? '' : formatPlaybackTime(position, duration).elapsed;
  const fillPercentage =
    duration !== null && duration > 0 ? Math.min(100, Math.max(0, (position / duration) * 100)) : 0;

  const adjustBy = (seconds: number) => {
    if (disabled || duration === null) {
      return;
    }
    onSeek(clampSeconds(current + seconds, duration));
  };

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        accessibilityLabel={fbs(
          'Playback position',
          'Accessibility label for the playback position slider on the player screen',
        )}
        accessibilityRole="adjustable"
        accessibilityState={{ disabled }}
        accessibilityValue={{ max, min: 0, now: current, text: elapsed || undefined }}
        accessible
        aria-disabled={disabled}
        aria-valuemax={max}
        aria-valuemin={0}
        aria-valuenow={current}
        aria-valuetext={elapsed || undefined}
        className={`h-11 w-full justify-center ${disabled ? 'opacity-40' : ''}`}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'increment') {
            adjustBy(15);
          } else if (event.nativeEvent.actionName === 'decrement') {
            adjustBy(-15);
          }
        }}
        onLayout={(event) => {
          trackWidth.current = event.nativeEvent.layout.width;
        }}
      >
        <View className="h-2 w-full overflow-hidden rounded-full bg-white/20">
          <View className="h-full rounded-full bg-white" style={{ width: `${fillPercentage}%` }} />
        </View>
      </View>
    </GestureDetector>
  );
}
