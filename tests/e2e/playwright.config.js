// Tests that click through the real app (docs/E2E_TESTS.md). Run with: npm run test:e2e
const path = require('path');
const { defineConfig } = require('@playwright/test');

const out = path.resolve(__dirname, '..', '..', 'artifacts', 'e2e');

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: '*.spec.js',
  globalSetup: require.resolve('./build-app.js'),
  outputDir: path.join(out, 'results'),
  // Each test starts its own app with its own profile folder, so they do not see each other's data.
  fullyParallel: true,
  workers: 3,
  timeout: 60000,
  expect: { timeout: 10000 },
  use: { actionTimeout: 8000 },
  reporter: [['list'], ['html', { outputFolder: path.join(out, 'report'), open: 'never' }]]
});
