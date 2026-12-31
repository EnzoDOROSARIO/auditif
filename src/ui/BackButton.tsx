import { View } from 'react-native';
import { RoundButton } from './RoundButton.tsx';

type BackButtonProps = {
  readonly label: string;
  readonly onPress: () => void;
};

export function BackButton({ label, onPress }: BackButtonProps) {
  return (
    <View className="px-3 pt-2">
      <RoundButton icon="chevron-left" label={label} onPress={onPress} />
    </View>
  );
}
