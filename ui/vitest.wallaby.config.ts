import { homedir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: {
    fs: {
      allow: [join(__dirname, '..'), join(homedir(), '.wallaby')],
    },
  },
});
