import { cleanup } from '@testing-library/react';
import { setupFbtee } from 'fbtee';
import { afterEach, vi } from 'vite-plus/test';

vi.mock('@expo/vector-icons/MaterialCommunityIcons', () => ({ default: () => null }));

setupFbtee({ translations: {} });
afterEach(cleanup);
