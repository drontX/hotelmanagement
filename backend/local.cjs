const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const test = process.argv.includes('--test');
process.chdir(__dirname);
process.env.DATABASE_URL = test ? 'file:./test-'+randomUUID()+'.db' : 'file:./hotel.db';
function run(program, ...args) {
  const result = spawnSync(process.execPath, [require.resolve(program), ...args], {
    stdio: 'inherit', windowsHide: true
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
async function main() {
  if (!test && !process.argv.includes('--setup')) {
    const port = Number(process.env.BACKEND_PORT || 4000);
    const host = process.env.HOTEL_HOST || '127.0.0.1';
    const url = 'http://127.0.0.1:' + port;
    if (['127.0.0.1', 'localhost', '0.0.0.0'].includes(host)) {
      try {
        const response = await fetch(url + '/api/state', {
          signal: AbortSignal.timeout(3000), redirect: 'manual'
        });
        const state = response.ok && await response.json().catch(() => null);
        if (state?.settings?.checkIn && state.roomStatus && Array.isArray(state.types) && Array.isArray(state.blocks)) {
          console.log('Stellarys đang chạy. Mở ' + url);
          return;
        }
        console.error('Cổng ' + port + ' đang phục vụ ứng dụng khác hoặc API chưa sẵn sàng.');
        process.exitCode = 1;
        return;
      } catch (error) {
        if (error.cause?.code !== 'ECONNREFUSED') throw error;
      }
    }
  }
  launch();
}

function launch() {
const schema = '--schema=prisma/schema.sqlite.prisma';
const cli = path.join(path.dirname(require.resolve('prisma/package.json')), 'build/index.js');
const fs = require('node:fs');
const generated = path.resolve(path.dirname(require.resolve('@prisma/client')), '../../.prisma/client/schema.prisma');
if (!fs.existsSync(generated) || fs.statSync('prisma/schema.sqlite.prisma').mtimeMs > fs.statSync(generated).mtimeMs ||
    !fs.readFileSync(generated,'utf8').includes('model WebSession')) run(cli,'generate',schema);
// SQLite on Windows needs the file to exist before the first schema push.
fs.closeSync(fs.openSync(path.join('prisma',path.basename(process.env.DATABASE_URL)),'a'));
run(cli, 'db', 'push', schema, '--skip-generate');
if (test) {
  try { run('tsx/cli', '--test', 'tests/hotel.test.ts'); }
  finally {
    const name = path.basename(process.env.DATABASE_URL);
    if (/^test-[a-f0-9-]+\.db$/.test(name)) require('node:fs').rmSync(path.join('prisma',name),{force:true});
  }
} else if (!process.argv.includes('--setup')) run('tsx/cli','src/index.ts');
}

main().catch(error => {
  console.error('Không thể khởi động Stellarys.', error.message);
  process.exitCode = 1;
});
