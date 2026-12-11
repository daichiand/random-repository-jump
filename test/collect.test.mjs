import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFilter } from "../scripts/lib/filter.mjs";
import { buildPool } from "../scripts/lib/collect.mjs";
import { isValidFullName } from "../site/picker.js";
import { startMockGitHub, repoAt } from "../dev/mock-github.mjs";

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
    const pool = await buildPool(filter, { apiUrl: mock.url, token: "dummy", random: seeded(1) });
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
      const pool = await buildPool(filter, { apiUrl: mock.url, token: "dummy", random: seeded(2), seedMaxId, listBatches: 2, maxRepos: 20 });
      assert.ok(Math.abs(pool.stats.maxId - MAX_ID) <= 100_000, `seed ${seedMaxId}: ${pool.stats.maxId}`);
    }
  } finally {
    await mock.close();
  }
});

test("トークンなしではRESTで詳細を取り、呼び出し上限で止まっても集めた分を返す", async () => {
  const mock = await startMockGitHub({ maxId: MAX_ID });
  try {
    const pool = await buildPool(filter, { apiUrl: mock.url, token: null, random: seeded(3), maxCalls: 60 });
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
    const pool = await buildPool(filter, { apiUrl: mock.url, token: "dummy", random: seeded(4) });
    assert.match(pool.stats.stoppedEarly, /レート制限/);
    assert.equal(mock.stats.requests, 31, "403の後は呼ばない");
  } finally {
    await mock.close();
  }
});

test("GraphQLで1件も取れないときはRESTに切り替え、呼び出し上限の範囲で取れる分を取る", async () => {
  const mock = await startMockGitHub({ maxId: MAX_ID, graphqlBroken: true });
  try {
    const pool = await buildPool(filter, { apiUrl: mock.url, token: "dummy", random: seeded(5) });
    assert.ok(mock.stats.repo > 0, "RESTの詳細取得を使った");
    assert.ok(pool.stats.calls <= 450);
    assert.ok(pool.repos.length >= 200, `件数 ${pool.repos.length}`);
  } finally {
    await mock.close();
  }
});
