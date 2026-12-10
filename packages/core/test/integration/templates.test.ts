import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb, templates } from "@feiai/db";
import {
  activeTemplates,
  clearTemplateCover,
  createTemplate,
  duplicateTemplate,
  getStorage,
  listTemplates,
  setTemplateCover,
  updateTemplate,
} from "../../src";
import { seed, type Seed } from "./helpers";

let s: Seed;
beforeEach(async () => {
  s = await seed();
});

const names = async (tool: string) => (await activeTemplates()).filter((t) => t.tool === tool).map((t) => t.name);

describe("模板", () => {
  it("新建排在同一工具的最后，默认占位色按工具", async () => {
    const t = await createTemplate(s.member, { tool: "scene", name: "海边", prompt: "海边沙滩，午后阳光" });
    expect(t).toMatchObject({ sortOrder: 3, createdBy: s.member.id, swatch: "#EADFCF/#B88B5F" });
    expect(await names("scene")).toEqual(["北欧暖木", "节日礼盒", "海边"]);
  });

  it("权限：创建者和管理员能改；内置模板只有管理员能改", async () => {
    const mine = await createTemplate(s.member, { tool: "scene", name: "我的", prompt: "x", swatch: ["#111111", "#222222"] });
    const other = { id: "00000000-0000-0000-0000-00000000aaaa", role: "member" };
    await expect(updateTemplate(other, mine.id, { name: "改" })).rejects.toThrow("只有创建者和管理员可以修改这个模板");
    await expect(updateTemplate(s.member, s.scene.id, { name: "改" })).rejects.toThrow("内置模板只有管理员可以修改");
    expect((await updateTemplate(s.member, mine.id, { prompt: "新提示词", swatch: ["#333333", "#444444"] })).swatch).toBe("#333333/#444444");
    expect((await updateTemplate(s.admin, mine.id, { name: "管理员改" })).name).toBe("管理员改");

    const list = await listTemplates(s.member);
    expect(list.find((t) => t.id === mine.id)).toMatchObject({ canEdit: true, author: "成员" });
    expect(list.find((t) => t.id === s.scene.id)).toMatchObject({ canEdit: false, author: null });
  });

  it("归档后不在可用列表里，管理列表里还有；可以恢复", async () => {
    await updateTemplate(s.admin, s.scene.id, { archived: true });
    expect(await names("scene")).toEqual(["节日礼盒"]);
    expect((await listTemplates(s.admin)).find((t) => t.id === s.scene.id)?.archivedAt).toBeInstanceOf(Date);
    await updateTemplate(s.admin, s.scene.id, { archived: false });
    expect(await names("scene")).toEqual(["北欧暖木", "节日礼盒"]);
  });

  it("调整顺序只有管理员可以，并修好重复的 sortOrder", async () => {
    const c = await createTemplate(s.admin, { tool: "scene", name: "C", prompt: "x" });
    await getDb().update(templates).set({ sortOrder: 1 });
    await expect(updateTemplate(s.member, c.id, { move: "up" })).rejects.toThrow();
    await updateTemplate(s.admin, c.id, { move: "up" });
    const order = (await activeTemplates()).filter((t) => t.tool === "scene");
    expect(order.map((t) => t.sortOrder)).toEqual([1, 2, 3]);
    expect(order[2]!.name).not.toBe("C");
    // 第一个再往前移没有变化
    await updateTemplate(s.admin, order[0]!.id, { move: "up" });
    expect((await names("scene"))[0]).toBe(order[0]!.name);
  });

  it("复制：任何人都可以，归自己", async () => {
    const copy = await duplicateTemplate(s.member, s.scene.id);
    expect(copy).toMatchObject({ name: "北欧暖木 副本", prompt: s.scene.prompt, createdBy: s.member.id, tool: "scene" });
  });

  it("封面裁成 3:4 的 WebP，换封面是新 key", async () => {
    const img = await sharp({ create: { width: 1200, height: 600, channels: 3, background: "#c0a080" } }).jpeg().toBuffer();
    const a = await setTemplateCover(s.admin, s.scene.id, { data: img });
    const b = await setTemplateCover(s.admin, s.scene.id, { data: img });
    expect(a.coverKey).toMatch(/^templates\/.+\/cover-[0-9a-f]{8}\.webp$/);
    expect(b.coverKey).not.toBe(a.coverKey);
    const meta = await sharp((await getStorage().get(b.coverKey!))!.data).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["webp", 480, 640]);
    expect((await clearTemplateCover(s.admin, s.scene.id)).coverKey).toBeNull();
    await expect(setTemplateCover(s.member, s.scene.id, { data: img })).rejects.toThrow(/管理员/);
  });
});
