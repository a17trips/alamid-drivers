'use strict';
/* Creates the first accounts. Prints the passwords ONCE.
     node seed.js                       -> ops + viewer
     node seed.js ops@x.local viewer@x.local
*/
const crypto = require('crypto');
const db = require('./db');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return 'scrypt$' + salt + '$' + crypto.scryptSync(String(pw), salt, 64).toString('hex');
}
function pw() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += a[crypto.randomInt(a.length)];
  return s;
}

(async () => {
  await db.init();
  const data = await db.load();
  data.users = data.users || [];
  const opsEmail = process.argv[2] || 'ops@alamid.local';
  const viewEmail = process.argv[3] || 'view@alamid.local';
  const people = [
    { name: 'الأوبريشن', role: 'ops', email: opsEmail },
    { name: 'مشاهدة', role: 'viewer', email: viewEmail },
  ];
  const out = [];
  people.forEach((p) => {
    if (data.users.find((u) => u.email === p.email)) { out.push([p.email, '(موجود بالفعل)']); return; }
    const password = pw();
    data.users.push({ id: 'u' + crypto.randomBytes(4).toString('hex'), name: p.name, role: p.role, email: p.email, pass: hashPassword(password), createdAt: new Date().toISOString() });
    out.push([p.email, password]);
  });
  await db.save(data);
  console.log('\n=== ALAMID Drivers accounts ===');
  out.forEach(([e, p]) => console.log(e.padEnd(26), p));
  console.log('==============================\n');
  process.exit(0);
})();
