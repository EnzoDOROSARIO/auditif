import { Image, View } from 'react-native';
import { useSafeAreaFrame } from 'react-native-safe-area-context';
import type { FileUri } from '../books/FileUri.ts';
import colors from '../ui/colors.ts';

type PlayerBackdropProps = {
  readonly coverUri: FileUri | null;
};

const SAMPLE_WIDTH = 24;
const BLUR_RADIUS = 400;

export function PlayerBackdrop({ coverUri }: PlayerBackdropProps) {
  const { height, width } = useSafeAreaFrame();
  const hiddenProps = {
    accessibilityElementsHidden: true,
    'aria-hidden': true,
    importantForAccessibility: 'no-hide-descendants' as const,
    pointerEvents: 'none' as const,
  };

  if (coverUri === null) {
    return (
      <View
        {...hiddenProps}
        className="absolute inset-0"
        style={{ backgroundColor: colors.strip }}
      />
    );
  }

  const safeWidth = Math.max(width, 1);
  const safeHeight = Math.max(height, 1);
  const sampleHeight = Math.max(1, Math.round((SAMPLE_WIDTH * safeHeight) / safeWidth));
  const scale = Math.max(width / SAMPLE_WIDTH, height / sampleHeight);

  return (
    <View
      {...hiddenProps}
      className="absolute inset-0 overflow-hidden"
      style={{ backgroundColor: colors.strip }}
    >
      <Image
        blurRadius={BLUR_RADIUS}
        fadeDuration={0}
        resizeMethod="resize"
        resizeMode="stretch"
        source={{ uri: coverUri }}
        style={{
          height: sampleHeight,
          left: (width - SAMPLE_WIDTH) / 2,
          position: 'absolute',
          top: (height - sampleHeight) / 2,
          transform: [{ scale }],
          width: SAMPLE_WIDTH,
        }}
      />
      <View
        {...hiddenProps}
        className="absolute inset-0"
        style={{ backgroundColor: 'rgba(0, 0, 0, 0.7)' }}
      />
    </View>
  );
}
