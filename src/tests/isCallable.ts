export type Callable = (...args: ReadonlyArray<unknown>) => void;

export function isCallable(value: unknown): value is Callable {
  return typeof value === 'function';
}
