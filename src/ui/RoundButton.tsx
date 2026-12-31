import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { ComponentProps } from 'react';
import { Pressable } from 'react-native';
import colors from './colors.ts';

type RoundButtonProps = {
  readonly disabled?: boolean;
  readonly icon: ComponentProps<typeof MaterialCommunityIcons>['name'];
  readonly label: string;
  readonly onPress: () => void;
};

export function RoundButton({ disabled = false, icon, label, onPress }: RoundButtonProps) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      className="size-12 items-center justify-center rounded-full bg-background shadow-[0_2px_16px_#0000001a] active:opacity-70 disabled:opacity-40"
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
    >
      <MaterialCommunityIcons aria-hidden color={colors.foreground} name={icon} size={24} />
    </Pressable>
  );
}
