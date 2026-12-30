import { cleanup } from '@testing-library/react';
import { setupFbtee } from 'fbtee';
import { afterEach } from 'vite-plus/test';

setupFbtee({ translations: {} });
afterEach(cleanup);
