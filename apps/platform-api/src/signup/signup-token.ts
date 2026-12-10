import {
  createHmac,
  timingSafeEqual,
} from "node:crypto";

export interface SignupTokenClaims {
  purpose: "signup";
  signupRequestId: string;
  issuedAt: number;
  expiresAt: number;
}

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

export function createSignupToken(
  signupRequestId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const secret = process.env.JWT_SIGNING_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error("JWT_SIGNING_SECRET must contain at least 32 bytes.");
  }
  const header = encode({ alg: "HS256", typ: "JWT" });
  const claims: SignupTokenClaims = {
    purpose: "signup",
    signupRequestId,
    issuedAt: nowSeconds,
    expiresAt: nowSeconds + 24 * 60 * 60,
  };
  const payload = encode(claims);
  const input = `${header}.${payload}`;
  const signature = createHmac("sha256", secret).update(input).digest("base64url");
  return `${input}.${signature}`;
}

export function verifySignupToken(
  token: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): SignupTokenClaims | null {
  const secret = process.env.JWT_SIGNING_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) return null;
  const [header, payload, signature, ...extra] = token.split(".");
  if (!header || !payload || !signature || extra.length) return null;
  const expected = createHmac("sha256", secret)
    .update(`${header}.${payload}`)
    .digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(signature, "base64url");
  } catch {
    return null;
  }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return null;
  }
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SignupTokenClaims;
    if (
      claims.purpose !== "signup" ||
      typeof claims.signupRequestId !== "string" ||
      !Number.isInteger(claims.issuedAt) ||
      !Number.isInteger(claims.expiresAt) ||
      claims.issuedAt > nowSeconds + 60 ||
      claims.expiresAt <= nowSeconds ||
      claims.expiresAt - claims.issuedAt > 24 * 60 * 60
    ) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}
