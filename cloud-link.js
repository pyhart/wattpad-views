// Links THIS computer to your Witty website without a Cloudflare login.
// Use it on a second computer (for example the always-on PC): paste the relayKey
// from the .witty.json of the computer you first deployed from, and this writes
// a .witty.json here with the relay turned on. Then run: npm start
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const FILE = path.join(__dirname, '.witty.json');
const BOOT = 'https://witty-8dk.pages.dev/api/boot';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question('Paste the relay key (the "relayKey" value from .witty.json on the computer you deployed from): ', (k) => {
  k = String(k || '').trim().replace(/^["']|["']$/g, '');
  if (!k) { console.log('No key entered. Nothing changed.'); rl.close(); return; }
  let c = {};
  try { c = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  c.relay = true;
  c.relayKey = k;
  c.bootUrl = c.bootUrl || BOOT;
  fs.writeFileSync(FILE, JSON.stringify(c, null, 2));
  console.log('\nSaved .witty.json with the relay turned on. Now run:  npm start');
  console.log('You should see:  relay: online at https://witty-8dk.pages.dev');
  rl.close();
});
