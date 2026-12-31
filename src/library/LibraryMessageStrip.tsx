import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

type LibraryMessageStripProps = {
  readonly busy?: boolean;
  readonly children: ReactNode;
  readonly isError?: boolean;
};

const messageStripFontSize = 16;
const messageStripLineHeight = 1.5;
const messageStripMaxLines = 2;
const messageStripVerticalPadding = 16;
const messageMaxFontScale = 1.4;

export const libraryMessageStripMaxHeight = Math.ceil(
  messageStripFontSize * messageStripLineHeight * messageStripMaxLines * messageMaxFontScale +
    messageStripVerticalPadding * 2,
);

export function LibraryMessageStrip({
  busy = false,
  children,
  isError = false,
}: LibraryMessageStripProps) {
  return (
    <View className="mx-4 rounded-xl bg-strip px-5 py-4">
      <Text
        accessibilityLiveRegion="polite"
        accessibilityRole={isError ? 'alert' : undefined}
        accessibilityState={busy ? { busy: true } : undefined}
        aria-busy={busy ? true : undefined}
        className="text-base text-background"
        maxFontSizeMultiplier={messageMaxFontScale}
        numberOfLines={messageStripMaxLines}
      >
        {children}
      </Text>
    </View>
  );
}
