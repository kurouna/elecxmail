// elecxmail の紹介動画用のデモを開く (依存パッケージなし)。
//   node demo/run.mjs                 日本語のデモを Chrome の別ウィンドウ (1280x720) で開く
//   node demo/run.mjs en              英語のデモ
//   node demo/run.mjs ja --speed=1.5  速さを変える (2 なら 2 倍速)
//   node demo/run.mjs --size=1920x1080  ウィンドウの大きさ
//   node demo/run.mjs --no-open       Chrome を開かずに URL だけ出す (ふだんのブラウザで開くとき)
// 開いたウィンドウを画面の録画で撮り、クリックで始める。Chrome のウィンドウを閉じると終わる (Ctrl+C でも)。
// ダミーのデータと Gmail もどきは、テストのもの (tests/fixture) を使う。拡張機能のファイルは /ext/ から読む。
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome, serve } from '../tests/serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const fixture = join(root, 'tests', 'fixture');
const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const lang = args.includes('en') ? 'en' : 'ja';
const speed = Number(opt('speed')) || 1;
const [width, height] = (opt('size') || '1280x720').split('x').map(Number);

// /ext/ は拡張機能、/demo/ はこのフォルダ、ほかは Gmail もどき
const { server, origin } = await serve([
  ['/ext/', root],
  ['/demo/', here],
  ['/', fixture],
]);
// pip=1: キーの一覧の別ウィンドウを、ページの中の枠で見せる (本物の Picture-in-Picture は録画の範囲の外に出るため)
const url = `${origin}/demo/demo.html?lang=${lang}&speed=${speed}&pip=1`;
console.log(url);

if (args.includes('--no-open')) {
  console.log('Ctrl+C で終わります');
} else {
  const chromePath = findChrome();
  if (!chromePath) {
    console.error('Chrome が見つかりません。環境変数 CHROME に場所を入れるか、--no-open で URL を開いてください');
    server.close();
    process.exit(2);
  }
  // ふだんの Chrome とは別のプロファイルで開く (入れてある拡張機能が動かないように)
  const profile = mkdtempSync(join(tmpdir(), 'exm-demo-'));
  const chrome = spawn(chromePath, [`--app=${url}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`, '--no-first-run', '--no-default-browser-check'], { stdio: 'ignore' });
  const quit = () => {
    server.close();
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
    process.exit(0);
  };
  chrome.on('exit', quit);
  process.on('SIGINT', () => {
    chrome.kill();
    quit();
  });
}
