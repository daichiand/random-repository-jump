import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSite, extractTitle } from "../scripts/lib/sites.mjs";

const html = (title, extra = {}) =>
  new Response(`<html><head><title>${title}</title></head><body>${"x".repeat(100)}</body></html>`, {
    status: 200,
    headers: { "content-type": "text/html", ...extra },
  });

test("題名を取り出し、文字参照を戻す", () => {
  assert.equal(extractTitle("<title> A &amp; B &#x41; &#66;\n</title>"), "A & B A B");
  assert.equal(extractTitle("<p>no title</p>"), null);
  assert.equal(extractTitle("<title></title>"), null);
  assert.equal(extractTitle(`<title>${"a".repeat(300)}</title>`).length, 120);
});

test("開けるHTMLなら URL と題名を返す", async () => {
  const r = await checkSite("https://foo.github.io/bar/", { siteFetch: async () => html("Bar") });
  assert.deepEqual(r, { url: "https://foo.github.io/bar/", title: "Bar" });
});

test("認めたホスティング先の外への転送、404、HTML以外、空の本文は外す", async () => {
  const cases = [
    async () => new Response(null, { status: 301, headers: { location: "https://evil.example/" } }),
    async () => new Response("nope", { status: 404, headers: { "content-type": "text/html" } }),
    async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
    async () => new Response("  ", { status: 200, headers: { "content-type": "text/html" } }),
  ];
  for (const siteFetch of cases) {
    assert.equal(await checkSite("https://foo.github.io/", { siteFetch }), null);
  }
});

test("同じホスティング先の中の転送は追い、回数に上限がある", async () => {
  const seen = [];
  const ok = await checkSite("https://foo.pages.dev", {
    siteFetch: async (u) => {
      seen.push(u);
      return u.endsWith("/docs/") ? html("Docs") : new Response(null, { status: 302, headers: { location: "/docs/" } });
    },
  });
  assert.deepEqual(ok, { url: "https://foo.pages.dev/docs/", title: "Docs" });
  assert.deepEqual(seen, ["https://foo.pages.dev/", "https://foo.pages.dev/docs/"]);

  let n = 0;
  const loop = await checkSite("https://foo.pages.dev/", {
    siteFetch: async () => new Response(null, { status: 302, headers: { location: `/p${++n}/` } }),
  });
  assert.equal(loop, null);
  assert.equal(n, 4, "最初の1回と転送3回まで");
});

test("時間切れのサイトは外す", async () => {
  const never = (_u, { signal }) =>
    new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
  const r = await checkSite("https://slow.netlify.app/", { siteFetch: never, siteTimeoutMs: 50 });
  assert.equal(r, null);
});
