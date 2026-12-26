import { createHmac, randomBytes } from "node:crypto";

const recoveryCodeBytes = 16;
const recoveryCodeCount = 10;

const hmacSecret = () => {
  const secret = process.env.OTP_HMAC_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error("OTP_HMAC_SECRET must contain at least 32 bytes.");
  }
  return secret;
};

export function normalizeMfaRecoveryCode(value: string) {
  const normalized = value.trim().toUpperCase().replace(/[\s-]/g, "");
  return /^[A-F0-9]{32}$/.test(normalized) ? normalized : null;
}

export function hashMfaRecoveryCode(value: string) {
  const normalized = normalizeMfaRecoveryCode(value);
  if (!normalized) return null;
  return createHmac("sha256", hmacSecret())
    .update(`mfa-recovery-code:${normalized}`)
    .digest();
}

export function generateMfaRecoveryCodes() {
  return Array.from({ length: recoveryCodeCount }, () => {
    const raw = randomBytes(recoveryCodeBytes).toString("hex").toUpperCase();
    return raw.match(/.{1,8}/g)!.join("-");
  });
}
