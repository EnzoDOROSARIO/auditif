import { Image, View } from 'react-native';

type PlayerBackdropProps = {
  readonly coverUri: string | null;
};

const BACKDROP_COLOR = '#1f1f1f';
const BLUR_RADIUS = 120;

export function PlayerBackdrop({ coverUri }: PlayerBackdropProps) {
  if (coverUri === null) {
    return (
      <View
        accessibilityElementsHidden
        aria-hidden
        className="absolute inset-0"
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={{ backgroundColor: BACKDROP_COLOR }}
      />
    );
  }

  return (
    <View
      accessibilityElementsHidden
      aria-hidden
      className="absolute inset-0 overflow-hidden"
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ backgroundColor: BACKDROP_COLOR }}
    >
      <Image
        accessibilityElementsHidden
        accessible={false}
        aria-hidden
        blurRadius={BLUR_RADIUS}
        className="absolute inset-0 size-full"
        fadeDuration={0}
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        resizeMode="cover"
        source={{ uri: coverUri }}
        style={{ transform: [{ scale: 1.15 }] }}
      />
      <View
        accessibilityElementsHidden
        aria-hidden
        className="absolute inset-0"
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={{ backgroundColor: 'rgba(0, 0, 0, 0.7)' }}
      />
    </View>
  );
}
