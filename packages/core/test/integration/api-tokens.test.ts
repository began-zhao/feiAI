import { apiTokens, eq, getDb, tasks, users } from "@feiai/db";
import { beforeEach, describe, expect, it } from "vitest";
import {
  MAX_ACTIVE_TOKENS,
  authenticateApiToken,
  createApiToken,
  createEditTask,
  createTask,
  listAllApiTokens,
  listApiTokens,
  looksLikeApiToken,
  revokeApiToken,
} from "../../src";
import { balance, drain, ledgerSum, seed, type Seed } from "./helpers";

let s: Seed;
beforeEach(async () => {
  s = await seed();
});

describe("API Token", () => {
  it("明文只在创建时返回，数据库只存哈希；校验通过后返回主人", async () => {
    const { token, row } = await createApiToken(s.member.id, { name: " 脚本 ", expiresInDays: 90 });
    expect(looksLikeApiToken(token)).toBe(true);
    expect(row.name).toBe("脚本");
    expect(row.prefix).toBe(token.slice(0, 10));
    expect(row.status).toBe("active");
    expect("tokenHash" in row).toBe(false);

    const [stored] = await getDb().select().from(apiTokens).where(eq(apiTokens.id, row.id));
    expect(stored!.tokenHash).not.toContain(token.slice(6));
    expect(stored!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored!.expiresAt!.getTime() - Date.now()).toBeGreaterThan(89 * 86_400_000);

    const auth = await authenticateApiToken(token);
    expect(auth).toMatchObject({ ok: true, tokenId: row.id, user: { id: s.member.id } });
    // 校验时记下最近使用时间
    const [touched] = await getDb().select().from(apiTokens).where(eq(apiTokens.id, row.id));
    expect(touched!.lastUsedAt).not.toBeNull();
  });

  it("格式不对、不存在、吊销、过期、账号停用都不能用", async () => {
    expect(await authenticateApiToken(undefined)).toEqual({ ok: false, reason: "invalid" });
    expect(await authenticateApiToken("feiai_short")).toEqual({ ok: false, reason: "invalid" });
    expect(await authenticateApiToken(`feiai_${"A".repeat(32)}`)).toEqual({ ok: false, reason: "invalid" });

    const a = await createApiToken(s.member.id, { name: "a", expiresInDays: null });
    await revokeApiToken(s.member, a.row.id);
    expect(await authenticateApiToken(a.token)).toEqual({ ok: false, reason: "revoked" });

    const b = await createApiToken(s.member.id, { name: "b", expiresInDays: 30 });
    await getDb().update(apiTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(apiTokens.id, b.row.id));
    expect(await authenticateApiToken(b.token)).toEqual({ ok: false, reason: "expired" });

    const c = await createApiToken(s.member.id, { name: "c", expiresInDays: null });
    await getDb().update(users).set({ disabled: true }).where(eq(users.id, s.member.id));
    expect(await authenticateApiToken(c.token)).toEqual({ ok: false, reason: "disabled" });
    // 重新启用后恢复
    await getDb().update(users).set({ disabled: false }).where(eq(users.id, s.member.id));
    expect((await authenticateApiToken(c.token)).ok).toBe(true);
  });

  it("主人和管理员能吊销，别人不能（看起来像不存在）", async () => {
    const { row } = await createApiToken(s.member.id, { name: "x", expiresInDays: null });
    const other = { id: s.p1.id, role: "member" as const }; // 随便一个不是主人的 id
    await expect(revokeApiToken(other, row.id)).rejects.toMatchObject({ code: "not_found" });
    await revokeApiToken(s.admin, row.id);
    const [stored] = await getDb().select().from(apiTokens).where(eq(apiTokens.id, row.id));
    expect(stored!.revokedBy).toBe(s.admin.id);
    // 重复吊销不报错，也不改吊销人
    await revokeApiToken(s.member, row.id);
    const [again] = await getDb().select().from(apiTokens).where(eq(apiTokens.id, row.id));
    expect(again!.revokedBy).toBe(s.admin.id);
  });

  it(`每人最多 ${MAX_ACTIVE_TOKENS} 个有效 Token，吊销后可以再建`, async () => {
    const rows = [];
    for (let i = 0; i < MAX_ACTIVE_TOKENS; i++) rows.push((await createApiToken(s.member.id, { name: `t${i}`, expiresInDays: null })).row);
    await expect(createApiToken(s.member.id, { name: "多余", expiresInDays: null })).rejects.toMatchObject({ code: "conflict" });
    // 别人不受影响
    await createApiToken(s.admin.id, { name: "管理员的", expiresInDays: null });
    await revokeApiToken(s.member, rows[0]!.id);
    await createApiToken(s.member.id, { name: "补上", expiresInDays: null });
  });

  it("用 Token 提交的任务记在主人名下、扣主人额度，并按 Token 统计用量（失败退回的不计）", async () => {
    const { row } = await createApiToken(s.member.id, { name: "统计", expiresInDays: null });
    const before = await balance(s.member.id);
    const t1 = await createTask({
      userId: s.member.id,
      tool: "scene",
      ...s.image,
      productId: s.p1.id,
      templateId: s.scene.id,
      aspectRatio: "1:1",
      count: 2,
      apiTokenId: row.id,
    });
    expect(t1.apiTokenId).toBe(row.id);
    expect(t1.userId).toBe(s.member.id);
    // 网页上提交的任务没有 token
    const web = await createTask({ userId: s.member.id, tool: "free", ...s.image, userPrompt: "杯子", aspectRatio: "1:1", count: 1 });
    expect(web.apiTokenId).toBeNull();
    const edit = await createEditTask(s.member.id, { source: { kind: "product", id: s.p1.id }, op: "upscale", ...s.image, count: 1, scale: 2 }, undefined, {
      apiTokenId: row.id,
    });
    expect(edit.apiTokenId).toBe(row.id);
    await drain();

    // 模拟一个失败的任务：额度退回后不计入用量
    await getDb().update(tasks).set({ status: "failed" }).where(eq(tasks.id, t1.id));
    const [mine] = await listApiTokens(s.member.id);
    expect(mine!.tasks).toBe(2);
    expect(mine!.credits).toBe(edit.cost);
    expect(await balance(s.member.id)).toBeLessThan(before);
    expect(await ledgerSum(s.member.id)).toBe(await balance(s.member.id));

    const all = await listAllApiTokens();
    expect(all.map((t) => [t.owner.email, t.name])).toEqual([["member@test.local", "统计"]]);
  });

  it("删除 Token 后保留它提交的任务", async () => {
    const { row } = await createApiToken(s.member.id, { name: "删", expiresInDays: null });
    const t = await createTask({ userId: s.member.id, tool: "free", ...s.image, userPrompt: "x", aspectRatio: "1:1", count: 1, apiTokenId: row.id });
    await getDb().delete(apiTokens).where(eq(apiTokens.id, row.id));
    const [kept] = await getDb().select().from(tasks).where(eq(tasks.id, t.id));
    expect(kept!.apiTokenId).toBeNull();
  });
});
