import { assetsByIds, speechConfig } from "@feiai/core";
import { eq, getDb, studioLibraries, results, users } from "@feiai/db";
import { apiUser } from "@/lib/session";
import { toAssetView } from "@/lib/view-model";
import { HttpError, route } from "@/lib/http";
import {
  actionSchema,
  emptyBook,
  libraryView,
  references,
  updateBook,
  visibleResults,
  type Books,
  type Notebook,
} from "@/lib/library";

const members = () =>
  getDb().select({ id: users.id, name: users.name, role: users.role }).from(users).where(eq(users.disabled, false));
async function media(me: string, ids: string[]) {
  return (await assetsByIds(ids)).map((a) => toAssetView(a, me));
}

export const GET = route(async () => {
  const { id } = await apiUser();
  const [team, rows] = await Promise.all([members(), getDb().select().from(studioLibraries)]);
  const books = Object.fromEntries(rows.map((r) => [r.userId, r.content])) as Books;
  return Response.json(libraryView(id, team, books, await media(id, visibleResults(id, books))));
});

export const POST = route(async (req: Request) => {
  const { id } = await apiUser();
  const action = actionSchema.parse(await req.json());
  if (action.type === "brandVoice" && !action.remove) {
    const config = await speechConfig();
    if (!config?.voices.includes(action.preset.voice)) throw new HttpError(400, "请选择当前配音渠道已配置的内置音色");
  }
  const [assets, team] = await Promise.all([media(id, references(action)), members()]);
  await getDb().transaction(async (tx) => {
    let books: Books | undefined;
    if (action.type === "note") {
      // 同一版本的协作写入分散在不同成员的记录里，按作品串行校验。
      await tx.select({ id: results.id }).from(results).where(eq(results.id, action.note.result)).for("update");
      const rows = await tx.select().from(studioLibraries);
      books = Object.fromEntries(rows.map((r) => [r.userId, r.content])) as Books;
    }
    await tx.insert(studioLibraries).values({ userId: id, content: emptyBook() }).onConflictDoNothing();
    const own = eq(studioLibraries.userId, id);
    const [row] = await tx.select().from(studioLibraries).where(own).for("update");
    const book = row!.content as Notebook;
    const error = updateBook(book, action, id, assets, team, books);
    if (error) throw new HttpError(400, error);
    await tx.update(studioLibraries).set({ content: book }).where(own);
  });
  return Response.json({ ok: true });
});
