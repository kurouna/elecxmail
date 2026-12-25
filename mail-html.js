// メールの本文の HTML を安全な形にする、文字にする、文字の本文を整える。端末風の画面の状態は使わない。
const exmHtml = (() => {
  const { h, EMOJI } = exmDom;

  function linkify(text) {
    const out = [];
    let last = 0;
    for (const m of text.matchAll(/https?:\/\/[^\s<>"'）」』]+/g)) {
      out.push(text.slice(last, m.index));
      out.push(h('a', { href: m[0], target: '_blank', rel: 'noopener noreferrer' }, m[0]));
      last = m.index + m[0].length;
    }
    out.push(text.slice(last));
    return out;
  }

  function tidyBody(body) {
    const out = [];
    for (const raw of body.replace(/\r/g, '').split('\n')) {
      const line = raw.replace(/[ \t\u00a0]+$/, '');
      if (!line && (!out.length || out[out.length - 1] === '')) continue;
      out.push(line);
    }
    while (out.length && out[out.length - 1] === '') out.pop();
    return out;
  }

  // 書式のあるメールか。文字だけのメール (Gmail では div と br だけになる) は、HTML の表示でも端末風の文字で出す
  const RICH = 'table, img, style, font, b, strong, i, em, u, h1, h2, h3, h4, ul, ol, hr, blockquote, [style], [bgcolor], [color]';

  // Gmail が足したもの (隠れた引用を開く「…」のボタンの画像など) と、絵文字の画像は数えない
  const isRich = (el) => [...el.querySelectorAll(RICH)].some((x) => !x.matches(EMOJI) && !x.closest('[role="button"], .ajR'));

  // 残してよいリンクと、画像などの URL
  const SAFE_URL = /^(https?:|mailto:|tel:|cid:)/i;
  const SAFE_SRC = /^(https?:|data:image\/|cid:)/i;

  // srcset の候補の URL。候補は「URL 説明 (2x など)」をカンマで区切ったもので、URL の中にもカンマがありうる
  // (画像の CDN の width=600,quality=80 など)。HTML の決まりと同じく、URL は空白までの文字として読み、
  // 末尾がカンマなら説明のない候補、そうでなければ次のカンマまでを説明として飛ばす
  function srcsetUrls(v) {
    const urls = [];
    let i = 0;
    for (;;) {
      while (i < v.length && /[\s,]/.test(v[i])) i++;
      if (i >= v.length) return urls;
      const start = i;
      while (i < v.length && !/\s/.test(v[i])) i++;
      const url = v.slice(start, i);
      urls.push(url.replace(/,+$/, ''));
      if (url.endsWith(',')) continue;
      // 説明を飛ばす (かっこの中のカンマは区切りではない)
      for (let paren = false; i < v.length && (paren || v[i] !== ','); i++) {
        if (v[i] === '(') paren = true;
        else if (v[i] === ')') paren = false;
      }
    }
  }

  // メールの HTML から、動くもの・ページ全体に効くもの・Gmail の操作に使うものを除く (Gmail が消毒した後でも念のため)
  function cleanHtml(root) {
    const drop = 'script, iframe, frame, object, embed, applet, input, button, textarea, select, base, link, meta, style, svg animate, svg set, [role="button"]';
    for (const el of root.querySelectorAll(drop)) el.remove();
    // フォームで全体を包んだメール (アンケートなど) もあるので、form は消さずに中身だけ残す
    for (const f of root.querySelectorAll('form')) f.replaceWith(...f.childNodes);
    for (const el of [root, ...root.querySelectorAll('*')]) {
      for (const a of [...el.attributes]) {
        const name = a.name.toLowerCase();
        const v = a.value.trim();
        if (/^(id|tabindex|contenteditable|role|aria-.*|js.*|on.*|formaction|action|srcdoc|ping|xlink:href)$/.test(name)) el.removeAttribute(a.name);
        // 画像などは http(s) と data: の画像だけ (srcset は候補の URL をひとつずつ)
        else if (/^(src|poster|background)$/.test(name) && !SAFE_SRC.test(v)) el.removeAttribute(a.name);
        else if (name === 'srcset' && !srcsetUrls(v).every((u) => SAFE_SRC.test(u))) el.removeAttribute(a.name);
        // リンク (SVG の画像や use の href も) は http(s) / mailto / tel だけ
        else if (name === 'href' && !SAFE_URL.test(v)) el.removeAttribute(a.name);
      }
    }
    return root;
  }

  // 本文の要素を文字にする (読み込んだだけの文書の要素は innerText で改行が取れないので、自分で改行を入れる)
  const BLOCK = /^(P|DIV|TR|TABLE|TBODY|UL|OL|LI|H[1-6]|BLOCKQUOTE|PRE|HR|SECTION|ARTICLE|HEADER|FOOTER|CENTER)$/;
  function htmlToText(root) {
    let out = '';
    const walk = (n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        out += n.parentElement?.closest('pre') ? n.data : n.data.replace(/\s+/g, ' ');
        return;
      }
      if (n.nodeType !== Node.ELEMENT_NODE || /^(STYLE|SCRIPT|HEAD|TITLE)$/.test(n.tagName)) return;
      if (n.matches(EMOJI)) out += n.alt;
      if (n.tagName === 'BR') out += '\n';
      const block = BLOCK.test(n.tagName);
      if (block) out += '\n';
      for (const c of n.childNodes) walk(c);
      if (block) out += '\n';
      else if (n.tagName === 'TD') out += ' ';
    };
    walk(root);
    return out
      .split('\n')
      .map((l) => l.replace(/^ +| +$/g, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // 「メッセージ全体を表示」のリンクか確かめる (Gmail と同じサイトの view=lg のページだけ。ほかのリンクには Cookie 付きで行かない)
  function fullUrl(href) {
    if (!href) return '';
    try {
      const u = new URL(href, location.href);
      return u.origin === location.origin && u.searchParams.get('view') === 'lg' ? u.href : '';
    } catch {
      return '';
    }
  }

  return { linkify, tidyBody, isRich, cleanHtml, htmlToText, fullUrl };
})();
