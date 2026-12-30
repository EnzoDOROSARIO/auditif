import { fireEvent, render } from '@testing-library/react';
import type { ByRoleMatcher } from '@testing-library/react';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

const initialMetrics = {
  frame: { height: 844, width: 390, x: 0, y: 0 },
  insets: { bottom: 34, left: 0, right: 0, top: 47 },
};

export function renderScreen(element: ReactElement) {
  const result = render(
    <SafeAreaProvider initialMetrics={initialMetrics}>{element}</SafeAreaProvider>,
  );

  return {
    ...result,
    getByRoleAndName: (role: ByRoleMatcher, name: string) => result.getByRole(role, { name }),
    press: (role: ByRoleMatcher, name: string) => {
      fireEvent.click(result.getByRole(role, { name }));
    },
  };
}
