#!/usr/bin/env node
// Cross-platform one-click Cloudflare Workers + D1 deployment orchestrator
// Usage:
//   node scripts/deploy.mjs                # Apply remote D1 migrations + deploy Worker
//   node scripts/deploy.mjs --dry-run      # Validate config & dry-run bundle without remote changes
//   node scripts/deploy.mjs --smoke-url https://your-worker.workers.dev

import { execFileSync } from 'node:child_process';

const args = new Set(process.argv.slice(2));
const isDryRun = args.has('--dry-run');
const isHelp = args.has('--help') || args.has('-h');
const skipMigrate = args.has('--skip-migrate');

function getArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return '';
}

const smokeUrl = getArgValue('--smoke-url');
const dbBinding = getArgValue('--db') || 'DB';

if (isHelp) {
  console.log([
    'Usage: node scripts/deploy.mjs [options]',
    '  --dry-run             Run syntax check and wrangler deploy --dry-run (no remote mutations)',
    '  --db <binding>        D1 binding name (default: DB)',
    '  --skip-migrate        Skip D1 migrations step',
    '  --smoke-url <url>     Verify GET <url>/healthz?deep=1 after deploy',
  ].join('\n'));
  process.exit(0);
}

const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';

function runStep(label, cmd, cmdArgs) {
  console.log(`[deploy] ${label}...`);
  execFileSync(cmd, cmdArgs, { stdio: 'inherit' });
}

async function runDeepSmoke(baseUrl) {
  const target = new URL('/healthz?deep=1', baseUrl).toString();
  console.log(`[deploy] Running deep health smoke check: ${target}`);
  const deadline = Date.now() + 30000;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(target, { signal: AbortSignal.timeout(8000) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok === true) {
        console.log(`[deploy] Deep health OK (status=${data.status}, schema_ok=${data.schema_ok}).`);
        return;
      }
      lastErr = new Error(`HTTP ${res.status}: ${JSON.stringify(data)}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw lastErr || new Error('Deep health smoke check timed out.');
}

async function main() {
  runStep('Syntax check (ESM)', process.execPath, ['scripts/check.mjs']);

  if (isDryRun) {
    runStep('Wrangler deploy dry-run', npxCmd, ['wrangler', 'deploy', '--dry-run']);
    console.log('[deploy] Dry-run completed successfully.');
    return;
  }

  if (!skipMigrate) {
    runStep(`Apply remote D1 migrations (${dbBinding})`, npxCmd, [
      'wrangler',
      'd1',
      'migrations',
      'apply',
      dbBinding,
      '--remote',
    ]);
  }

  runStep('Deploy Cloudflare Worker', npxCmd, ['wrangler', 'deploy']);

  if (smokeUrl) {
    await runDeepSmoke(smokeUrl);
  }

  console.log('[deploy] Deployment completed successfully.');
}

main().catch((err) => {
  console.error('[deploy] Failed:', err?.message || err);
  process.exit(1);
});
