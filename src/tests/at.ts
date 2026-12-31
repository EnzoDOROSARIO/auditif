export function at<T>(items: ReadonlyArray<T>, index: number, what: string): T {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`Missing ${what} at index ${index}`);
  }
  return item;
}
