import { render } from '@testing-library/react';
import { expect, test } from 'vite-plus/test';
import { fileUri } from '../tests/testBook.ts';
import { BookCover } from './BookCover.tsx';

test('shows the picture when the cover has an address', () => {
  const screen = render(<BookCover className="size-12" uri={fileUri('file:///covers/book.jpg')} />);

  expect(screen.container.querySelector('img')?.getAttribute('src')).toBe(
    'file:///covers/book.jpg',
  );
});

test('shows no picture when the cover has no address', () => {
  const screen = render(<BookCover className="size-12" uri={null} />);

  expect(screen.container.querySelector('img')).toBeNull();
});
