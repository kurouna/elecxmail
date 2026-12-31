// スヌーズの日時の読み書き。Gmail の画面にも、端末風の画面の状態にも触らない。
const exmWhen = (() => {
  // 曜日は、一覧でもメッセージの Date: でも、画面の言語によらず英語で出す
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // 日時の書き方を読む。読めなければ null
  //   9:00 / 09:00 / 0900 / 900  次のその時刻 (今日のその時刻が過ぎていれば明日)
  //   12/24 9:00 / 12/24 0900    その日のその時刻 (年を書かずに今日より前の日なら来年)
  //   2027/1/5 9:00 / 12/24      年も書ける。時刻を書かなければ、Gmail の欄の時刻 (8:00) のまま
  //   全角の数字や「：」「／」も使える
  function parseWhen(text, now = new Date()) {
    const m = text
      .normalize('NFKC')
      .trim()
      // 日付と時刻の間には空白が要る (12/240900 は読まない)
      .match(/^(?:(?:(\d{4})[/-])?(\d{1,2})[/-](\d{1,2}))?(?:(?:^|\s+)(\d{1,2}):?(\d{2}))?$/);
    if (!m || (!m[3] && !m[5])) return null;
    const time = m[5] ? { h: Number(m[4]), m: Number(m[5]) } : null;
    if (time && (time.h > 23 || time.m > 59)) return null;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (!m[3]) {
      const date = new Date(today);
      // 時刻は Date で組み立てて比べる (サマータイムの切り替わる日も、ずれないように)
      if (new Date(now.getFullYear(), now.getMonth(), now.getDate(), time.h, time.m) <= now) date.setDate(date.getDate() + 1);
      return { date, time };
    }
    const [mo, d] = [Number(m[2]) - 1, Number(m[3])];
    // 2/30 のような日は Date が次の月にずらすので、ずれたら読めない日
    const day = (y) => {
      const date = new Date(y, mo, d);
      return date.getMonth() === mo && date.getDate() === d ? date : null;
    };
    let date = day(m[1] ? Number(m[1]) : now.getFullYear());
    if (date && !m[1] && date < today) date = day(now.getFullYear() + 1);
    return date ? { date, time } : null;
  }

  // 日時を見せる形 (12/24(Thu) 9:00)。今年でなければ年も付ける (2027/12/24(Fri) 9:00)。
  // 年を省くのは見せるときだけ。Gmail には、date の年まで書く (gmailDateText)
  function whenText({ date, time }, now = new Date()) {
    const hm = time ? ` ${time.h}:${String(time.m).padStart(2, '0')}` : '';
    const y = date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}/`;
    return `${y}${date.getMonth() + 1}/${date.getDate()}(${WEEKDAYS[date.getDay()]})${hm}`;
  }

  // Gmail の日付・時刻の欄と同じ書き方で書く。欄に最初から入っている値 (sample) と同じになる書き方を、
  // Intl の書き方から探す (日本語なら 2026/12/24 と 9:00、英語なら Dec 24, 2026 と 9:00 AM など)。見つからなければ 2026/12/24 と 9:00
  function sameFormat(sample, probes, target, optionSets) {
    const norm = (s) => s.replace(/[\u202f\u00a0]/g, ' ').trim();
    const locales = [...new Set([document.documentElement.lang, navigator.language, 'ja-JP', 'en-US', 'en-GB'].filter(Boolean))];
    for (const loc of locales) {
      for (const o of optionSets) {
        let f;
        try {
          f = new Intl.DateTimeFormat(loc, o);
        } catch {
          continue;
        }
        if (probes.some((p) => norm(f.format(p)) === norm(sample))) return norm(f.format(target));
      }
    }
    return null;
  }

  // 日付の欄には、最初は今日か、その近くの日付が入っている (夜遅くは明日になることがある)
  const nearDays = () => Array.from({ length: 10 }, (_, i) => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + i - 2);
  });
  const gmailDateText = (sample, date) =>
    sameFormat(sample, nearDays(), date, [
      { year: 'numeric', month: '2-digit', day: '2-digit' },
      { year: 'numeric', month: 'numeric', day: 'numeric' },
      { year: 'numeric', month: 'short', day: 'numeric' },
      { year: 'numeric', month: 'long', day: 'numeric' },
    ]) ?? `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}`;

  // 時刻の欄には、最初は 8:00 などが入っている (何時かは決めずに、0 時から 23 時まで試す)
  function gmailTimeText(sample, { h, m }) {
    const at = (hh, mm) => new Date(2000, 0, 1, hh, mm);
    const mm = Number(sample.match(/:(\d{2})/)?.[1] ?? 0);
    const probes = Array.from({ length: 24 }, (_, hh) => at(hh, mm));
    return (
      sameFormat(sample, probes, at(h, m), [
        { hour: 'numeric', minute: '2-digit' },
        { hour: 'numeric', minute: '2-digit', hour12: false },
        { hour: 'numeric', minute: '2-digit', hour12: true },
        { hour: '2-digit', minute: '2-digit', hour12: false },
      ]) ?? `${h}:${String(m).padStart(2, '0')}`
    );
  }

  // Gmail が一覧の行に出す、スヌーズの期限の文字を読む ({ date, time }。時刻が分からなければ time は null。読めなければ null)。
  // 今日なら時刻だけ (6:00 PM、18:00)、ほかの日は日付だけ (1/2/27、2027/01/02、Dec 24)。lang は画面の言語
  function parseUntil(text, lang, now = new Date()) {
    const s = plain(text);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const m = s.match(/^(\d{1,2}):(\d{2})(?: ([AP])M)?$/i);
    if (!m) {
      const date = daysOf(lang, today).get(s);
      return date ? { date, time: null } : null;
    }
    const time = { h: Number(m[1]), m: Number(m[2]) };
    if (m[3]) {
      if (time.h < 1 || time.h > 12) return null;
      time.h = (time.h % 12) + (/p/i.test(m[3]) ? 12 : 0);
    }
    return time.h > 23 || time.m > 59 ? null : { date: today, time };
  }
  const plain = (s) => s.normalize('NFKC').replace(/\s+/g, ' ').trim();
  // 今日から 3 年分の、その言語での短い日付 → 日。月と日の順は言語で違うので、文字を読み解かずに、同じ文字になる日を探す
  let days = { key: '' };
  function daysOf(lang, today) {
    const key = `${lang} ${today.getTime()}`;
    if (days.key === key) return days.map;
    const map = new Map();
    try {
      const formats = [{ dateStyle: 'short' }, { month: 'short', day: 'numeric' }].map((o) => new Intl.DateTimeFormat(lang, o));
      for (let i = 0; i < 366 * 3; i++) {
        const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
        for (const s of formats.map((f) => plain(f.format(d)))) if (!map.has(s)) map.set(s, d); // 年のない日付は、近い方
      }
    } catch {
      // 言語が分からない (日付は読まない)
    }
    days = { key, map };
    return map;
  }

  return { WEEKDAYS, parseUntil, parseWhen, whenText, gmailDateText, gmailTimeText };
})();
