// 「公開サイト」モードの候補が、実際に開けるかを確かめる。
// 毎日の候補づくりのときにだけ動く（利用者のブラウザからは何も確かめない）。

import { normalizeSiteUrl } from "../../site/picker.js";

const DEFAULTS = {
  siteFetch: globalThis.fetch,
  siteTimeoutMs: 8000, // 1サイトの待ち時間の上限
  siteConcurrency: 8, // 同時に確かめる数
  siteMaxRedirects: 3,
  siteMaxBytes: 256 * 1024, // 本文はこれだけ読めば十分
  siteMinBodyLength: 50, // これより短い本文は「中身がない」とみなす
};

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** HTMLの <title> を取り出す。なければ null。 */
export function extractTitle(html) {
  const m = /<title[^>]*>([\s\S]{0,500}?)<\/title>/i.exec(html);
  if (!m) return null;
  const text = m[1]
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
      if (e[0] === "#") {
        const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
      }
      return ENTITIES[e.toLowerCase()] ?? all;
    })
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text ? text.slice(0, 120) : null;
}

async function readLimited(res, maxBytes) {
  if (!res.body) return await res.text();
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= maxBytes) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
}

/**
 * 1つのURLを確かめる。開けて中身のあるHTMLなら { url, title }、そうでなければ null。
 * 転送は認めたホスティング先の中だけ追う（独自ドメインや別のサイトへ転送されるものは外す）。
 */
export async function checkSite(url, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  let current = normalizeSiteUrl(url);
  if (!current) return null;
  for (let hop = 0; hop <= o.siteMaxRedirects; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), o.siteTimeoutMs);
    try {
      const res = await o.siteFetch(current, {
        redirect: "manual",
        signal: ctrl.signal,
        headers: { "User-Agent": "random-repository-jump-site-check", Accept: "text/html" },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        await res.body?.cancel().catch(() => {});
        if (!loc) return null;
        const next = normalizeSiteUrl(new URL(loc, current).href);
        if (!next) return null;
        current = next;
        continue;
      }
      if (res.status !== 200) {
        await res.body?.cancel().catch(() => {});
        return null;
      }
      if (!/text\/html/i.test(res.headers.get("content-type") || "")) {
        await res.body?.cancel().catch(() => {});
        return null;
      }
      const body = await readLimited(res, o.siteMaxBytes);
      if (body.trim().length < o.siteMinBodyLength) return null;
      return { url: current, title: extractTitle(body) };
    } catch {
      return null; // 時間切れ・接続失敗など
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * 候補を順に確かめ、開けたものを返す。need 件そろったら残りは確かめない。
 * accept(entry, result) が false を返したもの（題名に禁止語がある等）は外す。
 */
export async function checkSites(candidates, need, opts = {}, accept = () => true) {
  const o = { ...DEFAULTS, ...opts };
  const alive = [];
  let index = 0;
  let checked = 0;
  async function worker() {
    while (index < candidates.length && alive.length < need) {
      const c = candidates[index++];
      checked += 1;
      const r = await checkSite(c.site_url, o);
      if (r && alive.length < need && accept(c, r)) alive.push({ ...c, site_url: r.url, site_title: r.title });
    }
  }
  await Promise.all(Array.from({ length: o.siteConcurrency }, worker));
  return { alive, checked };
}
