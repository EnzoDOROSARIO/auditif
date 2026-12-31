import { cleanup } from '@testing-library/react';
import { setupFbtee } from 'fbtee';
import { afterEach, vi } from 'vite-plus/test';

vi.stubGlobal('__DEV__', false);

type StyleProperty = Extract<keyof CSSStyleDeclaration, string>;

function isStyleProperty(
  target: CSSStyleDeclaration,
  property: string | symbol,
): property is StyleProperty {
  return typeof property === 'string' && property in target;
}

const originalGetComputedStyle = window.getComputedStyle.bind(window);
window.getComputedStyle = (element, pseudoElement) => {
  const style = originalGetComputedStyle(element, pseudoElement);
  return new Proxy(style, {
    get(target, property) {
      if (property === 'transform' || property === 'scale') {
        return target[property] === '' ? 'none' : target[property];
      }
      if (!isStyleProperty(target, property)) {
        return undefined;
      }
      const value = target[property];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
};

vi.mock('@expo/vector-icons/MaterialCommunityIcons', () => ({ default: () => null }));

setupFbtee({ translations: {} });
afterEach(cleanup);
