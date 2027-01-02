import { mergeConfig } from 'vite-plus';
import config from './vite.config.ts';

export default mergeConfig(config, {
  test: {
    include: ['src/*/*Machine.test.ts'],
  },
});
