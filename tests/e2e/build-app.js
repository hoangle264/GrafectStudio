// Builds the app into artifacts/e2e/app, apart from bin/, so the tests also run while the app is open.
// E2E_SKIP_BUILD=1 uses the last build (only when nothing in src/ changed).
const path = require('path');
const { execSync } = require('child_process');

const repo = path.resolve(__dirname, '..', '..');

module.exports = async () => {
  if (process.env.E2E_SKIP_BUILD === '1') return;
  const run = command => {
    try { execSync(command, { cwd: repo, stdio: 'pipe' }); }
    catch (e) { throw new Error(command + '\n' + e.stdout + e.stderr); }
  };
  run('npx tsc');
  run('dotnet build src/GrafcetStudio.App/GrafcetStudio.App.csproj -c Debug -o artifacts/e2e/app -nologo -v q -clp:ErrorsOnly');
};
