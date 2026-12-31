import type { ReactNode } from 'react';
import { Pressable } from 'react-native';

type FilledButtonProps = {
  readonly children: ReactNode;
  readonly onPress: () => void;
  readonly tone?: 'black' | 'white';
};

export function FilledButton({ children, onPress, tone = 'black' }: FilledButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      className={`min-h-14 flex-row items-center justify-center gap-2 rounded-2xl px-5 py-3 active:opacity-80 ${
        tone === 'black' ? 'bg-foreground' : 'bg-background'
      }`}
      onPress={onPress}
    >
      {children}
    </Pressable>
  );
}
