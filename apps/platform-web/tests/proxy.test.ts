import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mountPlatform } from "../../../artifacts/peoplehub/server/platform.ts";

function start(app: express.Express) {
  return new Promise<Server>((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
}
const address = (server: Server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const close = (server: Server) => new Promise<void>((resolve, reject) => {
  server.closeAllConnections();
  server.close((error) => error ? reject(error) : resolve());
});

test("platform proxy preserves marketing routes, parsed bodies and scoped session cookies", async () => {
  const backend = express();
  backend.use(express.json());
  backend.post("/api/v1/auth/login", (req, res) => {
    assert.equal(req.headers.origin, undefined);
    res.setHeader("Set-Cookie", [
      "ph_access=fixture; Path=/api/v1; HttpOnly; SameSite=Lax",
      "ph_refresh=fixture; Path=/api/v1/auth; HttpOnly; SameSite=Lax",
    ]);
    res.json({ email: req.body.email });
  });
  const frontend = express();
  frontend.use((_req, res) => { res.send("<h1>Platform frontend fixture</h1>"); });
  const api = await start(backend);
  const web = await start(frontend);
  process.env.PLATFORM_API_URL = address(api);
  process.env.PLATFORM_WEB_DEV_URL = address(web);
  const website = express();
  website.use(express.json());
  mountPlatform(website, false);
  website.get("/", (_req, res) => { res.send("Marketing site fixture"); });
  const server = await start(website);
  try {
    const base = address(server);
    assert.equal((await fetch(`${base}/platform`, { redirect: "manual" })).status, 302);
    const portal = await fetch(`${base}/platform/`);
    assert.equal(portal.status, 200);
    assert.match(await portal.text(), /Platform frontend fixture/);
    assert.equal(await (await fetch(`${base}/`)).text(), "Marketing site fixture");
    const login = await fetch(`${base}/platform/api/v1/auth/login`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ email: "fixture@example.test", password: "test-only-value" }),
    });
    assert.equal(login.status, 200);
    assert.deepEqual(await login.json(), { email: "fixture@example.test" });
    const cookies = login.headers.getSetCookie();
    assert.match(cookies[0], /Path=\/platform\/api\/v1;/);
    assert.match(cookies[1], /Path=\/platform\/api\/v1\/auth;/);
    const crossOrigin = await fetch(`${base}/platform/api/v1/auth/login`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: "https://untrusted.example" },
      body: JSON.stringify({ email: "fixture@example.test" }),
    });
    assert.equal(crossOrigin.status, 403);
  } finally {
    await Promise.all([close(server), close(api), close(web)]);
  }
});
