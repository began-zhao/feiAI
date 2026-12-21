"use client";

import { useState } from "react";
import { Copy, Bookmark, WandSparkles, Send } from "lucide-react";
import { anonymize, categories, fields, fromAsset, ratios, type Skill } from "@/lib/library";
import type { AssetView, ModelView, ProductView } from "@/lib/types";
import { toast } from "../toast";
import { Modal } from "./parts";
import { useLibrary } from "./context";

export const blank: Skill = {
  id: "",
  name: "",
  prompt: "",
  desc: "",
  values: {},
  category: "商品摄影",
  ratio: "1:1",
  model: "",
  tool: "scene",
  duration: 5,
  team: false,
};

export function Variables({ skill, change }: { skill: Skill; change: (s: Skill) => void }) {
  return (
    <>
      {fields(skill.prompt).map((k) => (
        <label className="lib-field" key={k}>
          {k}
          <input
            className="lib-input"
            maxLength={100}
            placeholder={"填写" + k}
            value={skill.values[k] ?? ""}
            onChange={(e) => change({ ...skill, values: { ...skill.values, [k]: e.target.value } })}
          />
        </label>
      ))}
    </>
  );
}

export function SkillForm({
  initial = blank,
  close,
  models = [],
  products = [],
  saved,
}: {
  initial?: Skill;
  close: () => void;
  models?: ModelView[];
  products?: ProductView[];
  saved?: (s: Skill) => void;
}) {
  const { data, save } = useLibrary();
  const [s, set] = useState(initial);
  const [busy, setBusy] = useState(false);
  const edit = !!data && s.id.startsWith(data.me + ":");
  const change = (patch: Partial<Skill>) => set({ ...s, ...patch });
  async function submit() {
    if (!data || busy) return;
    const skill = {
      ...s,
      id: edit ? s.id : data.me + ":" + crypto.getRandomValues(new Uint32Array(3)).join("-"),
      prompt: anonymize(s.prompt.trim(), products),
      name: s.name.trim(),
      values: Object.fromEntries(fields(s.prompt).map((k) => [k, s.values[k] || ""])),
    };
    setBusy(true);
    const ok = await save({ type: "skill", skill }, s.team ? "已共享到团队技能库" : "已保存到我的技能");
    setBusy(false);
    if (ok) {
      close();
      saved?.(skill);
    }
  }
  return (
    <Modal title={edit ? "编辑技能" : "新建技能"} width={580} close={close}>
      <form
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="lib-field">
          技能名称
          <input
            required
            className="lib-input"
            value={s.name}
            maxLength={80}
            placeholder="如 窗边自然光"
            onChange={(e) => change({ name: e.target.value })}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="lib-field">
            用途
            <select
              className="lib-input"
              value={s.tool}
              onChange={(e) => {
                const tool = e.target.value as Skill["tool"];
                change({ tool, category: tool === "video" ? "视频制作" : "商品摄影", model: "", templateId: undefined });
              }}
            >
              <option value="scene">商品场景图</option>
              <option value="white_bg">商品白底图</option>
              <option value="free">自由生图</option>
              <option value="video">商品视频</option>
            </select>
          </label>
          <label className="lib-field">
            分类
            <select
              className="lib-input"
              value={s.category}
              onChange={(e) => change({ category: e.target.value as Skill["category"] })}
            >
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="lib-field">
          使用说明
          <input
            className="lib-input"
            value={s.desc}
            placeholder="什么场景适合用这个技能？"
            maxLength={300}
            onChange={(e) => change({ desc: e.target.value })}
          />
        </label>
        <label className="lib-field">
          提示词
          <textarea
            required
            className="lib-input"
            rows={4}
            maxLength={1000}
            value={s.prompt}
            placeholder="让{商品}在{背景}前斜向悬浮，突出材质"
            onChange={(e) => change({ prompt: e.target.value })}
          />
        </label>
        <div className="lib-actions">
          {["商品", "背景", "光线", "运镜"].map((k) => (
            <button type="button" key={k} className="lib-btn" onClick={() => change({ prompt: s.prompt + "{" + k + "}" })}>
              ＋ {k}
            </button>
          ))}
          <span className="lib-muted">商品在使用时选择</span>
        </div>
        <Variables skill={s} change={set} />
        <div className="flex gap-3">
          {models.length > 0 && (
            <label className="lib-field flex-1">
              生成模型
              <select className="lib-input" value={s.model} onChange={(e) => change({ model: e.target.value })}>
                <option value="">使用可用模型</option>
                {models
                  .filter((m) => m.tools.includes(s.tool))
                  .map((m) => (
                    <option key={m.providerId + m.id} value={m.providerId + "::" + m.id}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label className="lib-field flex-1">
            画幅
            <select className="lib-input" value={s.ratio} onChange={(e) => change({ ratio: e.target.value as Skill["ratio"] })}>
              {ratios.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          {s.tool === "video" && (
            <label className="lib-field">
              时长
              <select className="lib-input" value={s.duration} onChange={(e) => change({ duration: e.target.value === "5" ? 5 : 10 })}>
                <option value="5">5 秒</option>
                <option value="10">10 秒</option>
              </select>
            </label>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-line pt-4">
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={s.team} onChange={(e) => change({ team: e.target.checked })} />
            团队共享
          </label>
          <button className="lib-btn primary" disabled={busy || !s.name.trim() || !s.prompt.trim()}>
            保存技能
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function SaveActions({ asset, source, caseMode = false }: { asset: AssetView; source?: Skill; caseMode?: boolean }) {
  const { data, save } = useLibrary();
  const published = data?.cases.find((c) => c.result === asset.id);
  const s = source ?? fromAsset(asset);
  const [form, setForm] = useState(false);
  const [share, setShare] = useState(false);
  const clipped = data?.clips.some((c) => c.prompt === s.prompt);
  return (
    <div className="lib-actions" onKeyDown={(e) => e.stopPropagation()}>
      {caseMode ? (
        <button
          className="lib-btn"
          onClick={() =>
            void navigator.clipboard
              .writeText(s.prompt)
              .then(() => toast.success("已复制提示词"))
              .catch(() => toast.error("请展开提示词手动复制"))
          }
        >
          <Copy />
          复制提示词
        </button>
      ) : (
        asset.mine && (
          <button className="lib-btn" onClick={() => setShare(true)}>
            <Send />
            {published ? "管理案例" : "分享为案例"}
          </button>
        )
      )}
      <button
        className="lib-btn"
        onClick={() =>
          void save(
            clipped ? { type: "remove", kind: "clips", id: s.prompt } : { type: "clip", clip: { name: s.name, prompt: s.prompt } },
            clipped ? "已取消收藏" : "已收藏到技能库 · 提示词",
          )
        }
      >
        <Bookmark className={clipped ? "fill-current" : ""} />
        {clipped ? "已收藏" : "收藏提示词"}
      </button>
      <button className="lib-btn" onClick={() => setForm(true)}>
        <WandSparkles />
        存为技能
      </button>
      {form && <SkillForm initial={{ ...s, id: "", team: false }} close={() => setForm(false)} />}
      {share && <ShareCaseDialog asset={asset} close={() => setShare(false)} />}
    </div>
  );
}

export function ShareCaseDialog({ asset, close }: { asset: AssetView; close: () => void }) {
  const { data, save } = useLibrary();
  const published = data?.cases.find((c) => c.result === asset.id);
  const s = fromAsset(asset);
  const [name, setName] = useState(published?.name ?? s.name);
  const [prompt, setPrompt] = useState(published?.prompt ?? s.prompt);
  const [link, setLink] = useState(published?.skill ?? "");
  return (
    <Modal title="分享为团队案例" width={500} close={close}>
      <div className="space-y-4 p-5">
        <label className="lib-field">
          案例标题
          <input className="lib-input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="lib-field">
          公开给团队的提示词
          <textarea className="lib-input" rows={5} maxLength={1000} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </label>
        <label className="lib-field">
          关联技能
          <select className="lib-input" value={link} onChange={(e) => setLink(e.target.value)}>
            <option value="">不关联</option>
            {data?.skills
              .filter((x) => x.team)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
          </select>
        </label>
        <p className="lib-muted">分享后参加首页推荐。撤回案例会保留原作品和精选状态。</p>
        <div className="flex justify-end gap-2">
          {published && (
            <button
              className="lib-btn"
              onClick={async () => {
                if (await save({ type: "remove", kind: "cases", id: asset.id }, "已撤回")) close();
              }}
            >
              撤回案例
            </button>
          )}
          <button
            className="lib-btn primary"
            disabled={!name.trim() || !prompt.trim()}
            onClick={async () => {
              if (
                await save({ type: "publish", item: { result: asset.id, name, prompt, skill: link || undefined } }, "已分享到团队案例")
              )
                close();
            }}
          >
            {published ? "保存更新" : "确认分享"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
