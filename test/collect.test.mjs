import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFilter } from "../scripts/lib/filter.mjs";
import { buildPool } from "../scripts/lib/collect.mjs";
import { isValidFullName } from "../site/picker.js";
import { startMockGitHub, repoAt, mockSiteFetch } from "../dev/mock-github.mjs";
import { SITE_HOST_SUFFIXES, normalizeSiteUrl } from "../site/picker.js";

const bannedWords = JSON.parse(readFileSync(new URL("../config/banned-words.json", import.meta.url)));
const filter = createFilter({ bannedWords, blocklist: { repos: [] } });

function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

const MAX_ID = 50_000_000;

test("トークンあり（GraphQL）で約1,000件の候補を、呼び出し上限の範囲で作る", async () => {
  const mock = await startMockGitHub({ maxId: MAX_ID });
  try {
    const pool = await buildPool(filter, { apiUrl: mock.url, token: "dummy", random: seeded(1), siteTarget: 0 });
    const { repos, stats } = pool;
    assert.ok(repos.length >= 900 && repos.length <= 1000, `件数 ${repos.length}`);
    assert.ok(stats.calls < 225, `呼び出し ${stats.calls} 回（上限の半分未満）`);
    assert.ok(Math.abs(stats.maxId - MAX_ID) <= 100_000, `最大ID ${stats.maxId}`);
    assert.equal(mock.stats.repo, 0, "GraphQLがあるときはRESTの詳細取得を使わない");
    assert.ok(mock.stats.authorized === mock.stats.requests, "全リクエストにトークンを付ける");
    const names = new Set();
    for (const r of repos) {
      assert.ok(isValidFullName(r.full_name));
      assert.ok(!names.has(r.full_name), "重複なし");
      names.add(r.full_name);
      assert.deepEqual(Object.keys(r).sort(), ["description", "full_name", "language", "license", "pushed_at", "stars"]);
      const src = repoAt(Number(r.full_name.split("repo-")[1]), MAX_ID);
      assert.equal(src.fork, false);
      assert.equal(src.archived, false);
      assert.ok(src.description && src.description.trim());
      assert.equal(filter.hasBannedWord(src.description), false);
      assert.match(r.pushed_at, /^\d{4}-\d{2}-\d{2}$/);
      assert.notEqual(r.license, "NOASSERTION");
    }
    assert.ok(JSON.stringify(pool).length < 300 * 1024, "pool.json は300KB未満");
  } finally {
    await mock.close();
  }
});

test("最大IDの初期値が小さすぎても大きすぎても見つける", async () => {
  const mock = await startMockGitHub({ maxId: MAX_ID });
  try {
    for (const seedMaxId of [1_000, 3_000_000_000]) {
      const pool = await buildPool(filter, { apiUrl: mock.url, token: "dummy", random: seeded(2), siteFetch: mockSiteFetch, seedMaxId, listBatches: 2, maxRepos: 20 });
      assert.ok(Math.abs(pool.stats.maxId - MAX_ID) <= 100_000, `seed ${seedMaxId}: ${pool.stats.maxId}`);
    }
  } finally {
    await mock.close();
  }
});

test("トークンなしではRESTで詳細を取り、呼び出し上限で止まっても集めた分を返す", async () => {
  const mock = await startMockGitHub({ maxId: MAX_ID });
  try {
    const pool = await buildPool(filter, { apiUrl: mock.url, token: null, random: seeded(3), siteFetch: mockSiteFetch, maxCalls: 60 });
    assert.equal(mock.stats.graphql, 0);
    assert.ok(pool.stats.stoppedEarly);
    assert.equal(pool.stats.calls, 60);
    assert.ok(pool.repos.length > 0);
  } finally {
    await mock.close();
  }
});

test("途中でレート制限（403）が返ったら再試行せず、集めた分で終える", async () => {
  const mock = await startMockGitHub({ maxId: MAX_ID, rateLimitAfter: 30 });
  try {
    const pool = await buildPool(filter, { apiUrl: mock.url, token: "dummy", random: seeded(4), siteFetch: mockSiteFetch });
    assert.match(pool.stats.stoppedEarly, /レート制限/);
    assert.equal(mock.stats.requests, 31, "403の後は呼ばない");
  } finally {
    await mock.close();
  }
});

test("GraphQLで1件も取れないときはRESTに切り替え、呼び出し上限の範囲で取れる分を取る", async () => {
  const mock = await startMockGitHub({ maxId: MAX_ID, graphqlBroken: true });
  try {
    const pool = await buildPool(filter, { apiUrl: mock.url, token: "dummy", random: seeded(5), siteFetch: mockSiteFetch });
    assert.ok(mock.stats.repo > 0, "RESTの詳細取得を使った");
    assert.ok(pool.stats.calls <= 450);
    assert.ok(pool.repos.length >= 200, `件数 ${pool.repos.length}`);
  } finally {
    await mock.close();
  }
});

test("公開サイトの一覧は、認めたホスティング先で実際に開けるものだけになる", async () => {
  const mock = await startMockGitHub({ maxId: MAX_ID });
  try {
    const pool = await buildPool(filter, { apiUrl: mock.url, token: "dummy", random: seeded(6), siteFetch: mockSiteFetch, siteTarget: 60 });
    const { sites, repos, stats } = pool;
    assert.ok(repos.length >= 900, `リポジトリ ${repos.length} 件`);
    assert.equal(sites.length, 60, `サイト ${sites.length} 件（${JSON.stringify(stats)}）`);
    assert.ok(stats.calls <= 450, `呼び出し ${stats.calls} 回`);
    const urls = new Set();
    for (const s of sites) {
      assert.ok(isValidFullName(s.full_name));
      assert.equal(normalizeSiteUrl(s.site_url), s.site_url);
      assert.ok(SITE_HOST_SUFFIXES.some((x) => new URL(s.site_url).hostname.endsWith(`.${x}`)));
      assert.ok(!urls.has(s.site_url), "同じURLは1件だけ");
      urls.add(s.site_url);
      const k = Number(s.full_name.split("repo-")[1]);
      assert.ok(![0, 1, 3, 4].includes(k % 7), `開けないはずのサイト ${s.site_url}`);
      if (k % 7 === 2) {
        assert.match(s.site_url, /\/moved\/$/, "同じサイト内の転送は追う");
        assert.equal(s.site_title, `Moved site ${k} & more`);
      } else {
        assert.equal(s.site_title, `Site ${k}`);
      }
      const src = repoAt(k, MAX_ID);
      assert.equal(src.fork, false);
      assert.equal(src.archived, false);
      assert.ok(!/example\.com/.test(s.site_url));
    }
    assert.ok(JSON.stringify(pool).length < 400 * 1024, "pool.json は400KB未満");
  } finally {
    await mock.close();
  }
});

test("トークンがないときは公開サイト探しの追加の呼び出しをしない", async () => {
  const mock = await startMockGitHub({ maxId: MAX_ID });
  try {
    const pool = await buildPool(filter, { apiUrl: mock.url, token: null, random: seeded(7), siteFetch: mockSiteFetch, maxCalls: 60 });
    assert.equal(pool.stats.siteListed, 0);
    assert.ok(pool.stats.calls <= 60);
  } finally {
    await mock.close();
  }
});
