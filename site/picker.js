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

/** pool.json の中身を検証し、表示できる項目だけに整える。 */
export function normalizePool(data) {
  if (!data || typeof data !== "object" || !Array.isArray(data.repos)) {
    throw new Error("pool.json の形式が正しくありません");
  }
  const seen = new Set();
  const repos = [];
  for (const r of data.repos) {
    if (!r || !isValidFullName(r.full_name)) continue;
    const key = r.full_name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    repos.push({
      full_name: r.full_name,
      description: typeof r.description === "string" ? r.description : "",
      language: typeof r.language === "string" ? r.language : null,
      stars: Number.isFinite(r.stars) ? r.stars : null,
      pushed_at: typeof r.pushed_at === "string" ? r.pushed_at : null,
      license: typeof r.license === "string" ? r.license : null,
    });
  }
  return {
    generatedAt: typeof data.generatedAt === "string" ? data.generatedAt : null,
    repos,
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
