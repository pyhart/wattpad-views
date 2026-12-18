// One-time setup, on your main computer:  npm run cloud-setup
// It puts your new database address and a hash of your Witty ID and password into your own
// Cloudflare project (as secrets, never files), then deploys. After that, the phone app only
// needs your ID and password to reach the same data.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { spawnSync } = require('child_process');
const { deploy } = require('./cloud-deploy');

const PROJECT = 'witty';
const dir = __dirname;
const FILE = path.join(dir, '.license.json');

function ask(q, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      const write = rl._writeToOutput;
      rl._writeToOutput = function (s) { if (s.includes(q)) write.call(rl, s); };
    }
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()); });
  });
}

function wrangler(args, input) {
  const r = spawnSync('npx', ['--yes', 'wrangler', ...args], { cwd: path.join(dir, 'cloud'), input, encoding: 'utf8', shell: process.platform === 'win32' });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}` };
}

function readCfg() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } }

(async () => {
  let uri = process.env.MONGO_URI || readCfg().mongoUri || '';
  if (!uri) uri = await ask('Your new MongoDB address (mongodb+srv://...): ');
  if (!/^mongodb(\+srv)?:\/\//.test(uri)) { console.log('That is not a MongoDB address. It starts with mongodb:// or mongodb+srv://'); process.exit(1); }

  const id = (await ask('Pick a Witty ID: ')).toLowerCase();
  const password = await ask('Pick a Witty password (8+ characters): ', true);
  if (!id || password.length < 8) { console.log('Need an ID and a password of 8 or more characters.'); process.exit(1); }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, Buffer.from(salt, 'hex'), 100000, 32, 'sha256').toString('hex');

  // The Pages project must exist before secrets can be stored on it.
  const create = wrangler(['pages', 'project', 'create', PROJECT, '--production-branch', 'main']);
  if (!create.ok && !/already|exists/i.test(create.out)) { console.log('Could not create the website project:\n' + create.out.slice(-400)); process.exit(1); }

  const secrets = { MONGO_URI: uri, BOOT_ID: id, BOOT_SALT: salt, BOOT_HASH: hash };
  for (const [name, value] of Object.entries(secrets)) {
    process.stdout.write(`Saving ${name}... `);
    const r = wrangler(['pages', 'secret', 'put', name, '--project-name', PROJECT], value);
    console.log(r.ok ? 'done' : 'failed');
    if (!r.ok) { console.log(r.out.slice(-400)); process.exit(1); }
  }

  fs.writeFileSync(FILE, JSON.stringify({ ...readCfg(), mongoUri: uri }, null, 2));
  console.log('\nSecrets saved. Deploying the site and relay...');
  deploy();
})();
