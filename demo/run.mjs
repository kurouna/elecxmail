// elecxmail の紹介動画用のデモを開く (依存パッケージなし)。
//   node demo/run.mjs                 日本語のデモを Chrome の別ウィンドウ (1280x720) で開く
//   node demo/run.mjs en              英語のデモ
//   node demo/run.mjs ja --speed=1.5  速さを変える (2 なら 2 倍速)
//   node demo/run.mjs --size=1920x1080  ウィンドウの大きさ
//   node demo/run.mjs --no-open       Chrome を開かずに URL だけ出す (ふだんのブラウザで開くとき)
// 開いたウィンドウを画面の録画で撮り、クリックで始める。Chrome のウィンドウを閉じると終わる (Ctrl+C でも)。
// ダミーのデータと Gmail もどきは、テストのもの (tests/fixture) を使う。拡張機能のファイルは /ext/ から読む。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const fixture = join(root, 'tests', 'fixture');
const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const lang = args.includes('en') ? 'en' : 'ja';
const speed = Number(opt('speed')) || 1;
const [width, height] = (opt('size') || '1280x720').split('x').map(Number);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  let p;
  try {
    p = decodeURIComponent(req.url.split('?')[0]);
  } catch {
    res.writeHead(400);
    return res.end('bad request');
  }
  // /ext/ は拡張機能、/demo/ はこのフォルダ、ほかは Gmail もどき
  const [base, rest] = p.startsWith('/ext/') ? [root, p.slice(5)] : p.startsWith('/demo/') ? [here, p.slice(6)] : [fixture, p];
  const file = normalize(join(base, rest));
  if (!file.startsWith(base + sep) || !existsSync(file)) {
    res.writeHead(404);
    return res.end('not found');
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
// pip=1: キーの一覧の別ウィンドウを、ページの中の枠で見せる (本物の Picture-in-Picture は録画の範囲の外に出るため)
const url = `http://127.0.0.1:${server.address().port}/demo/demo.html?lang=${lang}&speed=${speed}&pip=1`;
console.log(url);

if (args.includes('--no-open')) {
  console.log('Ctrl+C で終わります');
} else {
  const CHROME_PATHS = [
    process.env.CHROME,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  const chromePath = CHROME_PATHS.find((p) => existsSync(p));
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
