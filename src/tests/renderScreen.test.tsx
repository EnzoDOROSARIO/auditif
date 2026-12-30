import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { expect, test } from 'vite-plus/test';
import { renderScreen } from './renderScreen.tsx';

function ExampleScreen() {
  const insets = useSafeAreaInsets();
  const [isPlaying, setIsPlaying] = useState(false);

  return (
    <View className="flex-1 gap-2" style={{ paddingTop: insets.top }}>
      <Svg accessibilityLabel="Book icon" height={24} viewBox="0 0 24 24" width={24}>
        <Path d="M0 0h24v24H0z" />
      </Svg>
      <Text>
        <fbt desc="Screen not found title">This screen doesn&apos;t exist.</fbt>
      </Text>
      {isPlaying ? <Text>Playing</Text> : null}
      <Pressable accessibilityRole="button" onPress={() => setIsPlaying(true)}>
        <Text>Play</Text>
      </Pressable>
    </View>
  );
}

test('renders a screen, finds controls by role and name, and presses them', () => {
  const screen = renderScreen(<ExampleScreen />);

  expect(screen.getByText("This screen doesn't exist.")).toBeTruthy();
  expect(screen.getByLabelText('Book icon')).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();

  screen.press('button', 'Play');

  expect(screen.getByText('Playing')).toBeTruthy();
});

test('unmounts the previous screen before the next test', () => {
  const screen = renderScreen(<ExampleScreen />);

  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: 'Play' })).toHaveLength(1);
});
