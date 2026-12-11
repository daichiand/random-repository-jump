// 画面と収集スクリプトの両方で使う、副作用のない関数だけを置く。

const PART = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * "owner/repo" の形で、英数字・ハイフン・ドット・下線だけからなるかを確かめる。
 * "." や ".." だけの部分は、URLの階層をずらせるので受け付けない。
 */
export function isValidFullName(value) {
  if (typeof value !== "string") return false;
  const parts = value.split("/");
  if (parts.length !== 2) return false;
  return parts.every((p) => PART.test(p) && p !== "." && p !== "..");
}

/** github.com 上のURLだけを組み立てる。形が不正なら null。 */
export function githubUrl(fullName) {
  if (!isValidFullName(fullName)) return null;
  const [owner, repo] = fullName.split("/");
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

/**
 * 「公開サイト」モードで飛ぶ先として認めるホスティング先。
 * 誰でも無料で静的サイトを置ける場所のサブドメインだけに絞る（独自ドメインは対象外）。
 */
export const SITE_HOST_SUFFIXES = Object.freeze(["github.io", "pages.dev", "vercel.app", "netlify.app"]);

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * リポジトリのホームページ欄の値を、飛んでよいURLに整える。
 * https（http は https に直す）、認めたホスティング先のサブドメイン、ポート・ID・パスワードなしのときだけ通す。
 * クエリと # 以降は落とす。通らなければ null。
 */
export function normalizeSiteUrl(raw, suffixes = SITE_HOST_SUFFIXES) {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  if (!value || value.length > 300 || /\s/.test(value)) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) value = `https://${value}`;
  let u;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  const suffix = suffixes.find((s) => host.endsWith(`.${s}`));
  if (!suffix) return null;
  const labels = host.slice(0, -(suffix.length + 1)).split(".");
  if (labels.length === 0 || !labels.every((l) => LABEL.test(l))) return null;
  const path = u.pathname || "/";
  if (path.length > 200) return null;
  return `https://${host}${path}`;
}

/** 画面に出す短い表示（"foo.github.io/bar"）。 */
export function siteLabel(url) {
  const u = new URL(url);
  const path = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "");
  return `${u.hostname}${path}`;
}

function normalizeRepo(r) {
  return {
    full_name: r.full_name,
    description: typeof r.description === "string" ? r.description : "",
    language: typeof r.language === "string" ? r.language : null,
    stars: Number.isFinite(r.stars) ? r.stars : null,
    pushed_at: typeof r.pushed_at === "string" ? r.pushed_at : null,
    license: typeof r.license === "string" ? r.license : null,
  };
}

function uniqueValid(list, build) {
  const seen = new Set();
  const out = [];
  for (const r of Array.isArray(list) ? list : []) {
    if (!r || !isValidFullName(r.full_name)) continue;
    const key = r.full_name.toLowerCase();
    if (seen.has(key)) continue;
    const item = build(r);
    if (!item) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** pool.json の中身を検証し、表示できる項目だけに整える。 */
export function normalizePool(data) {
  if (!data || typeof data !== "object" || !Array.isArray(data.repos)) {
    throw new Error("pool.json の形式が正しくありません");
  }
  const repos = uniqueValid(data.repos, normalizeRepo);
  // 公開サイトの一覧（古い pool.json にはないので、なければ空）
  const sites = uniqueValid(data.sites, (r) => {
    const url = normalizeSiteUrl(r.site_url);
    if (!url || url !== r.site_url) return null;
    const title = typeof r.site_title === "string" ? r.site_title.trim().slice(0, 120) : "";
    return { ...normalizeRepo(r), site_url: url, site_title: title || null };
  });
  return {
    generatedAt: typeof data.generatedAt === "string" ? data.generatedAt : null,
    repos,
    sites,
  };
}

/**
 * 直近に出したものを避けてランダムに1件選ぶ。
 * 直近の履歴だけで候補を見尽くしたら、直前の1件だけ残して履歴をリセットする。
 */
export class Picker {
  constructor(repos, { recentLimit = 50, random = Math.random } = {}) {
    this.repos = repos;
    this.recentLimit = recentLimit;
    this.random = random;
    this.recent = []; // full_name（小文字）の配列。古い順
  }

  remember(fullName) {
    const key = fullName.toLowerCase();
    this.recent = this.recent.filter((k) => k !== key);
    this.recent.push(key);
    while (this.recent.length > this.recentLimit) this.recent.shift();
  }

  next() {
    if (this.repos.length === 0) return null;
    let recentSet = new Set(this.recent);
    let candidates = this.repos.filter((r) => !recentSet.has(r.full_name.toLowerCase()));
    if (candidates.length === 0) {
      const last = this.recent[this.recent.length - 1];
      this.recent = last ? [last] : [];
      recentSet = new Set(this.recent);
      candidates = this.repos.filter((r) => !recentSet.has(r.full_name.toLowerCase()));
      if (candidates.length === 0) candidates = this.repos; // 候補が1件しかない場合
    }
    const pick = candidates[Math.floor(this.random() * candidates.length)];
    this.remember(pick.full_name);
    return pick;
  }

  find(fullName) {
    const key = fullName.toLowerCase();
    return this.repos.find((r) => r.full_name.toLowerCase() === key) || null;
  }
}

/** "2025-04-01" を "2025年4月1日" にする。読めなければ null。 */
export function formatDate(value) {
  const m = typeof value === "string" && /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  return `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日`;
}
