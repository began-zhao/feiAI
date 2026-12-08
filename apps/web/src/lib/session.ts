import "server-only";
import { eq, getDb, users, type User } from "@feiai/db";

/**
 * v0.1 还没有登录系统：所有请求都以 DEFAULT_USER_EMAIL 对应的种子账号执行。
 * 接入登录后，只需要替换这个函数。
 */
export async function getCurrentUser(): Promise<User> {
  const email = process.env.DEFAULT_USER_EMAIL ?? "admin@feiai.local";
  const [user] = await getDb().select().from(users).where(eq(users.email, email));
  if (!user) throw new Error(`找不到用户 ${email}，请先运行 pnpm db:setup 初始化数据库`);
  return user;
}
