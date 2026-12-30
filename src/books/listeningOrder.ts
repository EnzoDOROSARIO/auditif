const audioExtensions = new Set(['aac', 'flac', 'm4a', 'm4b', 'mp3', 'ogg', 'opus', 'wav']);

export function isAudioFileName(name: string): boolean {
  if (name.startsWith('.')) {
    return false;
  }
  const dot = name.lastIndexOf('.');
  return dot > 0 && audioExtensions.has(name.slice(dot + 1).toLowerCase());
}

function splitParts(name: string): Array<string> {
  return name.match(/\d+|\D+/g) ?? [];
}

function compareNumericParts(left: string, right: string): number {
  const a = left.replace(/^0+/, '') || '0';
  const b = right.replace(/^0+/, '') || '0';
  if (a.length !== b.length) {
    return a.length - b.length;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareTextParts(left: string, right: string): number {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  return a < b ? -1 : a > b ? 1 : 0;
}

export function stripAudioExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot > 0 && audioExtensions.has(name.slice(dot + 1).toLowerCase())) {
    return name.slice(0, dot);
  }
  return name;
}

function compareNameParts(left: string, right: string): number {
  const leftParts = splitParts(left);
  const rightParts = splitParts(right);
  const sharedLength = Math.min(leftParts.length, rightParts.length);

  for (let index = 0; index < sharedLength; index++) {
    const leftPart = leftParts[index];
    const rightPart = rightParts[index];
    const bothNumeric = /^\d+$/.test(leftPart) && /^\d+$/.test(rightPart);
    const difference = bothNumeric
      ? compareNumericParts(leftPart, rightPart)
      : compareTextParts(leftPart, rightPart);
    if (difference !== 0) {
      return difference;
    }
  }

  if (leftParts.length !== rightParts.length) {
    return leftParts.length - rightParts.length;
  }
  return 0;
}

function compareNames(left: string, right: string): number {
  const difference = compareNameParts(stripAudioExtension(left), stripAudioExtension(right));
  if (difference !== 0) {
    return difference;
  }
  return left < right ? -1 : left > right ? 1 : 0;
}

export function sortInListeningOrder<T extends { readonly name: string }>(
  files: ReadonlyArray<T>,
): Array<T> {
  return [...files].sort((left, right) => compareNames(left.name, right.name));
}
