import express, { type Express } from "express";
import path from "node:path";
import { createProxyMiddleware, fixRequestBody } from "http-proxy-middleware";

export function mountPlatform(app: Express, production: boolean) {
  const directory = path.resolve(import.meta.dirname, "../../../apps/platform-web");
  const apiUrl = process.env.PLATFORM_API_URL ?? (production ? undefined : "http://127.0.0.1:8000");
  if (apiUrl) {
    const parsed = new URL(apiUrl);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new Error("PLATFORM_API_URL must be an HTTP(S) service URL without embedded credentials.");
    }
  }

  // This service proxy never reads or writes website account/billing tables.
  app.use("/platform/api", (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers.origin) {
      try {
        if (new URL(req.headers.origin).host !== req.get("host")) {
          res.status(403).json({ message: "Cross-origin requests are not allowed." });
          return;
        }
      } catch {
        res.status(403).json({ message: "Invalid request origin." }); return;
      }
    }
    if (!apiUrl) {
      res.status(503).json({ message: "The platform API connection is not configured." }); return;
    }
    next();
  });
  if (apiUrl) {
    app.use(createProxyMiddleware({
      pathFilter: (pathname) => pathname === "/platform/api" || pathname.startsWith("/platform/api/"),
      target: apiUrl,
      changeOrigin: true,
      pathRewrite: { "^/platform": "" },
      cookiePathRewrite: {
        "/api/v1": "/platform/api/v1",
        "/api/v1/auth": "/platform/api/v1/auth",
      },
      // Attendance range processing performs one calculation per day in a transaction.
      proxyTimeout: 120_000,
      on: {
        proxyReq(proxyReq, req) {
          // Same-origin mutations were validated above; this hop is server-to-server.
          proxyReq.removeHeader("origin");
          fixRequestBody(proxyReq, req);
        },
        error(_error, _req, res) {
          if ("writeHead" in res && !res.headersSent) {
            res.writeHead(502, { "Content-Type": "application/json", "Cache-Control": "no-store" });
            res.end(JSON.stringify({ message: "The platform service is currently unavailable." }));
          }
        },
      },
    }));
  }

  app.get(/^\/platform$/, (_req, res) => { res.redirect(302, "/platform/"); });
  if (production) {
    app.use("/platform", express.static(path.join(directory, "dist"), { index: false }));
    app.get(/^\/platform(?:\/.*)?$/, (_req, res) => {
      res.set("Cache-Control", "no-store");
      res.sendFile(path.join(directory, "dist/index.html"));
    });
  } else {
    app.use(createProxyMiddleware({
      pathFilter: (pathname) => pathname === "/platform" || pathname.startsWith("/platform/"),
      target: process.env.PLATFORM_WEB_DEV_URL ?? "http://127.0.0.1:5173",
      changeOrigin: true,
      ws: true,
      on: {
        error(_error, _req, res) {
          if ("writeHead" in res && !res.headersSent) {
            res.writeHead(503, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
            res.end("The ZefoHR platform web service is not running.");
          }
        },
      },
    }));
  }
}
