import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ServiceUnavailableException } from "@nestjs/common";

export const EMPLOYEE_IDENTIFIER_KEY_ID = "employee-identifiers-v1";

export type EmployeeIdentifiers = {
  pan: string | null;
  aadhaar: string | null;
};

export type EncryptedEmployeeIdentifiers = {
  ciphertext: string;
  nonce: Buffer;
  tag: Buffer;
  key_id: string;
};

function encryptionKey() {
  const configured = process.env.HRMS_DATA_ENCRYPTION_KEY ?? "";
  if (!/^[0-9a-f]{64}$/i.test(configured)) {
    throw new ServiceUnavailableException("Employee identifier encryption is not configured correctly.");
  }
  return Buffer.from(configured, "hex");
}

function additionalData(tenantId: string, employeeId: string) {
  return Buffer.from(`${tenantId}:${employeeId}:employee-identifiers:${EMPLOYEE_IDENTIFIER_KEY_ID}`, "utf8");
}

export function encryptEmployeeIdentifiers(
  tenantId: string,
  employeeId: string,
  identifiers: EmployeeIdentifiers,
): EncryptedEmployeeIdentifiers {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
  cipher.setAAD(additionalData(tenantId, employeeId));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(identifiers), "utf8"),
    cipher.final(),
  ]).toString("base64");
  return { ciphertext, nonce, tag: cipher.getAuthTag(), key_id: EMPLOYEE_IDENTIFIER_KEY_ID };
}

export function decryptEmployeeIdentifiers(
  tenantId: string,
  employeeId: string,
  row: EncryptedEmployeeIdentifiers,
): EmployeeIdentifiers {
  if (
    row.key_id !== EMPLOYEE_IDENTIFIER_KEY_ID ||
    !row.nonce ||
    !row.tag ||
    row.nonce.byteLength !== 12 ||
    row.tag.byteLength !== 16
  ) {
    throw new ServiceUnavailableException("Employee identifiers cannot be decrypted with the configured key.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), row.nonce);
    decipher.setAAD(additionalData(tenantId, employeeId));
    decipher.setAuthTag(row.tag);
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(row.ciphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
    const value: unknown = JSON.parse(plaintext);
    if (
      !value ||
      typeof value !== "object" ||
      !("pan" in value) ||
      !("aadhaar" in value) ||
      ![value.pan, value.aadhaar].every((item) => item === null || typeof item === "string")
    ) {
      throw new Error("Invalid encrypted employee identifiers.");
    }
    return value as EmployeeIdentifiers;
  } catch {
    throw new ServiceUnavailableException("Employee identifiers cannot be decrypted with the configured key.");
  }
}
