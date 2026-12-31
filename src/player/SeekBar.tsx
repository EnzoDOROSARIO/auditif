import { fbs } from 'fbtee';
import { useRef } from 'react';
import { View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { formatPlaybackTime } from './formatPlaybackTime.ts';

const DRAG_THRESHOLD = 8;

type SeekBarProps = {
  readonly disabled: boolean;
  readonly duration: number | null;
  readonly onSeek: (position: number) => void;
  readonly position: number;
};

export function SeekBar({ disabled, duration, onSeek, position }: SeekBarProps) {
  const trackWidth = useRef(0);
  const startX = useRef(0);
  const startY = useRef(0);
  const dragging = useRef(false);

  const seekAt = (x: number) => {
    if (duration === null || duration <= 0 || trackWidth.current <= 0) {
      return;
    }
    const ratio = Math.min(1, Math.max(0, x / trackWidth.current));
    onSeek(ratio * duration);
  };

  const panGesture = usePanGesture({
    activeOffsetX: [-DRAG_THRESHOLD, DRAG_THRESHOLD],
    enabled: !disabled,
    failOffsetY: [-DRAG_THRESHOLD, DRAG_THRESHOLD],
    onActivate: (event) => {
      dragging.current = true;
      seekAt(event.x);
    },
    onBegin: (event) => {
      dragging.current = false;
      startX.current = event.x;
      startY.current = event.y;
    },
    onFinalize: (event) => {
      if (
        !dragging.current &&
        Math.hypot(event.x - startX.current, event.y - startY.current) <= DRAG_THRESHOLD
      ) {
        seekAt(event.x);
      }
      dragging.current = false;
    },
    onUpdate: (event) => {
      if (dragging.current) {
        seekAt(event.x);
      }
    },
    runOnJS: true,
  });

  const max = duration ?? 1;
  const current = duration === null ? position : Math.min(Math.max(position, 0), duration);
  const elapsed = duration === null ? '' : formatPlaybackTime(position, duration).elapsed;
  const fillPercentage =
    duration !== null && duration > 0 ? Math.min(100, Math.max(0, (position / duration) * 100)) : 0;

  const adjustBy = (seconds: number) => {
    if (disabled || duration === null) {
      return;
    }
    onSeek(Math.min(duration, Math.max(0, current + seconds)));
  };

  return (
    <GestureDetector gesture={panGesture}>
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
