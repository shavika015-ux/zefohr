import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ServiceUnavailableException } from "@nestjs/common";

export const TAX_DECLARATION_KEY_ID = "hrms-tax-v1";

export type EncryptedTaxDeclaration = {
  encrypted_payload: Buffer;
  encryption_nonce: Buffer;
  encryption_tag: Buffer;
  key_id: string;
};

export type TaxDeclarationPayload = {
  sections: Array<{ code: string; amount: string; note?: string | null }>;
  employee_note?: string | null;
};

function encryptionKey() {
  const configured = process.env.HRMS_DATA_ENCRYPTION_KEY ?? "";
  if (!/^[0-9a-f]{64}$/i.test(configured)) {
    throw new ServiceUnavailableException("Tax declaration encryption is not configured correctly.");
  }
  return Buffer.from(configured, "hex");
}

function additionalData(tenantId: string, declarationId: string) {
  return Buffer.from(`${tenantId}:${declarationId}:tax-declaration:${TAX_DECLARATION_KEY_ID}`, "utf8");
}

export function encryptTaxDeclaration(
  tenantId: string,
  declarationId: string,
  payload: TaxDeclarationPayload,
): EncryptedTaxDeclaration {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
  cipher.setAAD(additionalData(tenantId, declarationId));
  const encryptedPayload = Buffer.concat([
    cipher.update(JSON.stringify(payload), "utf8"),
    cipher.final(),
  ]);
  return {
    encrypted_payload: encryptedPayload,
    encryption_nonce: nonce,
    encryption_tag: cipher.getAuthTag(),
    key_id: TAX_DECLARATION_KEY_ID,
  };
}

export function decryptTaxDeclaration(
  tenantId: string,
  declarationId: string,
  row: EncryptedTaxDeclaration,
): TaxDeclarationPayload {
  if (
    row.key_id !== TAX_DECLARATION_KEY_ID ||
    row.encryption_nonce.byteLength !== 12 ||
    row.encryption_tag.byteLength !== 16
  ) {
    throw new ServiceUnavailableException("The tax declaration cannot be decrypted with the configured key.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), row.encryption_nonce);
    decipher.setAAD(additionalData(tenantId, declarationId));
    decipher.setAuthTag(row.encryption_tag);
    const plaintext = Buffer.concat([
      decipher.update(row.encrypted_payload),
      decipher.final(),
    ]).toString("utf8");
    const value: unknown = JSON.parse(plaintext);
    if (
      !value ||
      typeof value !== "object" ||
      !("sections" in value) ||
      !Array.isArray(value.sections)
    ) {
      throw new Error("Invalid encrypted declaration.");
    }
    return value as TaxDeclarationPayload;
  } catch {
    throw new ServiceUnavailableException("The tax declaration cannot be decrypted with the configured key.");
  }
}
