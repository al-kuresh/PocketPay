import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: {
      NODE_ENV: 'test',
      // Separate database: tests truncate every table, so never point this at the dev DB.
      DATABASE_URL: 'postgresql://pocketpay:pocketpay@localhost:5433/pocketpay_test',
      JWT_SECRET: 'test-secret-that-is-at-least-forty-characters-long',
      OTP_DEV_ECHO: 'true',
      KYC_AUTO_APPROVE: 'false',
      STORAGE_DRIVER: 'local',
      FILE_URL_SECRET: 'test-file-url-secret-that-is-at-least-32-chars',
    },
    globalSetup: ['tests/global-setup.ts'],
    // Every integration file shares pocketpay_test and calls resetDb() (TRUNCATE of every table) in its
    // beforeEach, so two files running at once would wipe each other's rows mid-test. One file at a time
    // (one worker) keeps the suite deterministic; the concurrency tests make their own parallel requests
    // inside one file. The pool stays vitest's default, `forks`.
    fileParallelism: false,
    // `npm run test:coverage`. include lists every source file, so a file no test imports still counts (as 0%).
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/generated/**'], // Prisma's generated client: not our code
      // text: the table in the terminal; coverage.txt: the same table for the CI job summary; html: the CI artifact.
      reporter: ['text', ['text', { file: 'coverage.txt' }], 'html'],
      // Minimums on the code that moves money or checks identity (docs/design.md §12, "Coverage").
      // Each glob is checked on its files together. Every number is the measured one (2026-12-11)
      // rounded down, minus 1: a drop of a line or two passes, a lost test file does not.
      // tests/unit/coverage.config.test.ts fails if a glob stops matching any file.
      thresholds: {
        'src/modules/ledger/**': { statements: 97, branches: 95, functions: 99, lines: 99 },
        'src/modules/transactions/**': { statements: 99, branches: 99, functions: 99, lines: 99 },
        'src/modules/auth/**': { statements: 97, branches: 95, functions: 99, lines: 98 },
        'src/modules/kyc/**': { statements: 99, branches: 84, functions: 99, lines: 99 },
        'src/modules/admin/**': { statements: 98, branches: 97, functions: 99, lines: 99 },
        'src/modules/files/**': { statements: 99, branches: 99, functions: 99, lines: 99 },
        'src/lib/storage/local.ts': { statements: 96, branches: 99, functions: 99, lines: 96 },
        'src/lib/httpLogger.ts': { statements: 99, branches: 99, functions: 99, lines: 99 },
      },
    },
  },
});
