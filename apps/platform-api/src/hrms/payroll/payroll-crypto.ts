import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ServiceUnavailableException } from "@nestjs/common";

export const PAYROLL_KEY_ID = "hrms-v1";

export type EncryptedPayDetails = {
  ciphertext: Buffer;
  nonce: Buffer;
  tag: Buffer;
  key_id: string;
};

export type PayDetails = {
  gross_amount: string;
  deductions_amount: string;
  net_amount: string;
  currency: "INR";
  note: string | null;
  scheduled_working_days?: string;
  payable_working_days?: string;
  lop_working_days?: string;
  earnings_lines?: Array<{ name: string; amount: string }>;
  deduction_lines?: Array<{ name: string; amount: string }>;
};

export type EmployeePayrollAdjustmentDetails = {
  amount: string;
  description: string;
};

function encryptionKey() {
  const configured = process.env.HRMS_DATA_ENCRYPTION_KEY ?? "";
  if (!/^[0-9a-f]{64}$/i.test(configured)) {
    throw new ServiceUnavailableException("Payroll encryption is not configured correctly.");
  }
  return Buffer.from(configured, "hex");
}

function additionalData(tenantId: string, entryId: string) {
  return Buffer.from(`${tenantId}:${entryId}:payroll:${PAYROLL_KEY_ID}`, "utf8");
}

function employeeCtcAdditionalData(tenantId: string, employeeId: string) {
  return Buffer.from(`${tenantId}:${employeeId}:employee-ctc:${PAYROLL_KEY_ID}`, "utf8");
}

function employeePayrollAdjustmentAdditionalData(
  tenantId: string,
  employeeId: string,
  adjustmentId: string,
) {
  return Buffer.from(
    `${tenantId}:${employeeId}:${adjustmentId}:payroll-adjustment:${PAYROLL_KEY_ID}`,
    "utf8",
  );
}

export function encryptEmployeeAnnualCtc(
  tenantId: string,
  employeeId: string,
  annualCtc: string,
): EncryptedPayDetails {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
  cipher.setAAD(employeeCtcAdditionalData(tenantId, employeeId));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify({ annual_ctc: annualCtc }), "utf8"),
    cipher.final(),
  ]);
  return { ciphertext, nonce, tag: cipher.getAuthTag(), key_id: PAYROLL_KEY_ID };
}

export function decryptEmployeeAnnualCtc(
  tenantId: string,
  employeeId: string,
  row: EncryptedPayDetails,
): string {
  if (
    row.key_id !== PAYROLL_KEY_ID ||
    row.nonce.byteLength !== 12 ||
    row.tag.byteLength !== 16
  ) {
    throw new ServiceUnavailableException("Employee CTC cannot be decrypted with the configured key.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), row.nonce);
    decipher.setAAD(employeeCtcAdditionalData(tenantId, employeeId));
    decipher.setAuthTag(row.tag);
    const plaintext = Buffer.concat([
      decipher.update(row.ciphertext),
      decipher.final(),
    ]).toString("utf8");
    const result: unknown = JSON.parse(plaintext);
    if (
      !result ||
      typeof result !== "object" ||
      !("annual_ctc" in result) ||
      typeof result.annual_ctc !== "string" ||
      !/^\d{1,12}\.\d{2}$/.test(result.annual_ctc) ||
      Number(result.annual_ctc) <= 0 ||
      Number(result.annual_ctc) > 999_999_999_999.99
    ) {
      throw new Error("Invalid encrypted CTC payload.");
    }
    return result.annual_ctc;
  } catch {
    throw new ServiceUnavailableException("Employee CTC cannot be decrypted with the configured key.");
  }
}

export function encryptEmployeePayrollAdjustment(
  tenantId: string,
  employeeId: string,
  adjustmentId: string,
  details: EmployeePayrollAdjustmentDetails,
): EncryptedPayDetails {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
  cipher.setAAD(employeePayrollAdjustmentAdditionalData(tenantId, employeeId, adjustmentId));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(details), "utf8"),
    cipher.final(),
  ]);
  return { ciphertext, nonce, tag: cipher.getAuthTag(), key_id: PAYROLL_KEY_ID };
}

export function decryptEmployeePayrollAdjustment(
  tenantId: string,
  employeeId: string,
  adjustmentId: string,
  row: EncryptedPayDetails,
): EmployeePayrollAdjustmentDetails {
  if (
    row.key_id !== PAYROLL_KEY_ID ||
    row.nonce.byteLength !== 12 ||
    row.tag.byteLength !== 16
  ) {
    throw new ServiceUnavailableException("Payroll adjustment cannot be decrypted with the configured key.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), row.nonce);
    decipher.setAAD(employeePayrollAdjustmentAdditionalData(tenantId, employeeId, adjustmentId));
    decipher.setAuthTag(row.tag);
    const plaintext = Buffer.concat([
      decipher.update(row.ciphertext),
      decipher.final(),
    ]).toString("utf8");
    const result: unknown = JSON.parse(plaintext);
    if (
      !result ||
      typeof result !== "object" ||
      !("amount" in result) ||
      typeof result.amount !== "string" ||
      !/^\d{1,9}(?:\.\d{1,2})?$/.test(result.amount) ||
      Number(result.amount) <= 0 ||
      !("description" in result) ||
      typeof result.description !== "string" ||
      result.description.trim().length < 2 ||
      result.description.length > 240
    ) {
      throw new Error("Invalid payroll adjustment payload.");
    }
    return result as EmployeePayrollAdjustmentDetails;
  } catch {
    throw new ServiceUnavailableException("Payroll adjustment cannot be decrypted with the configured key.");
  }
}

export function encryptPayDetails(
  tenantId: string,
  entryId: string,
  details: PayDetails,
): EncryptedPayDetails {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
  cipher.setAAD(additionalData(tenantId, entryId));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(details), "utf8"),
    cipher.final(),
  ]);
  return { ciphertext, nonce, tag: cipher.getAuthTag(), key_id: PAYROLL_KEY_ID };
}

export function decryptPayDetails(
  tenantId: string,
  entryId: string,
  row: EncryptedPayDetails,
): PayDetails {
  if (
    row.key_id !== PAYROLL_KEY_ID ||
    row.nonce.byteLength !== 12 ||
    row.tag.byteLength !== 16
  ) {
    throw new ServiceUnavailableException("Payroll details cannot be decrypted with the configured key.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), row.nonce);
    decipher.setAAD(additionalData(tenantId, entryId));
    decipher.setAuthTag(row.tag);
    const plaintext = Buffer.concat([
      decipher.update(row.ciphertext),
      decipher.final(),
    ]).toString("utf8");
    const result: unknown = JSON.parse(plaintext);
    if (
      !result ||
      typeof result !== "object" ||
      !("gross_amount" in result) ||
      !("deductions_amount" in result) ||
      !("net_amount" in result) ||
      !("currency" in result) ||
      !("note" in result)
    ) {
      throw new Error("Invalid encrypted payload.");
    }
    return result as PayDetails;
  } catch {
    throw new ServiceUnavailableException("Payroll details cannot be decrypted with the configured key.");
  }
}
