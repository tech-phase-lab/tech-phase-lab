// Apple Pay domain association (RESOLUTE_APPLE_PAY_ENABLED): 404 unless the flag is on and PayPal's file is in place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { GET } from '../app/.well-known/apple-developer-merchantid-domain-association/route.ts';

test('the Apple Pay association file is served only with the flag on and the owner-provided file present', async t => {
  const before = { flag: process.env.RESOLUTE_APPLE_PAY_ENABLED, cwd: process.cwd() };
  const dir = await mkdtemp(join(tmpdir(), 'apple-pay-'));
  t.after(async () => {
    process.chdir(before.cwd);
    if (before.flag === undefined) delete process.env.RESOLUTE_APPLE_PAY_ENABLED; else process.env.RESOLUTE_APPLE_PAY_ENABLED = before.flag;
    await rm(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  delete process.env.RESOLUTE_APPLE_PAY_ENABLED;
  assert.equal((await GET()).status, 404, 'flag off');
  process.env.RESOLUTE_APPLE_PAY_ENABLED = 'true';
  assert.equal((await GET()).status, 404, 'no file yet');
  await mkdir(join(dir, 'lib/resolute/apple-pay'), { recursive: true });
  const file = join(dir, 'lib/resolute/apple-pay/apple-developer-merchantid-domain-association');
  await writeFile(file, '7B227073704964223A2246');
  const served = await GET();
  assert.equal(served.status, 200); assert.equal(await served.text(), '7B227073704964223A2246');
  assert.match(served.headers.get('content-type'), /^text\/plain/);
  await writeFile(file, '<script>\u0000</script>');
  assert.equal((await GET()).status, 404, 'anything but plain text is not served');
});
