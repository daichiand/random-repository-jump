import { test } from "node:test";
import assert from "node:assert/strict";
import { isValidFullName, githubUrl, normalizePool, Picker, formatDate } from "../site/picker.js";

test("共有リンクの owner/repo は決まった文字だけ受け付ける", () => {
  for (const ok of ["octocat/Hello-World", "a/b", "user_1/my.repo", "A-B/c_d.e-f"]) {
    assert.equal(isValidFullName(ok), true, ok);
  }
  for (const ng of [
    "", "octocat", "a/b/c", "../x", "a/..", "./b", "a/.", "a b/c", "a/<script>", "evil.com/x?y",
    "a/b#c", "javascript:alert(1)", "https://evil.com/a", "a\\b/c", "a/b%2F", null, 3, "x".repeat(101) + "/a",
  ]) {
    assert.equal(isValidFullName(ng), false, String(ng));
  }
});

test("URLは github.com のものだけを組み立てる", () => {
  assert.equal(githubUrl("octocat/Hello-World"), "https://github.com/octocat/Hello-World");
  assert.equal(githubUrl("evil.com/x?y"), null);
  assert.equal(githubUrl("//evil.com/x"), null);
});

test("pool.json の不正な項目や重複は取り除く", () => {
  const pool = normalizePool({
    generatedAt: "2026-12-11T00:00:00Z",
    repos: [
      { full_name: "a/b", description: "x", stars: 3 },
      { full_name: "A/B", description: "dup" },
      { full_name: "../etc", description: "bad" },
      { full_name: "c/d", description: 5, stars: "9" },
      null,
    ],
  });
  assert.equal(pool.repos.length, 2);
  assert.deepEqual(pool.repos[1], { full_name: "c/d", description: "", language: null, stars: null, pushed_at: null, license: null });
  assert.throws(() => normalizePool({}));
});

test("直近50件は再表示せず、見尽くしたら履歴をリセットして続ける", () => {
  const repos = Array.from({ length: 60 }, (_, i) => ({ full_name: `o/r${i}` }));
  const p = new Picker(repos);
  const firstSixty = new Set();
  for (let i = 0; i < 60; i++) firstSixty.add(p.next().full_name);
  // 50件の履歴があるので、最初の50件の中に重複は出ない
  const seq = [];
  const p2 = new Picker(repos);
  for (let i = 0; i < 51; i++) seq.push(p2.next().full_name);
  assert.equal(new Set(seq.slice(0, 50)).size, 50);
  // 51件目は直近50件のどれでもない
  assert.equal(seq.slice(1, 50).includes(seq[50]), false);

  const small = new Picker([{ full_name: "a/1" }, { full_name: "a/2" }, { full_name: "a/3" }]);
  let prev = small.next().full_name;
  for (let i = 0; i < 30; i++) {
    const cur = small.next().full_name;
    assert.notEqual(cur, prev, "同じものが2回続かない");
    prev = cur;
  }
  const one = new Picker([{ full_name: "a/1" }]);
  assert.equal(one.next().full_name, "a/1");
  assert.equal(one.next().full_name, "a/1");
  assert.equal(new Picker([]).next(), null);
});

test("日付の表示", () => {
  assert.equal(formatDate("2025-04-01"), "2025年4月1日");
  assert.equal(formatDate("2025-04-01T10:00:00Z"), "2025年4月1日");
  assert.equal(formatDate("bad"), null);
});

test("公開サイトのURLは、認めたホスティング先のhttpsだけに整える", async () => {
  const { normalizeSiteUrl, siteLabel } = await import("../site/picker.js");
  const ok = {
    "https://foo.github.io": "https://foo.github.io/",
    "http://foo.github.io/bar/?utm=1#x": "https://foo.github.io/bar/",
    "foo.pages.dev": "https://foo.pages.dev/",
    " https://My-App.VERCEL.app/docs ": "https://my-app.vercel.app/docs",
    "https://a.b.netlify.app/": "https://a.b.netlify.app/",
  };
  for (const [input, want] of Object.entries(ok)) assert.equal(normalizeSiteUrl(input), want, input);
  const bad = [
    "", null, 42, "https://github.io/", "https://example.com", "https://foo.github.io.evil.com/",
    "https://evilgithub.io/", "javascript:alert(1)", "ftp://foo.github.io/", "https://user:pw@foo.github.io/",
    "https://foo.github.io:8443/", "https://-x.github.io/", "https://foo bar.github.io/", "data:text/html,hi",
    "https://xn--80ak6aa92e.github.io.evil/", `https://foo.github.io/${"a".repeat(250)}`,
  ];
  for (const input of bad) assert.equal(normalizeSiteUrl(input), null, String(input));
  assert.equal(siteLabel("https://foo.github.io/"), "foo.github.io");
  assert.equal(siteLabel("https://foo.github.io/bar/"), "foo.github.io/bar");
});

test("pool.json の sites は形の正しいものだけを残し、古い形式（sites なし）も読める", async () => {
  const { normalizePool } = await import("../site/picker.js");
  const base = { full_name: "a/b", description: "d", language: null, stars: 1, pushed_at: "2025-01-01", license: null };
  const pool = normalizePool({
    repos: [base],
    sites: [
      { ...base, site_url: "https://a.github.io/b/", site_title: " Hello " },
      { ...base, site_url: "https://a.github.io/b/", site_title: "dup" },
      { ...base, full_name: "c/d", site_url: "https://evil.example/" },
      { ...base, full_name: "e/f", site_url: "http://e.github.io/" },
      { ...base, full_name: "g/h", site_url: "https://g.pages.dev/", site_title: 5 },
    ],
  });
  assert.deepEqual(pool.sites.map((s) => [s.full_name, s.site_url, s.site_title]), [
    ["a/b", "https://a.github.io/b/", "Hello"],
    ["g/h", "https://g.pages.dev/", null],
  ]);
  assert.deepEqual(normalizePool({ repos: [base] }).sites, []);
});

test("最終更新を「〜前」で表し、言語の色とアイコンのURLを返す", async () => {
  const { relativeTime, languageColor, avatarUrl } = await import("../site/picker.js");
  const now = new Date("2026-12-11T12:00:00Z");
  assert.equal(relativeTime("2026-12-11", now), "今日");
  assert.equal(relativeTime("2026-12-10", now), "昨日");
  assert.equal(relativeTime("2026-12-01", now), "10日前");
  assert.equal(relativeTime("2026-09-01", now), "3か月前");
  assert.equal(relativeTime("2019-05-01", now), "7年前");
  assert.equal(relativeTime("2027-01-01", now), "今日");
  assert.equal(relativeTime("bad", now), null);
  assert.equal(languageColor("Rust"), "#dea584");
  assert.equal(languageColor("constructor"), null);
  assert.equal(languageColor(null), null);
  assert.equal(avatarUrl("octocat"), "https://avatars.githubusercontent.com/octocat?s=88");
  assert.equal(avatarUrl("../x"), null);
  assert.equal(avatarUrl(".."), null);
});
