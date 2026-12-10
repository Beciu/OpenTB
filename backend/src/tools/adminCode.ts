// A one-time admin code, made at the server (services/admins):
//   docker compose exec backend node dist/tools/adminCode.js
// While nobody runs the server it is the setup code (the first person
// becomes the owner); after that it signs the device that enters it in as
// the owner, to add a passkey: the way back after losing every device.
// Valid for an hour, once; a newer code replaces it. Only someone who can
// run commands on the server gets one.

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { SETUP_TTL_MS, writeSetupCode } from '../services/admins.js';

const file = path.join(config.localDataDir, 'admins.json');
let claimed = false;
try {
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { people?: unknown[] };
  claimed = Array.isArray(data.people) && data.people.length > 0;
} catch { /* no file yet: nobody runs it */ }

const code = await writeSetupCode(claimed ? 'recovery' : 'setup');
const minutes = Math.round(SETUP_TTL_MS / 60_000);
console.log(claimed
  ? `Owner code: ${code}\nEnter it in Settings > Admins within ${minutes} minutes, then add a passkey. It works once.`
  : `Setup code: ${code}\nEnter it in Settings > Admins within ${minutes} minutes to become the owner. It works once.`);
