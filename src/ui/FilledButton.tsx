import type { ReactNode } from 'react';
import { Pressable } from 'react-native';

type FilledButtonProps = {
  readonly children: ReactNode;
  readonly onPress: () => void;
};

export function FilledButton({ children, onPress }: FilledButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-14 flex-row items-center justify-center gap-2 rounded-2xl bg-accent px-5 py-3 active:opacity-80"
      onPress={onPress}
    >
      {children}
    </Pressable>
  );
}
