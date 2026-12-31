// elecxmail のテストを、ヘッドレスの Chrome で動かす (依存パッケージなし)。
//   node tests/run.mjs            すべてのテスト
//   node tests/run.mjs cancel     名前に "cancel" を含むテストだけ
//   EXM_SHOTS=フォルダ             テストの終わりの画面を PNG で保存する (見た目の確認用)
//   EXM_JOBS=数                 並べて動かす Chrome の数 (既定 4)
// Chrome の場所は、環境変数 CHROME で変えられる。
//
// tests/fixture/ の Gmail もどき (test.html) を 1 つのテストごとに開き直し、
// cases.js の __run(名前) を呼んで結果を受け取る。拡張機能のファイルは /ext/ から読む。
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome, openChrome, serve } from './serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const fixture = join(here, 'fixture');
const filter = process.argv[2] || '';
const jobs = Math.max(1, Number(process.env.EXM_JOBS) || 4);

const { server, origin } = await serve(
  [
    ['/ext/', root],
    ['/', fixture],
  ],
  { keep: true },
);

const chromePath = findChrome();
if (!chromePath) {
  console.error('Chrome が見つかりません。環境変数 CHROME に場所を入れてください');
  server.close();
  process.exit(2);
}

// テストのページを開き、使えるようになるまで待つ
async function open(page, query) {
  await page.send('Page.navigate', { url: `${origin}/test.html?${query}` });
  for (let i = 0; i < 200 && !page.isDead(); i++) {
    await new Promise((r) => setTimeout(r, 50));
    try {
      if (await page.evaluate('window.__ready === true && !!window.__cases')) return;
    } catch {
      // 読み込みの途中
    }
  }
  throw new Error(page.isDead() || 'test page did not load');
}

let failed = 0;
let passed = 0;

async function runCase(page, c) {
  let result;
  try {
    await open(page, `case=${encodeURIComponent(c.name)}&${c.query}`);
    result = await page.evaluate(`window.__run(${JSON.stringify(c.name)})`); // 30 秒で終わらなければ失敗になる (openChrome)
    if (process.env.EXM_SHOTS) {
      const shot = await page.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(process.env.EXM_SHOTS, `${c.name.replace(/\W+/g, '_')}.png`), Buffer.from(shot.result.data, 'base64'));
    }
  } catch (e) {
    result = { ok: false, error: String(e.message || e) };
  }
  if (result?.ok) {
    passed++;
    console.log(`  ok   ${c.name}`);
  } else {
    failed++;
    console.log(`  FAIL ${c.name}\n       ${result?.error}`);
  }
}

// 残りのテスト queue を、空になるまで 1 つずつ動かす。Chrome が落ちるか固まったら、開き直して続ける
async function work(queue, page = null) {
  try {
    while (queue.length) {
      if (!page || page.isDead()) {
        await page?.close();
        page = null;
        page = await openChrome(chromePath, 'exm-test-');
      }
      const c = queue.shift();
      if (c) await runCase(page, c);
    }
  } finally {
    await page?.close();
  }
}

try {
  const first = await openChrome(chromePath, 'exm-test-');
  let queue = [];
  try {
    await open(first, 'list=1');
    const cases = (await first.evaluate('JSON.stringify(window.__cases.map((c) => ({ name: c.name, query: c.query || "" })))')) || '[]';
    queue = JSON.parse(cases).filter((x) => x.name.includes(filter));
  } catch (e) {
    await first.close();
    throw e;
  }
  // Chrome を並べて動かし、空いたものから次のテストを取る。1 つが開けなくても、ほかで残りを動かす
  const all = Array.from({ length: Math.max(1, Math.min(jobs, queue.length)) }, (_, i) => work(queue, i ? null : first));
  for (const r of await Promise.allSettled(all)) if (r.status === 'rejected') console.error(String(r.reason?.message || r.reason));
  // どの Chrome も開けず、動かせなかったテスト
  for (const c of queue) {
    failed++;
    console.log(`  FAIL ${c.name}\n       動かせませんでした`);
  }
} finally {
  server.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
if (!passed && !failed) console.error(`"${filter}" に合うテストがありません`);
process.exit(failed || !passed ? 1 : 0);
