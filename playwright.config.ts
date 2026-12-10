import fs from 'fs';
import path from 'path';
import { defineConfig, devices } from '@playwright/test';

/**
 * .env があれば読み込む(受け口の URL・合言葉など、Git に入れない設定)。
 * Node.js の標準の機能(process.loadEnvFile)を使うので、追加のインストールは要らない
 */
const envPath = path.resolve(__dirname, '.env');
if (fs.existsSync(envPath)) process.loadEnvFile(envPath);

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './tests',
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI. */
  workers: process.env.CI ? 1 : undefined,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: 'html',
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('')`. */
    // baseURL: 'http://localhost:3000',

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'chromium',
      testIgnore: /api\//, // API テストはブラウザを使わないので、下の api プロジェクトだけで動かす
      use: { ...devices['Desktop Chrome'] },
    },

    {
      name: 'firefox',
      testIgnore: /api\//, // API テストはブラウザを使わないので、下の api プロジェクトだけで動かす
      use: { ...devices['Desktop Firefox'] },
    },

    {
      name: 'webkit',
      testIgnore: /api\//, // API テストはブラウザを使わないので、下の api プロジェクトだけで動かす
      use: { ...devices['Desktop Safari'] },
    },

    /* 受け口の API テスト。同じシートに書き込むので、上から1件ずつ順番に動かす */
    {
      name: 'api',
      testMatch: /api\/.*\.spec\.ts/,
      fullyParallel: false,
    },

    /* Test against mobile viewports. */
    // {
    //   name: 'Mobile Chrome',
    //   use: { ...devices['Pixel 5'] },
    // },
    // {
    //   name: 'Mobile Safari',
    //   use: { ...devices['iPhone 12'] },
    // },

    /* Test against branded browsers. */
    // {
    //   name: 'Microsoft Edge',
    //   use: { ...devices['Desktop Edge'], channel: 'msedge' },
    // },
    // {
    //   name: 'Google Chrome',
    //   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    // },
  ],

  /* Run your local dev server before starting the tests */
  // webServer: {
  //   command: 'npm run start',
  //   url: 'http://localhost:3000',
  //   reuseExistingServer: !process.env.CI,
  // },
});
