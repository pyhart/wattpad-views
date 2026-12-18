// Puts the website and the relay online:  npm run cloud-deploy
// Safe to run again after you change the app: it reuses your relay key and redeploys the page.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const PROJECT = 'witty';
const root = __dirname;
const FILE = path.join(root, '.license.json');

function wrangler(cwd, args, input) {
  const r = spawnSync('npx', ['--yes', 'wrangler', ...args], { cwd, input, encoding: 'utf8', shell: process.platform === 'win32' });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}` };
}

function step(label, r, { fatal = true } = {}) {
  console.log(`${label}... ${r.ok ? 'done' : 'failed'}`);
  if (!r.ok && fatal) { console.log(r.out.slice(-600)); process.exit(1); }
  return r.ok;
}

function deploy() {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  const fresh = !cfg.relayKey;
  const key = cfg.relayKey || crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(FILE, JSON.stringify({ ...cfg, relayKey: key, relay: true }, null, 2));

  const relayDir = path.join(root, 'cloud', 'relay');
  const siteDir = path.join(root, 'cloud');

  // The relay worker (Durable Object). Deploy first so the secret below has somewhere to land.
  step('Deploying the relay worker', wrangler(relayDir, ['deploy']));

  // The Pages project. Create it if it is not there yet (ignore "already exists").
  step('Making sure the website project exists', wrangler(siteDir, ['pages', 'project', 'create', PROJECT, '--production-branch', 'main']), { fatal: false });

  if (fresh) {
    step('Saving the relay key on the worker', wrangler(relayDir, ['secret', 'put', 'RELAY_KEY'], key));
    step('Saving the relay key on the website', wrangler(siteDir, ['pages', 'secret', 'put', 'RELAY_KEY', '--project-name', PROJECT], key));
  }

  const dist = path.join(siteDir, 'dist');
  fs.rmSync(dist, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'public'), dist, { recursive: true });
  step('Deploying the website', wrangler(siteDir, ['pages', 'deploy', 'dist', '--project-name', PROJECT, '--branch', 'main', '--commit-dirty=true']));

  // The bare PROJECT.pages.dev subdomain is global; if it was taken, Cloudflare gives a suffixed one
  // (this project is https://witty-8dk.pages.dev). The exact URL is printed by wrangler just above.
  console.log('\nOnline. Use the *.pages.dev URL wrangler printed above (this project: https://witty-8dk.pages.dev). Keep the app running on this computer (npm start) with the relay on.');
}

module.exports = { deploy };
if (require.main === module) deploy();
