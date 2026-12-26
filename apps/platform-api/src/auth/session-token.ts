import { createHmac, timingSafeEqual } from "node:crypto";

export interface AccessClaims {
  sub: string;
  tenant_id: string | null;
  role: string;
  iat: number;
  exp: number;
  iss: "zefohr-platform";
  credential_version?: string;
  sid?: string;
}

const signingSecret = () => {
  const value = process.env.JWT_SIGNING_SECRET;
  if (!value || Buffer.byteLength(value) < 32) {
    throw new Error("JWT_SIGNING_SECRET must contain at least 32 bytes.");
  }
  return value;
};

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const signature = (value: string) =>
  createHmac("sha256", signingSecret()).update(value).digest("base64url");

export function createAccessToken(input: {
  userId: string;
  tenantId: string | null;
  role: string;
  credentialVersion?: string;
  sessionId?: string;
  now?: number;
}) {
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const header = encode({ alg: "HS256", typ: "JWT" });
  const payload = encode({
    sub: input.userId,
    tenant_id: input.tenantId,
    role: input.role,
    credential_version: input.credentialVersion,
    sid: input.sessionId,
    iat: now,
    exp: now + 15 * 60,
    iss: "zefohr-platform",
  });
  const unsigned = `${header}.${payload}`;
  return `${unsigned}.${signature(unsigned)}`;
}

export function verifyAccessToken(token: string, now = Math.floor(Date.now() / 1000)) {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !part)) return null;
  const unsigned = `${parts[0]}.${parts[1]}`;
  const expected = Buffer.from(signature(unsigned));
  const supplied = Buffer.from(parts[2]);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return null;
  }
  try {
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as AccessClaims;
    if (
      header.alg !== "HS256" ||
      header.typ !== "JWT" ||
      claims.iss !== "zefohr-platform" ||
      typeof claims.sub !== "string" ||
      typeof claims.role !== "string" ||
      (claims.credential_version !== undefined &&
        (typeof claims.credential_version !== "string" || !/^\d{1,30}$/.test(claims.credential_version))) ||
      (claims.sid !== undefined &&
        (typeof claims.sid !== "string" || !/^[0-9a-f-]{36}$/i.test(claims.sid))) ||
      (claims.tenant_id !== null && typeof claims.tenant_id !== "string") ||
      !Number.isInteger(claims.iat) ||
      !Number.isInteger(claims.exp) ||
      claims.iat > now + 60 ||
      claims.exp <= now ||
      claims.exp - claims.iat > 15 * 60
    ) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

export function matchesCredentialVersion(claims: AccessClaims, currentVersion: string) {
  return claims.credential_version === currentVersion;
}
