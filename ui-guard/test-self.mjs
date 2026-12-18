import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const guardScript = path.join(currentDir, 'run-ui-guard.mjs');

const HEALTHY_HTML = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Page saine</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: sans-serif; color: #111827; background: #ffffff; }
    .layout { min-height: 100vh; display: flex; flex-direction: column; }
    header { flex-shrink: 0; padding: 16px 24px; background: #111827; color: #ffffff; }
    header h1 { font-size: 24px; line-height: 1.3; }
    main { flex: 1; padding: 24px; }
  </style>
</head>
<body>
  <div class="layout">
    <header>
      <h1>Interface saine</h1>
    </header>
    <main>
      <p>Contenu valide sans debordement ni ecrasement.</p>
    </main>
  </div>
</body>
</html>`;

const CRUSHED_HEADER_HTML = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Header ecrase</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: sans-serif; color: #111827; background: #ffffff; }
    .layout { height: 100vh; display: flex; flex-direction: column; }
    header { overflow: hidden; background: #111827; color: #ffffff; }
    header h1 { font-size: 24px; line-height: 1.3; padding: 16px 24px; }
    main { height: 100vh; flex-shrink: 0; padding: 24px; background: #f3f4f6; }
  </style>
</head>
<body>
  <div class="layout">
    <header>
      <h1>Titre ecrase sans shrink-0</h1>
    </header>
    <main>
      <p>Le main sans contrainte ecrase le header dans un flex-col.</p>
    </main>
  </div>
</body>
</html>`;

function startFixtureServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/healthy') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(HEALTHY_HTML);
        return;
      }
      if (req.url === '/crushed-header') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(CRUSHED_HEADER_HTML);
        return;
      }
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    });
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, port: address.port });
    });
  });
}

function runGuard(baseUrl, route, artifactsDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [guardScript], {
      env: {
        ...process.env,
        UI_BASE_URL: baseUrl,
        UI_ROUTES: route,
        UI_ARTIFACTS_DIR: artifactsDir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', async (status) => {
      try {
        const reportRaw = await fs.readFile(
          path.join(artifactsDir, 'report.json'),
          'utf8'
        );
        resolve({
          status,
          stdout,
          stderr,
          report: JSON.parse(reportRaw),
        });
      } catch (error) {
        reject(error);
      }
    });
  });
}

async function main() {
  const { server, port } = await startFixtureServer();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ui-guard-self-test-'));

  try {
    const healthyDir = path.join(tempRoot, 'healthy');
    const healthyRun = await runGuard(baseUrl, '/healthy', healthyDir);
    assert.equal(
      healthyRun.status,
      0,
      `Expected /healthy to pass, got status ${healthyRun.status}:\n${healthyRun.stderr}`
    );
    assert.equal(healthyRun.report.passed, true);
    assert.equal(healthyRun.report.totalChecks, 2);
    console.log('PASS: /healthy accepted on desktop and mobile');

    const crushedDir = path.join(tempRoot, 'crushed');
    const crushedRun = await runGuard(baseUrl, '/crushed-header', crushedDir);
    assert.notEqual(
      crushedRun.status,
      0,
      'Expected /crushed-header to fail, but it passed'
    );
    assert.equal(crushedRun.report.passed, false);
    const geometryFailures = crushedRun.report.checks.flatMap((check) =>
      check.failures.filter((failure) => failure.type === 'geometry')
    );
    assert.ok(
      geometryFailures.length > 0,
      `Expected geometry failures on /crushed-header, got: ${JSON.stringify(crushedRun.report.checks)}`
    );
    console.log(
      `PASS: /crushed-header rejected with ${geometryFailures.length} geometry failures`
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
