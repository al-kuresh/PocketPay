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
  },
});
