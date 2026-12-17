import { argon2, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(argon2);
const prefix = "$argon2id$v=19$m=19456,t=2,p=1$";

export const secret = () => randomBytes(32).toString("base64url");
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");

async function passwordKey(message: string, nonce: Buffer) {
  return derive("argon2id", { message, nonce, parallelism: 1, passes: 2, memory: 19456, tagLength: 32 });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await passwordKey(password, salt);
  return prefix + salt.toString("base64").replace(/=+$/, "") + "$" + key.toString("base64").replace(/=+$/, "");
}

export async function matches(password: string, encoded?: string) {
  const [salt, hash] = encoded?.startsWith(prefix) ? encoded.slice(prefix.length).split("$") : [];
  // Do the same expensive work for an unknown email.
  const key = await passwordKey(password, salt ? Buffer.from(salt, "base64") : randomBytes(16));
  const expected = Buffer.from(hash ?? "", "base64");
  return expected.length === key.length && timingSafeEqual(key, expected);
}
