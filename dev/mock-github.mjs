// テスト用の偽GitHub API。本物のAPIに当てずに収集スクリプトを通しで動かすためのもの。
// /repositories?since=, /repos/{owner}/{repo}, /graphql（nodes）だけを真似る。

import http from "node:http";

function hash(n) {
  // 決まった入力に決まった値を返す簡単なハッシュ
  let x = (n ^ 0x5bd1e995) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) >>> 0;
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39) >>> 0;
  return (x ^ (x >>> 15)) >>> 0;
}

const LANGS = ["JavaScript", "Python", "Go", "Rust", "TypeScript", "C", "Ruby", null];
const LICENSES = [
  { spdx_id: "MIT", name: "MIT License" },
  { spdx_id: "Apache-2.0", name: "Apache License 2.0" },
  { spdx_id: "NOASSERTION", name: "Other" },
  null,
];

/** ID k のリポジトリ。存在しないIDは null（3件に1件ほど存在する）。 */
export function repoAt(k, maxId) {
  if (k < 1 || k > maxId) return null;
  const h = hash(k);
  if (h % 3 !== 0) return null;
  const owner = `user${h % 997}`;
  const name = `repo-${k}`;
  let description = h % 5 === 0 ? null : `Project number ${k}`;
  if (h % 5 === 1) description = "";
  if (h % 97 === 0) description = "free robux generator"; // 禁止語
  if (h % 89 === 0) description = "<img src=x onerror=alert(1)> test"; // HTMLとして解釈されないことの確認用
  return {
    id: k,
    node_id: `R_${Buffer.from(String(k)).toString("base64")}`,
    name,
    full_name: `${owner}/${name}`,
    private: false,
    fork: h % 7 === 0,
    description,
    archived: h % 11 === 0,
    disabled: false,
    stargazers_count: h % 50,
    language: LANGS[h % LANGS.length],
    pushed_at: new Date(Date.UTC(2015 + (h % 11), h % 12, 1 + (h % 28))).toISOString(),
    license: LICENSES[h % LICENSES.length],
  };
}

export function startMockGitHub({ maxId = 50_000_000, rateLimitAfter = Infinity, graphqlBroken = false } = {}) {
  const stats = { requests: 0, list: 0, repo: 0, graphql: 0, authorized: 0 };

  const server = http.createServer(async (req, res) => {
    stats.requests += 1;
    if (req.headers.authorization) stats.authorized += 1;
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    if (stats.requests > rateLimitAfter) {
      return send(403, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0" });
    }
    const url = new URL(req.url, "http://localhost");

    if (url.pathname === "/repositories") {
      stats.list += 1;
      const since = Number(url.searchParams.get("since") || 0);
      const out = [];
      for (let k = since + 1; k <= maxId && out.length < 100; k++) {
        const r = repoAt(k, maxId);
        if (r) {
          // 一覧はスター数・言語・アーカイブ状態などを持たない（本物と同じ）
          out.push({ id: r.id, node_id: r.node_id, name: r.name, full_name: r.full_name, private: r.private, fork: r.fork, description: r.description });
        }
      }
      return send(200, out);
    }

    const m = /^\/repos\/([^/]+)\/repo-(\d+)$/.exec(url.pathname);
    if (m) {
      stats.repo += 1;
      const r = repoAt(Number(m[2]), maxId);
      return r ? send(200, r) : send(404, { message: "Not Found" });
    }

    if (url.pathname === "/graphql" && req.method === "POST") {
      stats.graphql += 1;
      if (graphqlBroken) return send(200, { data: null, errors: [{ message: "Could not resolve to a node" }] });
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const { variables } = JSON.parse(raw);
      const nodes = variables.ids.map((id) => {
        const k = Number(Buffer.from(String(id).slice(2), "base64").toString());
        const r = repoAt(k, maxId);
        if (!r || k % 13 === 0) return null; // 削除済み扱いも少し混ぜる
        return {
          nameWithOwner: r.full_name,
          description: r.description,
          isPrivate: false,
          isFork: r.fork,
          isArchived: r.archived,
          isDisabled: false,
          isLocked: false,
          stargazerCount: r.stargazers_count,
          pushedAt: r.pushed_at,
          primaryLanguage: r.language ? { name: r.language } : null,
          licenseInfo: r.license ? { spdxId: r.license.spdx_id, name: r.license.name } : null,
        };
      });
      return send(200, { data: { nodes } });
    }

    send(404, { message: "Not Found" });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        stats,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

// 直接実行したときは偽APIを起動したままにする（手元で収集を試す用）
if (import.meta.url === `file://${process.argv[1]}`) {
  const mock = await startMockGitHub();
  console.log(`偽GitHub APIを起動しました: ${mock.url}`);
  console.log(`別の端末で: GITHUB_API_URL=${mock.url} GITHUB_TOKEN=dummy node scripts/build-pool.mjs --out /tmp/pool.json`);
}
