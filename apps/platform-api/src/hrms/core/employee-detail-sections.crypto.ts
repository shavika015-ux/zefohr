import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ServiceUnavailableException } from "@nestjs/common";

const keyId = "employee-detail-sections-v1";
type EncryptedPayload = {ciphertext:string;nonce:Buffer;tag:Buffer;key_id:string};

function encryptionKey() {
  const configured=process.env.HRMS_DATA_ENCRYPTION_KEY??"";
  if(!/^[0-9a-f]{64}$/i.test(configured))
    throw new ServiceUnavailableException("Employee detail encryption is not configured correctly.");
  return Buffer.from(configured,"hex");
}

function aad(tenantId:string,employeeId:string,section:string) {
  return Buffer.from(`${tenantId}:${employeeId}:${section}:${keyId}`,"utf8");
}

export function encryptEmployeeSection(tenantId:string,employeeId:string,section:string,value:unknown):EncryptedPayload {
  const nonce=randomBytes(12);
  const cipher=createCipheriv("aes-256-gcm",encryptionKey(),nonce);
  cipher.setAAD(aad(tenantId,employeeId,section));
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(value),"utf8"),cipher.final()]).toString("base64");
  return {ciphertext,nonce,tag:cipher.getAuthTag(),key_id:keyId};
}

export function decryptEmployeeSection(
  tenantId:string,
  employeeId:string,
  section:string,
  row:{encrypted_data:string;encryption_nonce:Buffer;encryption_tag:Buffer;encryption_key_id:string},
) {
  if(row.encryption_key_id!==keyId||row.encryption_nonce?.byteLength!==12||row.encryption_tag?.byteLength!==16)
    throw new ServiceUnavailableException("Employee details cannot be decrypted with the configured key.");
  try {
    const decipher=createDecipheriv("aes-256-gcm",encryptionKey(),row.encryption_nonce);
    decipher.setAAD(aad(tenantId,employeeId,section));
    decipher.setAuthTag(row.encryption_tag);
    return JSON.parse(Buffer.concat([
      decipher.update(Buffer.from(row.encrypted_data,"base64")),decipher.final(),
    ]).toString("utf8")) as Record<string,unknown>;
  } catch {
    throw new ServiceUnavailableException("Employee details cannot be decrypted with the configured key.");
  }
}
