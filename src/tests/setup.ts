import { cleanup } from '@testing-library/react';
import { setupFbtee } from 'fbtee';
import { afterEach, vi } from 'vite-plus/test';

(globalThis as { __DEV__?: boolean }).__DEV__ = false;

const originalGetComputedStyle = window.getComputedStyle.bind(window);
window.getComputedStyle = (element, pseudoElement) => {
  const style = originalGetComputedStyle(element, pseudoElement);
  return new Proxy(style, {
    get(target, property) {
      if (property === 'transform' || property === 'scale') {
        return target[property] === '' ? 'none' : target[property];
      }
      const value = target[property as keyof typeof target];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
};

vi.mock('@expo/vector-icons/MaterialCommunityIcons', () => ({ default: () => null }));

setupFbtee({ translations: {} });
afterEach(cleanup);
