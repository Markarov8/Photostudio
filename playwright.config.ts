import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
const port = process.env.STUDIO_TEST_PORT || '3911'
const baseURL = 'http://127.0.0.1:' + port
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  timeout: 60000,
  use: {
    baseURL,
    trace: 'retain-on-failure',
    launchOptions: {
      ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM }
        : existsSync('/usr/bin/chromium') ? { executablePath: '/usr/bin/chromium' }
        : process.platform === 'win32' ? { channel: 'chromium' } : {}),
    },
  },
  globalSetup: './e2e/launch.js',
})
