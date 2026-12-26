import { Router, type Request } from "express";
import { createHmac } from "node:crypto";

export const platformBffRouter = Router();

type PlatformPath =
  | "public/plans"
  | "public/signup/start"
  | "public/signup/verify-otp"
  | "public/signup/resend-otp"
  | "public/signup/status"
  | "public/signup/tenant/resolve"
  | "public/signup/select-plan"
  | "public/checkout/create"
  | "public/checkout/confirm"
  | "public/provision/retry"
  | "auth/password/setup"
  | "auth/password/setup/resend"
  | "website-admin/organisations"
  | `website-admin/organisations/${string}`;

function configuration() {
  const base = process.env.PLATFORM_API_URL;
  const apiKey = process.env.WEBSITE_API_KEY;
  const hmacSecret = process.env.WEBSITE_API_HMAC_SECRET;
  if (!base || !apiKey || !hmacSecret) return null;
  try {
    const url = new URL(base);
    const isLoopback = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname);
    if (
      (process.env.NODE_ENV === "production" && url.protocol !== "https:" && !isLoopback) ||
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      return null;
    }
    return { url, apiKey, hmacSecret };
  } catch {
    return null;
  }
}

async function forward(
  request: Request,
  path: PlatformPath,
  method: "GET" | "POST" | "PATCH",
  bodyOverride?: unknown,
) {
  const config = configuration();
  if (!config) {
    return {
      status: 503,
      body: { error: "The platform connection is not configured yet." },
    };
  }

  const body = method === "GET" ? {} : bodyOverride ?? request.body ?? {};
  const clientIp = request.ip || "";
  const timestamp = String(Date.now());
  const basePath = config.url.pathname.replace(/\/+$/, "");
  const target = new URL(`${basePath}/api/v1/${path}`, config.url.origin);
  const headers: Record<string, string> = {
    "x-website-api-key": config.apiKey,
    "x-website-timestamp": timestamp,
    "x-website-client-ip": clientIp,
    accept: "application/json",
  };
  if (method !== "GET") headers["content-type"] = "application/json";
  const idempotencyKey = request.header("idempotency-key");
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
  const authorization = request.header("authorization");
  if (authorization && /^Bearer [A-Za-z0-9_.-]{20,4096}$/.test(authorization)) {
    headers.authorization = authorization;
  }
  const signature = createHmac("sha256", config.hmacSecret)
    .update(timestamp)
    .update(".")
    .update(method)
    .update(".")
    .update(target.pathname + target.search)
    .update(".")
    .update(clientIp)
    .update(".")
    .update(idempotencyKey ?? "")
    .update(".")
    .update(headers.authorization ?? "")
    .update(".")
    .update(JSON.stringify(body))
    .digest("hex");
  headers["x-website-signature"] = signature;
  try {
    const response = await fetch(target, {
      method,
      headers,
      body: method === "GET" ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    const result: unknown = await response.json().catch(() => ({}));
    if (!response.ok && response.status >= 500) {
      return { status: 502, body: { error: "The platform is temporarily unavailable." } };
    }
    return { status: response.status, body: result };
  } catch {
    return { status: 502, body: { error: "The platform is temporarily unavailable." } };
  }
}

export function forwardWebsiteAdmin(
  request: Request,
  path: "website-admin/organisations" | `website-admin/organisations/${string}`,
  method: "GET" | "PATCH",
  body?: unknown,
) {
  return forward(request, path, method, body);
}

function sendResult(
  response: import("express").Response,
  result: { status: number; body: unknown },
) {
  response.set("Cache-Control", "no-store").status(result.status).json(result.body);
}

platformBffRouter.get("/captcha-config", (_request, response) => {
  const provider = process.env.CAPTCHA_PROVIDER === "hcaptcha" ? "hcaptcha" : "recaptcha";
  const localCaptchaDisabled =
    process.env.NODE_ENV !== "production" && process.env.CAPTCHA_MODE === "off";
  response.set("Cache-Control", "no-store").json({
    localCaptchaDisabled,
    provider,
    siteKey: process.env.CAPTCHA_SITE_KEY ?? "",
  });
});

platformBffRouter.get("/plans", async (_request, response) => {
  sendResult(response, await forward(_request, "public/plans", "GET"));
});

platformBffRouter.post("/signup/start", async (request, response) => {
  const key = request.header("idempotency-key") ?? "";
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(key)) {
    response.status(400).json({ error: "A valid idempotency key is required." });
    return;
  }
  sendResult(response, await forward(request, "public/signup/start", "POST"));
});

platformBffRouter.post("/signup/verify-otp", async (request, response) => {
  sendResult(response, await forward(request, "public/signup/verify-otp", "POST"));
});

platformBffRouter.post("/signup/resend-otp", async (request, response) => {
  sendResult(response, await forward(request, "public/signup/resend-otp", "POST"));
});

platformBffRouter.post("/signup/status", async (request, response) => {
  sendResult(response, await forward(request, "public/signup/status", "POST"));
});

platformBffRouter.post("/tenant/resolve", async (request, response) => {
  sendResult(
    response,
    await forward(request, "public/signup/tenant/resolve", "POST", {
      host: request.get("host") ?? "",
    }),
  );
});

platformBffRouter.post("/signup/select-plan", async (request, response) => {
  const key = request.header("idempotency-key") ?? "";
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(key)) {
    response.status(400).json({ error: "A valid idempotency key is required." });
    return;
  }
  sendResult(response, await forward(request, "public/signup/select-plan", "POST"));
});

platformBffRouter.post("/checkout/create", async (request, response) => {
  const key = request.header("idempotency-key") ?? "";
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(key)) {
    response.status(400).json({ error: "A valid idempotency key is required." });
    return;
  }
  sendResult(response, await forward(request, "public/checkout/create", "POST"));
});

platformBffRouter.post("/checkout/confirm", async (request, response) => {
  const key = request.header("idempotency-key") ?? "";
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(key)) {
    response.status(400).json({ error: "A valid idempotency key is required." });
    return;
  }
  sendResult(response, await forward(request, "public/checkout/confirm", "POST"));
});

platformBffRouter.post("/provision/retry", async (request, response) => {
  const key = request.header("idempotency-key") ?? "";
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(key)) {
    response.status(400).json({ error: "A valid idempotency key is required." });
    return;
  }
  sendResult(response, await forward(request, "public/provision/retry", "POST"));
});

platformBffRouter.post("/password/setup", async (request, response) => {
  sendResult(response, await forward(request, "auth/password/setup", "POST"));
});

platformBffRouter.post("/password/setup/resend", async (request, response) => {
  sendResult(response, await forward(request, "auth/password/setup/resend", "POST"));
});

