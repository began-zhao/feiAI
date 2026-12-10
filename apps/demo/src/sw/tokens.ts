/**
 * 演示站的 API Token：可以新建、吊销，和真实站点的「API 与 MCP」页面一样，但演示站没有开放接口，Token 不能真的调用。
 * 对应 packages/core/src/api-tokens.ts。
 */
import { AppError } from "@feiai/core/task-spec";
import type { AdminApiTokenView, ApiTokenView } from "@/lib/types";
import { HttpError } from "./http";
import { me } from "./sim";
import type { DemoState } from "./store";

export interface DemoToken {
  id: string;
  userId: string;
  name: string;
  prefix: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
}

const MAX_ACTIVE = 10;

function status(t: DemoToken): ApiTokenView["status"] {
  if (t.revokedAt) return "revoked";
  if (t.expiresAt && new Date(t.expiresAt).getTime() <= Date.now()) return "expired";
  return "active";
}

const view = (t: DemoToken): ApiTokenView => ({
  id: t.id,
  name: t.name,
  prefix: t.prefix,
  status: status(t),
  createdAt: t.createdAt,
  lastUsedAt: null,
  expiresAt: t.expiresAt,
  revokedAt: t.revokedAt,
  tasks: 0,
  credits: 0,
});

const all = (s: DemoState) => (s.tokens ??= []);

export function myTokens(s: DemoState): ApiTokenView[] {
  const uid = me(s).id;
  return all(s)
    .filter((t) => t.userId === uid)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(view);
}

export function adminTokens(s: DemoState): AdminApiTokenView[] {
  const users = new Map(s.data.users.map((u) => [u.id, u]));
  return all(s)
    .map((t) => ({ t, v: view(t) }))
    .sort((a, b) => Number(a.v.status === "revoked") - Number(b.v.status === "revoked") || b.t.createdAt.localeCompare(a.t.createdAt))
    .map(({ t, v }) => {
      const u = users.get(t.userId);
      return { ...v, owner: { id: t.userId, name: u?.name ?? "已删除", email: u?.email ?? "", disabled: u?.disabled ?? false } };
    });
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const b64 = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `feiai_${b64}`;
}

export function createToken(s: DemoState, input: { name: string; expiresInDays: number | null }): { token: string; row: ApiTokenView } {
  const uid = me(s).id;
  if (all(s).filter((t) => t.userId === uid && status(t) === "active").length >= MAX_ACTIVE) {
    throw new AppError("conflict", `最多同时有 ${MAX_ACTIVE} 个有效的 Token，先吊销不用的`);
  }
  const token = randomToken();
  const row: DemoToken = {
    id: crypto.randomUUID(),
    userId: uid,
    name: input.name.trim(),
    prefix: token.slice(0, 10),
    createdAt: new Date().toISOString(),
    expiresAt: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86_400_000).toISOString() : null,
    revokedAt: null,
  };
  all(s).push(row);
  return { token, row: view(row) };
}

export function revokeToken(s: DemoState, id: string): void {
  const actor = me(s);
  const t = all(s).find((x) => x.id === id);
  if (!t || (t.userId !== actor.id && actor.role !== "admin")) throw new HttpError(404, "Token 不存在");
  t.revokedAt ??= new Date().toISOString();
}
