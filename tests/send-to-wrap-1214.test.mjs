// 送信先 on お振込のご案内 (owner rule: no line of 1–3 characters): one line when it fits, otherwise a break only before 「@」,
// and only when both lines have 4 characters or more. PRO and RESOLUTE share the part; the size is unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);

test('送信先: name and @domain kept whole with one break opportunity between; short names are not split; the size is unchanged', async t => {
  const dir = await mkdtemp(join(process.cwd(), '.send-to-1214-')); t.after(() => rm(dir, {recursive: true, force: true}));
  const outfile = join(dir, 'out.cjs');
  const stub = {name: 'stubs', setup(b) {
    b.onResolve({filter: /^(next\/navigation|@clerk\/nextjs)$/}, a => ({path: a.path, namespace: 'stub'}));
    b.onLoad({filter: /.*/, namespace: 'stub'}, () => ({contents: 'exports.useRouter = () => ({refresh() {}}); exports.SignIn = () => null;', loader: 'js'}));
    b.onLoad({filter: /\.module\.css$/}, () => ({contents: 'export default new Proxy({}, {get: (_, k) => String(k)});', loader: 'js'}));
  }};
  await build({entryPoints: ['app/resolute/bank/parts.tsx'], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime', 'react-dom'], plugins: [stub], alias: {'@': '.'}, logLevel: 'silent'});
  const {SendToAddress} = require(outfile);
  const React = require('react'), {renderToStaticMarkup} = require('react-dom/server');
  const html = address => renderToStaticMarkup(React.createElement(SendToAddress, {address}));
  assert.equal(html('aws.7144.aws@gmail.com'), '<span class="sendTo"><span>aws.7144.aws</span><wbr/><span>@gmail.com</span></span>');
  assert.equal(html('ab@example.jp'), '<span class="sendTo"><span>ab@example.jp</span></span>', 'a name of 1–3 characters is never put on its own line');
  assert.equal(html('abcd@example.jp'), '<span class="sendTo"><span>abcd</span><wbr/><span>@example.jp</span></span>');
  for (const guide of ['../app/resolute/bank/guide.tsx', '../app/research/pro/bank/guide.tsx']) assert.match(read(guide), /<SendToAddress address=\{sendTo\} \/>/);
  const css = read('../app/resolute/bank/styles.module.css');
  assert.match(css, /\.table dd \.sendTo\{min-width:0;font-weight:500;color:#e9dcb8\}/);
  assert.match(css, /\.table dd \.sendTo span\{display:inline-block;max-width:100%;word-break:break-all;text-wrap:balance\}/);
  assert.match(css, /\.table dd\{[^}]*font-size:13\.5px/, 'the size is unchanged');
});
