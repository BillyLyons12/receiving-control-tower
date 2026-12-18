const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDatabase } = require('../sqlite');

test('backup writes a readable copy and prunes old ones', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rct-'));
  fs.writeFileSync(path.join(dir, 'receiving-2020-01-01.db'), 'old');
  const db = openDatabase(':memory:');
  db.exec("CREATE TABLE t (x); INSERT INTO t VALUES (42);");
  const b = require('../backup').start(db, { backup: { folder: dir, keepDays: 30 } }, () => {});
  const s = await b.runBackup('test');
  assert.strictEqual(s.error, null);
  const copy = openDatabase(path.join(dir, s.lastFile), { readOnly: true });
  assert.strictEqual(copy.prepare('SELECT x FROM t').get().x, 42);
  assert.ok(!fs.existsSync(path.join(dir, 'receiving-2020-01-01.db')));
});
