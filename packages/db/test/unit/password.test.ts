import { describe, expect, it } from "vitest";
import { generatePassword, hashPassword, verifyPassword } from "../../src/password";

describe("密码", () => {
  it("哈希带参数和盐，同一密码每次结果不同，都能验证通过", async () => {
    const a = await hashPassword("correct horse");
    const b = await hashPassword("correct horse");
    expect(a).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword("correct horse", a)).toBe(true);
    expect(await verifyPassword("correct horse!", a)).toBe(false);
  });

  it("按 NFKC 规范化：全角和半角输入等价", async () => {
    const h = await hashPassword("Ｐａｓｓ１２３４");
    expect(await verifyPassword("Pass1234", h)).toBe(true);
  });

  it("没有设置密码或格式不对时不通过", async () => {
    expect(await verifyPassword("x", null)).toBe(false);
    expect(await verifyPassword("x", "")).toBe(false);
    expect(await verifyPassword("x", "bcrypt$whatever")).toBe(false);
  });

  it("初始密码不含容易看错的字符", () => {
    const p = generatePassword(200);
    expect(p).toHaveLength(200);
    expect(p).not.toMatch(/[0O1lI]/);
  });
});
