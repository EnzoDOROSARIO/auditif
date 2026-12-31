import { expect, test, vi } from 'vite-plus/test';
import { renderScreen } from '../tests/renderScreen.tsx';
import { RoundButton } from './RoundButton.tsx';

test('calls its action by its label', () => {
  const onPress = vi.fn();
  const screen = renderScreen(<RoundButton icon="plus" label="Add a book" onPress={onPress} />);

  screen.press('button', 'Add a book');

  expect(onPress).toHaveBeenCalledTimes(1);
});

test('does not call its action when disabled', () => {
  const onPress = vi.fn();
  const screen = renderScreen(
    <RoundButton disabled icon="plus" label="Add a book" onPress={onPress} />,
  );

  screen.press('button', 'Add a book');

  expect(onPress).not.toHaveBeenCalled();
});
