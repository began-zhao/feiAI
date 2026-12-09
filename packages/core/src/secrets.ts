/**
 * 加密保存渠道的 API Key：AES-256-GCM，密钥由 .env 里的 FEIAI_SECRET 派生。
 * 换了 FEIAI_SECRET 之后旧的 Key 无法解密，需要在后台重新填写。
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { AppError } from "./tasks";

function key(): Buffer {
  const secret = process.env.FEIAI_SECRET ?? "";
  if (secret.length < 16) {
    throw new AppError("invalid", "请先在 .env 里设置 FEIAI_SECRET（至少 16 个字符），用来加密保存 API Key");
  }
  return createHash("sha256").update(`feiai:${secret}`).digest();
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64")}`;
}

/** 解密失败（FEIAI_SECRET 变了或数据损坏）时返回 null。 */
export function decryptSecret(enc: string): string | null {
  try {
    if (!enc.startsWith("v1:")) return null;
    const raw = Buffer.from(enc.slice(3), "base64");
    const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export const keyHint = (plain: string) => (plain.length > 4 ? `…${plain.slice(-4)}` : "…");
