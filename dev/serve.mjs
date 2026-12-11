// 手元確認用の静的サーバー: node dev/serve.mjs [port]
// site/ を配信する。site/pool.json がなければ dev/sample-pool.json を代わりに返す。
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const siteDir = join(root, "site");
const port = Number(process.argv[2] || process.env.PORT || 8080);
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8" };

http
  .createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const rel = normalize(path === "/" ? "/index.html" : path).replace(/^([/\\])+/, "");
    const file = join(siteDir, rel);
    if (!file.startsWith(siteDir)) {
      res.writeHead(403).end();
      return;
    }
    try {
      let body;
      try {
        body = await readFile(file);
      } catch (e) {
        if (rel !== "pool.json") throw e;
        body = await readFile(join(root, "dev/sample-pool.json"));
      }
      res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("not found");
    }
  })
  .listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}/ で確認できます（Ctrl+Cで止める）`));
