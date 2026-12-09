import { eq, getDb, hashPassword, results, sessions, users } from "@feiai/db";
import { beforeEach, describe, expect, it } from "vitest";
import {
  adjustCredits,
  changePassword,
  createMember,
  createTask,
  listAssets,
  listMembers,
  login,
  logout,
  resetMemberPassword,
  updateMember,
  usageOverview,
  validateSession,
} from "../../src";
import { balance, drain, ledgerSum, seed, type Seed } from "./helpers";

let s: Seed;
beforeEach(async () => {
  s = await seed();
  await getDb().update(users).set({ passwordHash: await hashPassword("member-pass-1") }).where(eq(users.id, s.member.id));
});

describe("登录与会话", () => {
  it("登录成功返回 token，数据库只存哈希；退出后会话失效", async () => {
    const r = await login("  MEMBER@test.local ", "member-pass-1");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [row] = await getDb().select().from(sessions).where(eq(sessions.userId, s.member.id));
    expect(row!.id).not.toBe(r.token);
    expect(row!.id).toMatch(/^[0-9a-f]{64}$/);
    expect((await validateSession(r.token))?.id).toBe(s.member.id);
    await logout(r.token);
    expect(await validateSession(r.token)).toBeNull();
  });

  it("密码错误、用户不存在都返回同一个结果；失败 8 次后锁定", async () => {
    expect(await login("member@test.local", "wrong")).toEqual({ ok: false, reason: "invalid" });
    expect(await login("nobody@test.local", "wrong")).toEqual({ ok: false, reason: "invalid" });
    for (let i = 0; i < 8; i++) expect((await login("lock@test.local", "wrong")).ok).toBe(false);
    // 第 9 次直接拒绝，不再校验密码
    expect(await login("lock@test.local", "wrong")).toEqual({ ok: false, reason: "locked" });
  });

  it("停用的账号不能登录，已有会话立即失效", async () => {
    const r = await login("member@test.local", "member-pass-1");
    await updateMember(s.admin.id, s.member.id, { disabled: true });
    expect(await validateSession(r.ok ? r.token : "")).toBeNull();
    expect(await login("member@test.local", "member-pass-1")).toEqual({ ok: false, reason: "disabled" });
  });

  it("改密码：旧密码要对；其他设备退出登录，当前设备保留", async () => {
    const a = await login("member@test.local", "member-pass-1");
    const b = await login("member@test.local", "member-pass-1");
    if (!a.ok || !b.ok) throw new Error("登录失败");
    expect(await changePassword(s.member.id, "wrong", "new-pass-123", a.token)).toBe(false);
    expect(await changePassword(s.member.id, "member-pass-1", "new-pass-123", a.token)).toBe(true);
    expect(await validateSession(a.token)).not.toBeNull();
    expect(await validateSession(b.token)).toBeNull();
    expect((await login("member@test.local", "new-pass-123")).ok).toBe(true);
  });

  it("管理员重置密码后，旧会话全部失效", async () => {
    const a = await login("member@test.local", "member-pass-1");
    const pwd = await resetMemberPassword(s.member.id);
    expect(await validateSession(a.ok ? a.token : "")).toBeNull();
    expect((await login("member@test.local", pwd)).ok).toBe(true);
  });
});

describe("成员与额度", () => {
  it("新成员：邮箱转小写、进管理员的部门、初始额度记账；邮箱不能重复", async () => {
    const { user, password } = await createMember({ email: "New@Test.Local", name: " 小李 ", role: "member", initialCredits: 300, actorId: s.admin.id });
    expect(user).toMatchObject({ email: "new@test.local", name: "小李", departmentId: s.admin.departmentId, creditBalance: 300 });
    expect(await ledgerSum(user.id)).toBe(300);
    expect((await login("new@test.local", password)).ok).toBe(true);
    await expect(createMember({ email: "new@test.local", name: "x", role: "member", initialCredits: 0, actorId: s.admin.id })).rejects.toThrow("已经是成员了");
  });

  it("不能停用自己，也不能取消自己的管理员身份", async () => {
    await expect(updateMember(s.admin.id, s.admin.id, { disabled: true })).rejects.toThrow();
    await expect(updateMember(s.admin.id, s.admin.id, { role: "member" })).rejects.toThrow();
  });

  it("调整额度：记账并写明操作人；扣到负数时拒绝", async () => {
    expect(await adjustCredits("admin@test.local", s.member.id, -200, "回收")).toBe(300);
    await expect(adjustCredits("admin@test.local", s.member.id, -301)).rejects.toThrow("小于 0");
    expect(await balance(s.member.id)).toBe(300);
    expect(await ledgerSum(s.member.id)).toBe(300);
  });

  it("用量概览和成员列表统计本月消耗（失败退回的不算）", async () => {
    await createTask({ userId: s.member.id, tool: "free", ...s.image, userPrompt: "x", aspectRatio: "1:1", count: 2 });
    await createTask({ userId: s.member.id, tool: "free", ...s.image, userPrompt: "审核测试", aspectRatio: "1:1", count: 1 });
    await drain();
    const usage = await usageOverview();
    expect(usage).toMatchObject({ tasks: 2, failed: 1, images: 2, credits: 16 });
    expect(usage.byModel).toEqual([{ provider: "mock", model: "mock-image", tasks: 2, failed: 1, credits: 16 }]);
    const member = (await listMembers()).find((m) => m.id === s.member.id)!;
    expect(member.monthCredits).toBe(16);
  });
});

describe("作品库", () => {
  async function make(userId: string, productId: string, n: number) {
    for (let i = 0; i < n; i++) await createTask({ userId, tool: "scene", ...s.image, productId, templateId: s.scene.id, aspectRatio: "1:1", count: 1 });
  }

  it("我的 / 团队，按 SKU 搜索，按类型筛选", async () => {
    await make(s.admin.id, s.p1.id, 2);
    await make(s.member.id, s.p2.id, 1);
    await drain();
    expect((await listAssets({ userId: s.member.id })).items).toHaveLength(1);
    expect((await listAssets({})).items).toHaveLength(3);
    const found = await listAssets({ q: "cup" });
    expect(found.items.map((a) => a.sku)).toEqual(["CUP-1", "CUP-1"]);
    expect(found.items[0]).toMatchObject({ productName: "商品 CUP-1", templateName: "北欧暖木", userName: "管理员" });
    expect((await listAssets({ tool: "white_bg" })).items).toHaveLength(0);
    // LIKE 的通配符按字面匹配
    expect((await listAssets({ q: "%" })).items).toHaveLength(0);
  });

  it("游标翻页：不重复、不遗漏，同一时刻的结果也能分开", async () => {
    await make(s.admin.id, s.p1.id, 5);
    await drain();
    // 把所有结果的时间改成同一刻，考验游标里的 id 次序
    await getDb().update(results).set({ createdAt: new Date("2026-01-01T00:00:00.123456Z") });
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const page = await listAssets({ limit: 2, cursor });
      seen.push(...page.items.map((a) => a.id));
      if (!page.next) break;
      cursor = page.next;
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
  });

  it("只看已勾选的；格式不对的游标被忽略", async () => {
    await make(s.admin.id, s.p1.id, 2);
    await drain();
    const [first] = (await listAssets({})).items;
    await getDb().update(results).set({ picked: true }).where(eq(results.id, first!.id));
    expect((await listAssets({ pickedOnly: true })).items.map((a) => a.id)).toEqual([first!.id]);
    expect((await listAssets({ cursor: "'; DROP TABLE results; --" })).items).toHaveLength(2);
  });
});
