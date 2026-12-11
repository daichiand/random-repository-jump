#!/usr/bin/env node
// 使い方: node scripts/build-pool.mjs [--out site/pool.json]
// 環境変数: GITHUB_TOKEN（Actionsでは自動で入る）, GITHUB_API_URL（テスト用）, POOL_MIN_REPOS

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createFilter } from "./lib/filter.mjs";
import { buildPool } from "./lib/collect.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const out = resolve(process.cwd(), arg("--out", resolve(root, "site/pool.json")));
const minRepos = Number(process.env.POOL_MIN_REPOS || 100);

const readJson = async (p) => JSON.parse(await readFile(resolve(root, p), "utf8"));
const filter = createFilter({
  bannedWords: await readJson("config/banned-words.json"),
  blocklist: await readJson("config/blocklist.json"),
});

if (!process.env.GITHUB_TOKEN) {
  console.warn("GITHUB_TOKEN がないので未認証で動かします（1時間60回まで。候補はわずかしか集まりません）");
}

const pool = await buildPool(filter, {
  apiUrl: process.env.GITHUB_API_URL || "https://api.github.com",
  token: process.env.GITHUB_TOKEN || null,
  log: (m) => console.log(m),
});

const { stats, ...body } = pool;
console.log(JSON.stringify(stats));

if (body.repos.length < minRepos) {
  console.error(`候補が ${body.repos.length} 件しか集まらなかったので書き出しません（下限 ${minRepos} 件）。前回の公開分がそのまま残ります。`);
  process.exit(1);
}

await mkdir(dirname(out), { recursive: true });
const json = JSON.stringify(body);
await writeFile(out, json + "\n");
console.log(`リポジトリ ${body.repos.length} 件・公開サイト ${body.sites.length} 件を ${out} に書き出しました（${(Buffer.byteLength(json) / 1024).toFixed(1)} KB）`);
