import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

import type { PasswordHash } from "../config/storage.ts";

const KEY_LENGTH = 64;
export const MIN_PASSWORD_LENGTH = 12;

function derive(password: string, salt: Buffer, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, length, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<PasswordHash> {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`The password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
  }
  const salt = randomBytes(16);
  const hash = await derive(password, salt, KEY_LENGTH);
  return { salt: salt.toString("base64url"), hash: hash.toString("base64url") };
}

export async function verifyPassword(password: string, stored: PasswordHash): Promise<boolean> {
  const expected = Buffer.from(stored.hash, "base64url");
  const actual = await derive(password, Buffer.from(stored.salt, "base64url"), expected.length);
  return timingSafeEqual(actual, expected);
}
