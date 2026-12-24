import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Spawning git and node is several times slower on Windows; under the full parallel run the
    // git-heavy tests (setup, library push, dashboard CLI) pass 5s there. Linux keeps the default.
    testTimeout: process.platform === 'win32' ? 20_000 : 5_000,
  },
})
