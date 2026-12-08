import "server-only";
import { SESSION_COOKIE, validateSession } from "@feiai/core";
import type { User } from "@feiai/db";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { HttpError } from "./http";

/** 同一次请求内只查一次数据库。 */
export const getSessionUser = cache(async (): Promise<User | null> => {
  return validateSession((await cookies()).get(SESSION_COOKIE)?.value);
});

export async function getSessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

/** 页面用：未登录跳转到登录页。 */
export async function requireUser(): Promise<User> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return user;
}

export async function requireAdmin(): Promise<User> {
  const user = await requireUser();
  if (user.role !== "admin") redirect("/studio");
  return user;
}

/** API 用：未登录返回 401，由 handleError 转成响应。 */
export async function apiUser(): Promise<User> {
  const user = await getSessionUser();
  if (!user) throw new HttpError(401, "请先登录");
  return user;
}

export async function apiAdmin(): Promise<User> {
  const user = await apiUser();
  if (user.role !== "admin") throw new HttpError(403, "需要管理员权限");
  return user;
}
