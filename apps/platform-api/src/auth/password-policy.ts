import { Algorithm, Version } from "@node-rs/argon2";

export const passwordOptions = {
  algorithm: Algorithm.Argon2id,
  version: Version.V0x13,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
};

const weakPasswords = new Set([
  "password123!",
  "password1234",
  "qwerty123456",
  "admin123456!",
  "letmein12345",
]);

export function passwordMeetsPolicy(password: string) {
  return password.length >= 12 && password.length <= 128 &&
    /[a-z]/.test(password) && /[A-Z]/.test(password) && /[0-9]/.test(password) &&
    !weakPasswords.has(password.toLowerCase());
}
