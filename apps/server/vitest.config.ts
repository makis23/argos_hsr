// apps/server/vitest.config.ts
import { defineConfig, configDefaults } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // src/tests/security/reports-permissions.test.ts is a pre-existing manual
    // test script (not an automated vitest suite) that happens to match the
    // *.test.ts glob. Exclude it so the harness only runs real automated tests.
    exclude: [...configDefaults.exclude, 'src/tests/security/reports-permissions.test.ts'],
    environment: 'node',
  },
});
