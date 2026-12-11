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
  // ホームページ欄。認めたホスティング先・対象外のドメイン・空が混ざる
  const hp = (h >>> 4) % 12;
  let homepage = null;
  if (hp === 0 || hp === 1) homepage = `https://${owner}.github.io/${name}/`;
  else if (hp === 2) homepage = `${name}.pages.dev`;
  else if (hp === 3) homepage = `http://${name}.netlify.app`;
  else if (hp === 4) homepage = "https://example.com/project";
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
    homepage,
  };
}

/**
 * テスト用の偽の「サイトを開く」関数。URLの中の番号で結果を変える。
 * 0: 404、1: 独自ドメインへ転送、2: 同じサイト内で転送してから表示、3: 中身が空、4: 題名に禁止語、それ以外: 表示できる。
 */
export function mockSiteFetch(url) {
  const k = Number((/repo-(\d+)/.exec(url) || [])[1] || 0);
  const html = (title) =>
    new Response(`<!doctype html><html><head><title>${title}</title></head><body><p>${"hello ".repeat(20)}</p></body></html>`, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  const u = new URL(url);
  switch (k % 7) {
    case 0:
      return Promise.resolve(new Response("not found", { status: 404, headers: { "content-type": "text/html" } }));
    case 1:
      return Promise.resolve(new Response(null, { status: 301, headers: { location: "https://custom-domain.example/" } }));
    case 2:
      if (!u.pathname.endsWith("/moved/")) {
        return Promise.resolve(new Response(null, { status: 302, headers: { location: `${u.pathname.replace(/\/$/, "")}/moved/` } }));
      }
      return Promise.resolve(html(`Moved site ${k} &amp; more`));
    case 3:
      return Promise.resolve(new Response("", { status: 200, headers: { "content-type": "text/html" } }));
    case 4:
      return Promise.resolve(html("free robux generator"));
    default:
      return Promise.resolve(html(`Site ${k}`));
  }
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
          homepageUrl: r.homepage,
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
