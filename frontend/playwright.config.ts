import { defineConfig, devices } from '@playwright/test';

// Browser tests and screenshots for the PWA. Starts the Vite dev server
// (or reuses one already running on :5173). Live data needs the backend:
// set VITE_API_PROXY_TARGET=http://localhost:3000 in frontend/.env.
export default defineConfig({
  testDir: './e2e',
  outputDir: './e2e/.results',
  reporter: 'list',
  // More parallel browsers make Firefox screenshots time out on this laptop.
  workers: 3,
  use: { baseURL: 'http://localhost:5173' },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    // The owner uses Firefox; some layout bugs only show there.
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
