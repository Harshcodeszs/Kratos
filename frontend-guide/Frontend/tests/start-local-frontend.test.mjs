import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {createServer} from 'node:net';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';
import vm from 'node:vm';

const guide = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const launcher = join(guide, 'start-local-frontend.ps1');
const config = join(guide, 'Frontend', 'js', 'core', 'config.js');

test('local launcher serves compatible config from memory on loopback without changing the cloud file', async (t) => {
  const port = await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const chosen = server.address().port;
      server.close(() => resolve(chosen));
    });
  });
  const before = await readFile(config, 'utf8');
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', launcher], {
    cwd: guide,
    env: {...process.env, KRATOS_LOCAL_ANON_KEY: 'local-test-public-anon',
      KRATOS_LOCAL_FRONTEND_PORT: String(port), SUPABASE_SERVICE_ROLE_KEY: 'never-serve-this-secret'},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error(`Launcher startup timed out: ${output}`)), 10000);
      child.stdout.on('data', (chunk) => {
        output += chunk;
        if (output.includes('Serving local frontend')) {
          clearTimeout(timeout);
          resolve();
        }
      });
      child.stderr.on('data', (chunk) => { output += chunk; });
      child.once('exit', (code) => {
        clearTimeout(timeout);
        reject(Error(`Launcher exited ${code}: ${output}`));
      });
    });
    const response = await fetch(`http://127.0.0.1:${port}/js/core/config.js`);
    assert.equal(response.status, 200);
    const source = await response.text();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.ok(!source.includes('never-serve-this-secret'));
    assert.ok(!source.includes('bbbgzhcykzcmzkhwabmk.supabase.co'));
    const context = vm.createContext({});
    const values = vm.runInContext(
      source.replaceAll('export const ', 'const ') +
      '\n({SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, API_BASE, USE_MOCK})', context);
    assert.deepEqual(JSON.parse(JSON.stringify(values)), {
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_PUBLISHABLE_KEY: 'local-test-public-anon',
      API_BASE: 'http://127.0.0.1:8000/api',
      USE_MOCK: false,
    });
    for (const asset of ['/pages/onboarding/assessment.html',
      '/js/pages/assessment.js', '/js/features/assessment-steps.js',
      '/js/features/equipment.js', '/js/services/assessment.service.js']) {
      const served = await fetch(`http://127.0.0.1:${port}${asset}`, {
        headers: {'If-Modified-Since': 'Wed, 01 Jan 2031 00:00:00 GMT'},
      });
      assert.equal(served.status, 200, `${asset} must not serve stale browser modules`);
      assert.equal(served.headers.get('cache-control'), 'no-store', asset);
      assert.ok((await served.text()).length > 100, asset);
    }
    assert.equal((await fetch(`http://127.0.0.1:${port}/pages/app/workout-schedule.html`)).status, 200);
    await assert.rejects(fetch(`http://127.0.0.2:${port}/js/core/config.js`));
    assert.equal(await readFile(config, 'utf8'), before);
  } finally {
    if (child.pid) {
      try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {stdio: 'ignore'}); }
      catch { /* Child may already have exited. */ }
    }
  }
});
