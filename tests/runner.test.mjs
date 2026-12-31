// テストとデモを動かすスクリプトそのもののテスト。Chrome を起動できないときも、すぐ終わり、一時フォルダを残さないことを確かめる。
//   node --test tests/runner.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findChrome, launchChrome, openChrome, serve } from './serve.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// 一時フォルダを置くところを、このテストだけの空のフォルダにして fn(場所) を動かす
const inTemp = async (fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'exm-runner-'));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
};

for (const script of ['tests/run.mjs', 'demo/run.mjs'])
  for (const [what, make] of [
    ['フォルダ', (dir) => dir],
    ['プログラムでないファイル', (dir) => (writeFileSync(join(dir, 'fake.exe'), 'text'), join(dir, 'fake.exe'))],
  ])
    test(`${script}: Chrome の代わりに${what}を指すと、起動できないと伝えて終わる`, () =>
      inTemp((bin) =>
        inTemp((temp) => {
          const r = spawnSync(process.execPath, [join(root, script)], { encoding: 'utf8', timeout: 15000, env: { ...process.env, CHROME: make(bin), TEMP: temp, TMP: temp, TMPDIR: temp } });
          assert.equal(r.status, 1, r.stderr);
          assert.match(r.stderr, /Chrome を起動できませんでした/);
          assert.deepEqual(readdirSync(temp), [], '一時フォルダが残っていない');
        }),
      ));

// どちらも、返事を待っているものが失敗になり、続く命令もすぐ失敗する (待ち続けると、全体が終わらない)
for (const [what, limit, act, message] of [
  ['落ちた', 30000, (page) => page.chrome.kill(), /途中で終わりました/],
  ['固まった', 1500, () => {}, /timed out/],
])
  test(`openChrome: Chrome が${what}ら、待たずに失敗にする`, { timeout: 20000 }, async () => {
    const page = await openChrome(findChrome(), 'exm-runner-', limit);
    try {
      assert.equal(await page.evaluate('1 + 1'), 2);
      const waiting = page.evaluate('for (;;);');
      setTimeout(() => act(page), 300);
      await assert.rejects(waiting, message);
      assert.ok(page.isDead(), 'もう使えない');
      const at = performance.now();
      await assert.rejects(page.evaluate('1'), message);
      assert.ok(performance.now() - at < 200, 'すぐ失敗する');
    } finally {
      await page.close();
    }
    assert.throws(() => readdirSync(page.profile), { code: 'ENOENT' });
  });

// テストの間は、同じファイルを何度も読まない (読む間はすべての返事が止まる)。デモは、直したファイルを読み込み直せる
for (const [keep, want] of [
  [true, 'old'],
  [false, 'new'],
])
  test(`serve: keep が ${keep} なら、2 度目は${keep ? '前に読んだ' : 'いまの'}中身を返す`, () =>
    inTemp(async (dir) => {
      const base = join(dir, 'files');
      mkdirSync(base);
      const file = join(base, 'a.js');
      const { server, origin } = await serve([['/', base]], { keep });
      const get = async () => {
        const res = await fetch(`${origin}/a.js`);
        return res.ok ? res.text() : res.status;
      };
      try {
        assert.equal(await get(), 404, 'ないファイルは覚えない');
        writeFileSync(file, 'old');
        assert.equal(await get(), 'old');
        writeFileSync(file, 'new');
        assert.equal(await get(), want);
      } finally {
        server.closeAllConnections();
        server.close();
      }
    }));

test('openChrome: ページは、手前のタブと同じくフォーカスを持つ', async () => {
  const page = await openChrome(findChrome(), 'exm-runner-');
  try {
    assert.equal(await page.evaluate('document.hasFocus()'), true);
  } finally {
    await page.close();
  }
});

test('launchChrome: 終わった後に一時プロファイルを消す', async () => {
  const { chrome, profile, exited, removeProfile } = await launchChrome(findChrome(), 'exm-runner-', ['--headless=new', '--remote-debugging-port=0', 'about:blank']);
  await new Promise((r) => setTimeout(r, 1000));
  assert.ok(readdirSync(profile).length, '使っている');
  chrome.kill();
  await exited;
  await removeProfile();
  assert.throws(() => readdirSync(profile), { code: 'ENOENT' });
});
