import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Pressable, View } from 'react-native';
import colors from './colors.ts';

type BackButtonProps = {
  readonly label: string;
  readonly onPress: () => void;
};

export function BackButton({ label, onPress }: BackButtonProps) {
  return (
    <View className="px-3 pt-2">
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        className="size-12 items-center justify-center rounded-full active:bg-muted"
        onPress={onPress}
      >
        <MaterialCommunityIcons aria-hidden color={colors.text} name="chevron-left" size={24} />
      </Pressable>
    </View>
  );
}
