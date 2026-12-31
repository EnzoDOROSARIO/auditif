import type { ImperativeRouter } from 'expo-router';

type PushOptions = NonNullable<Parameters<ImperativeRouter['push']>[1]>;

export function singularId(options: PushOptions): string | undefined {
  const { dangerouslySingular } = options;
  if (typeof dangerouslySingular !== 'function') {
    throw new Error('dangerouslySingular is not a function');
  }
  return dangerouslySingular('', {});
}
