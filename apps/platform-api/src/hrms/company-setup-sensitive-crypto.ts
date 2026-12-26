import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ServiceUnavailableException } from "@nestjs/common";

const keyId = "company-setup-sensitive-v1";
type EncryptedSecret = { ciphertext: string; nonce: Buffer; tag: Buffer; key_id: string };

function encryptionKey() {
  const configured = process.env.HRMS_DATA_ENCRYPTION_KEY ?? "";
  if (!/^[0-9a-f]{64}$/i.test(configured))
    throw new ServiceUnavailableException("Company setup encryption is not configured correctly.");
  return Buffer.from(configured, "hex");
}

function aad(tenantId: string, secretKey: string) {
  return Buffer.from(`${tenantId}:${secretKey}:${keyId}`, "utf8");
}

export function encryptCompanySetupSecret(tenantId: string, secretKey: string, value: string): EncryptedSecret {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
  cipher.setAAD(aad(tenantId, secretKey));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]).toString("base64");
  return { ciphertext, nonce, tag: cipher.getAuthTag(), key_id: keyId };
}

export function decryptCompanySetupSecret(
  tenantId: string,
  secretKey: string,
  row: { encrypted_data: string; encryption_nonce: Buffer; encryption_tag: Buffer; encryption_key_id: string },
) {
  if (row.encryption_key_id !== keyId || row.encryption_nonce?.byteLength !== 12 || row.encryption_tag?.byteLength !== 16)
    throw new ServiceUnavailableException("Company setup details cannot be decrypted with the configured key.");
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), row.encryption_nonce);
    decipher.setAAD(aad(tenantId, secretKey));
    decipher.setAuthTag(row.encryption_tag);
    return Buffer.concat([decipher.update(Buffer.from(row.encrypted_data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    throw new ServiceUnavailableException("Company setup details cannot be decrypted with the configured key.");
  }
}
