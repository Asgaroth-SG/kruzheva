import { defineConfig } from '@playwright/test'

const browserName = process.env.TEST_BROWSER || 'chromium'
if (!['chromium', 'firefox', 'webkit'].includes(browserName)) throw new Error('Unsupported TEST_BROWSER')
const executablePath = browserName === 'chromium' ? process.env.TEST_CHROMIUM_PATH : process.env.TEST_BROWSER_PATH

export default defineConfig({
  testDir: './e2e',
  timeout: 45000,
  workers: 1,
  reporter: [['list', { printSteps: true }], ['html', { open: 'never' }]],
  use: {
    browserName,
    viewport: { width: 1366, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { executablePath },
  },
})
