// Starts the real GrafcetStudio.App.exe and connects Playwright to the page inside it (WebView2).
// The user's own data is never used: USERPROFILE points the app's %APPDATA% / %LOCALAPPDATA% at a temporary folder.
const base = require('@playwright/test');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');

const exe = path.resolve(__dirname, '..', '..', 'artifacts', 'e2e', 'app', 'GrafcetStudio.App.exe');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(what, timeout, probe) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > end) throw new Error('Timed out waiting for ' + what);
    await sleep(100);
  }
}

class App {
  constructor(profile) {
    this.profile = profile;
    this.webviewData = path.join(profile, 'WebView2');
    /** Errors the page threw, over every start of the app. */
    this.errors = [];
  }

  async start() {
    // WebView2 picks a free port and writes it to this file.
    const portFile = path.join(this.webviewData, 'EBWebView', 'DevToolsActivePort');
    fs.rmSync(portFile, { force: true });
    this.process = spawn(exe, [], {
      cwd: path.dirname(exe),
      stdio: 'ignore',
      env: {
        ...process.env,
        USERPROFILE: this.profile,
        APPDATA: path.join(this.profile, 'AppData', 'Roaming'),
        LOCALAPPDATA: path.join(this.profile, 'AppData', 'Local'),
        WEBVIEW2_USER_DATA_FOLDER: this.webviewData,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=0'
      }
    });
    const port = await waitFor('the app to open its page', 30000, () => {
      if (this.process.exitCode !== null) throw new Error('The app closed while starting, exit code ' + this.process.exitCode);
      try { return fs.readFileSync(portFile, 'utf8').split('\n')[0].trim(); } catch (e) { return null; }
    });
    this.browser = await base.chromium.connectOverCDP('http://127.0.0.1:' + port);
    const context = this.browser.contexts()[0];
    this.page = await waitFor('index.html', 15000, () => context.pages().find(p => p.url().includes('grafcet.local')));
    this.page.on('pageerror', e => this.errors.push(e.stack || e.message));
    await this.page.locator('.tab').first().waitFor();
    return this.page;
  }

  /** Closes the window like the user does, so the browser part writes its data to disk. */
  async close() {
    const child = this.process;
    if (!child) return;
    this.process = null;
    const closed = () => child.exitCode !== null || child.signalCode !== null;
    if (!closed()) spawnSync('taskkill', ['/PID', String(child.pid)]);
    try {
      await waitFor('the app to close', 10000, closed);
    } catch (e) {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
      throw e;
    } finally {
      if (this.browser) await this.browser.close().catch(() => {});
    }
    // The browser processes end a moment after the window; only then can the folder be opened again or deleted.
    await waitFor('WebView2 to close', 10000, () => {
      try { fs.rmSync(path.join(this.webviewData, 'EBWebView', 'lockfile'), { force: true }); return true; } catch (e) { return false; }
    });
  }

  async restart() {
    await this.close();
    return this.start();
  }
}

/** WebView2's last helper processes hold files for some seconds after the window is gone. */
async function removeProfile(profile) {
  try {
    await waitFor('the profile folder to be free', 20000, () => {
      try { fs.rmSync(profile, { recursive: true, force: true }); return true; } catch (e) { return false; }
    });
  } catch (e) {
    // Says nothing about the app: the test keeps its own result.
    console.warn('Could not delete the temporary profile ' + profile);
  }
}

const test = base.test.extend({
  app: async ({}, use, testInfo) => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'grafcet-e2e-'));
    for (const dir of ['Roaming', 'Local']) fs.mkdirSync(path.join(profile, 'AppData', dir), { recursive: true });
    fs.mkdirSync(path.join(profile, 'Downloads'));
    const app = new App(profile);
    try {
      await app.start();
      await use(app);
      if (testInfo.status !== testInfo.expectedStatus && app.process) {
        await testInfo.attach('screenshot', { body: await app.page.screenshot(), contentType: 'image/png' });
      }
    } finally {
      await app.close();
      await removeProfile(profile);
    }
    base.expect(app.errors, 'errors thrown in the page').toEqual([]);
  }
});

module.exports = { test, expect: base.expect };
