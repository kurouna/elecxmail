// 設定の既定値。content と options で共有する。
const EXM_DEFAULTS = {
  enabled: true, // Gmail を開いたら端末風の画面で表示する
  theme: 'dark', // dark / light / auto (OS の設定に合わせる)
  fontSize: 14, // 文字の大きさ (px)
  folderWidth: 28, // フォルダ欄の幅 (半角の文字数)
  summaryHeight: 38, // サマリ欄の高さ (右側に占める割合 %)
  draftBuffer: true, // メールを端末風の下書きバッファで書く
  draftWindow: true, // 下書きバッファを専用ウィンドウで開き、Emacs の編集キーを使う (draftBuffer がオンのときだけ)
  messageFormat: 'html', // メッセージの表示の既定: html / text (M で切り替え)
  htmlDark: false, // 暗いテーマでは HTML メールも色を反転して暗くする
};

// 数の設定の範囲 [最小, 最大]
const EXM_LIMITS = {
  fontSize: [10, 24],
  folderWidth: [16, 60],
  summaryHeight: [15, 85],
};

// 数の設定 key の値 v を範囲に収める。空や数でないものは既定値、0 は最小の値。content (欄の大きさを変える操作) と options (入力欄) で共有する
const exmClamp = (key, v) => {
  const [min, max] = EXM_LIMITS[key];
  const n = v == null || v === '' || Number.isNaN(Number(v)) ? EXM_DEFAULTS[key] : Math.round(Number(v));
  return Math.min(max, Math.max(min, n));
};

// 暗いテーマで出すか (auto は OS の設定に合わせる)
const exmIsDark = (theme) => theme === 'dark' || (theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);

// 専用ウィンドウの下書きを使う設定か。キーの一覧に編集のキーを出すかにも使う
const exmUsesDraftWindow = (s) => !!(s.draftBuffer && s.draftWindow);
