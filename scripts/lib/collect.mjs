// 候補一覧（pool.json）を作る処理の本体。
// fetch とAPIのURLを差し替えられるようにしてあり、テストでは手元の偽APIに向ける。

import { isValidFullName } from "../../site/picker.js";

/** GitHubのレート制限に当たった。リセット時刻まで、もう呼ばない。 */
export class RateLimitError extends Error {}
/** このスクリプト自身の呼び出し上限（maxCalls）に達した。 */
export class BudgetError extends RateLimitError {}

const DEFAULTS = {
  apiUrl: "https://api.github.com",
  token: null,
  seedMaxId: 1_000_000_000, // 最大IDを探し始める値。外れていても自動で探し直す
  maxIdPrecision: 100_000, // 最大IDをこの幅まで絞れば十分
  listBatches: 120, // ランダムな since で一覧を取る回数の上限（候補が十分集まったらそこで止める）
  perBatch: 40, // 1回の一覧から候補に回す最大件数
  maxRepos: 1000, // pool.json に入れる最大件数
  maxCalls: 450, // 1回の実行で使うAPI呼び出しの上限
  descriptionMaxLength: 300,
  random: Math.random,
  fetch: globalThis.fetch,
  log: () => {},
};

export function createClient(opts) {
  const o = { ...DEFAULTS, ...opts };
  let calls = 0;

  function headers(extra = {}) {
    const h = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "random-github-jump",
      // 一覧の node_id を新しい形式で受け取り、そのままGraphQLに渡せるようにする
      "X-Github-Next-Global-ID": "1",
      ...extra,
    };
    if (o.token) h.Authorization = `Bearer ${o.token}`;
    return h;
  }

  async function send(url, init) {
    if (calls >= o.maxCalls) throw new BudgetError(`API呼び出しの上限（${o.maxCalls}回）に達しました`);
    calls += 1;
    const res = await o.fetch(url, init);
    if (res.status === 403 || res.status === 429) {
      const remaining = res.headers.get("x-ratelimit-remaining");
      const retryAfter = res.headers.get("retry-after");
      if (res.status === 429 || remaining === "0" || retryAfter) {
        // 決まりにより、リセット時刻までは再試行しない。集めた分で終える。
        throw new RateLimitError(`レート制限に達しました（status ${res.status}）`);
      }
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const err = new Error(`GitHub API ${res.status}: ${url} ${body.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  return {
    get calls() {
      return calls;
    },
    rest(path) {
      return send(`${o.apiUrl}${path}`, { headers: headers() });
    },
    graphql(query, variables) {
      return send(`${o.apiUrl}/graphql`, {
        method: "POST",
        headers: headers({ "Content-Type": "application/json" }),
        body: JSON.stringify({ query, variables }),
      });
    },
  };
}

/** since より後に作られた公開リポジトリを最大100件返す。 */
async function listSince(client, since) {
  const data = await client.rest(`/repositories?since=${Math.max(0, Math.floor(since))}`);
  return Array.isArray(data) ? data : [];
}

/**
 * 公開リポジトリIDのおおよその上限を探す。
 * seed から倍々に進めて空になる位置を見つけ、あとは二分探索で絞る（呼び出しは20回前後）。
 */
export async function findMaxId(client, o) {
  const maxIdOf = (list) => list.reduce((m, r) => Math.max(m, r.id || 0), 0);
  let lo = 0; // これより後にリポジトリがあると分かっている値
  let hi = null; // これより後にリポジトリがないと分かっている値

  const first = await listSince(client, o.seedMaxId);
  if (first.length > 0) {
    lo = maxIdOf(first);
    let step = 16_000_000;
    for (;;) {
      const list = await listSince(client, lo + step);
      if (list.length === 0) {
        hi = lo + step;
        break;
      }
      lo = maxIdOf(list);
      step *= 2;
    }
  } else {
    hi = o.seedMaxId;
  }

  while (hi - lo > o.maxIdPrecision) {
    const mid = Math.floor((lo + hi) / 2);
    const list = await listSince(client, mid);
    if (list.length === 0) hi = mid;
    else lo = maxIdOf(list);
  }
  return lo;
}

function shuffle(arr, random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const DETAIL_QUERY = `
query($ids: [ID!]!) {
  nodes(ids: $ids) {
    ... on Repository {
      nameWithOwner
      description
      isPrivate
      isFork
      isArchived
      isDisabled
      isLocked
      stargazerCount
      pushedAt
      primaryLanguage { name }
      licenseInfo { spdxId name }
    }
  }
}`;

function licenseLabel(spdxId, name) {
  if (spdxId && spdxId !== "NOASSERTION") return spdxId;
  if (name && name !== "Other") return name;
  if (spdxId === "NOASSERTION" || name === "Other") return "その他";
  return null;
}

function fromGraphql(n) {
  return {
    full_name: n.nameWithOwner,
    description: n.description,
    isPrivate: n.isPrivate,
    isFork: n.isFork,
    isArchived: n.isArchived,
    isDisabled: n.isDisabled,
    isLocked: n.isLocked,
    stars: n.stargazerCount,
    pushed_at: n.pushedAt,
    language: n.primaryLanguage ? n.primaryLanguage.name : null,
    license: n.licenseInfo ? licenseLabel(n.licenseInfo.spdxId, n.licenseInfo.name) : null,
  };
}

function fromRest(r) {
  return {
    full_name: r.full_name,
    description: r.description,
    isPrivate: r.private,
    isFork: r.fork,
    isArchived: r.archived,
    isDisabled: r.disabled,
    isLocked: false,
    stars: r.stargazers_count,
    pushed_at: r.pushed_at,
    language: r.language,
    license: r.license ? licenseLabel(r.license.spdx_id, r.license.name) : null,
  };
}

/**
 * 候補の詳細をそろえる。トークンがあればGraphQLで100件ずつまとめて取り（1回で100件）、
 * なければ（またはGraphQLで1件も取れなければ）REST（1件1回）で取れる分だけ取る。
 */
async function fetchDetails(client, candidates, o, details) {
  if (o.token) {
    for (let i = 0; i < candidates.length; i += 100) {
      const chunk = candidates.slice(i, i + 100);
      let data;
      try {
        data = await client.graphql(DETAIL_QUERY, { ids: chunk.map((c) => c.node_id) });
      } catch (e) {
        if (e instanceof RateLimitError) throw e;
        o.log(`詳細の取得に失敗したので、この${chunk.length}件は外します: ${e.message}`);
        continue;
      }
      // 削除済みなどで見つからないIDは null になり、data と一緒に errors が返る。
      const nodes = (data && data.data && data.data.nodes) || [];
      if (!data || !data.data) o.log(`GraphQLが結果を返しませんでした: ${JSON.stringify(data && data.errors).slice(0, 200)}`);
      for (const n of nodes) if (n && n.nameWithOwner) details.push(fromGraphql(n));
    }
    if (details.length > 0 || candidates.length === 0) return;
    // GraphQLで1件も取れなかったとき（IDの形式が通らない等）は、RESTで取れる分だけ取る
    o.log("GraphQLで詳細を取れなかったので、RESTで取れる分だけ取ります");
  }
  {
    for (const c of candidates) {
      try {
        details.push(fromRest(await client.rest(`/repos/${c.full_name}`)));
      } catch (e) {
        if (e instanceof RateLimitError) throw e;
        if (e.status !== 404 && e.status !== 451) o.log(`詳細の取得に失敗: ${c.full_name}: ${e.message}`);
      }
    }
  }
}

function toPoolEntry(d, o) {
  let description = d.description.trim().replace(/\s+/g, " ");
  if (description.length > o.descriptionMaxLength) {
    description = description.slice(0, o.descriptionMaxLength - 1) + "…";
  }
  return {
    full_name: d.full_name,
    description,
    language: d.language || null,
    stars: Number.isFinite(d.stars) ? d.stars : null,
    pushed_at: typeof d.pushed_at === "string" ? d.pushed_at.slice(0, 10) : null,
    license: d.license || null,
  };
}

/** 候補一覧を作って { generatedAt, repos, stats } を返す。 */
export async function buildPool(filter, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const client = createClient(o);
  const stats = { maxId: null, listed: 0, candidates: 0, detailed: 0, kept: 0, calls: 0, stoppedEarly: null };
  const candidates = new Map(); // full_name（小文字） → 一覧の項目

  try {
    stats.maxId = await findMaxId(client, o);
    o.log(`公開リポジトリIDの上限はおよそ ${stats.maxId}（ここまで ${client.calls} 回）`);

    const target = Math.ceil(o.maxRepos * 1.3); // 詳細の段階で2〜3割減る分を見込む
    for (let i = 0; i < o.listBatches && candidates.size < target; i++) {
      const since = Math.floor(o.random() * Math.max(1, stats.maxId - 100));
      const list = await listSince(client, since);
      stats.listed += list.length;
      const ok = shuffle(list.filter(filter.passesListStage), o.random).slice(0, o.perBatch);
      for (const r of ok) {
        if (isValidFullName(r.full_name)) candidates.set(r.full_name.toLowerCase(), r);
      }
    }
  } catch (e) {
    if (!(e instanceof RateLimitError)) throw e;
    stats.stoppedEarly = e;
    o.log(`途中で止めました: ${e.message}`);
  }

  // 多すぎる分は詳細を取る前に間引く（呼び出しを節約）。
  const picked = shuffle([...candidates.values()], o.random).slice(0, Math.ceil(o.maxRepos * 1.3));
  stats.candidates = picked.length;

  const details = []; // 途中で止まっても、それまでに取れた分は使う
  // GitHubのレート制限で止まったときは、リセットまで呼ばない決まりなので詳細は取らない。
  const hitGithubLimit = stats.stoppedEarly && !(stats.stoppedEarly instanceof BudgetError);
  if (!hitGithubLimit) {
    try {
      await fetchDetails(client, picked, o, details);
    } catch (e) {
      if (!(e instanceof RateLimitError)) throw e;
      stats.stoppedEarly = e;
      o.log(`詳細の取得の途中で止めました: ${e.message}`);
    }
  }
  stats.detailed = details.length;

  const seen = new Set();
  const repos = [];
  for (const d of details) {
    if (!filter.passesDetailStage(d) || !isValidFullName(d.full_name)) continue;
    const key = d.full_name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    repos.push(toPoolEntry(d, o));
    if (repos.length >= o.maxRepos) break;
  }
  stats.kept = repos.length;
  if (stats.stoppedEarly) stats.stoppedEarly = stats.stoppedEarly.message;
  stats.calls = client.calls;

  return { generatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"), repos, stats };
}
