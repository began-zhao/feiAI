import { and, desc, eq, getDb, results, tasks } from "@feiai/db";
import { fileUrl } from "@feiai/core";
import { ImageEditor } from "@/components/edit/image-editor";
import { editorKey } from "@/lib/edit-source";
import { loadEditHistory, loadEditSource, parseEditSource } from "@/lib/edit-views";
import { requireUser } from "@/lib/session";
import { modelViews } from "@/lib/views";

export const metadata = { title: "图片编辑 · feiAI" };

/** 图片编辑。?src=result:ID / upload:ID / product:ID[:cutout]；不带时先选一张图。 */
export default async function EditPage({ searchParams }: { searchParams: Promise<{ src?: string }> }) {
  const user = await requireUser();
  const { src } = await searchParams;
  const ref = parseEditSource(src);
  const source = ref ? await loadEditSource(user.id, ref) : null;
  const [history, models, recent] = await Promise.all([
    source?.kind === "result" ? loadEditHistory(source.id,user.id) : null,
    modelViews(["edit"]),
    source
      ? []
      : getDb()
          .select({ id: results.id, key: results.storageKey, width: results.width, height: results.height })
          .from(results)
          .innerJoin(tasks, eq(tasks.id, results.taskId))
          .where(and(eq(tasks.userId, user.id), eq(results.type, "image")))
          .orderBy(desc(results.createdAt))
          .limit(18),
  ]);
  return (
    <ImageEditor
      key={editorKey(source, history, src)}
      source={source}
      missing={!!src && !source}
      history={history}
      models={models}
      recent={recent.flatMap((r) => (r.key ? [{ id: r.id, url: fileUrl(r.key)!, width: r.width ?? 0, height: r.height ?? 0 }] : []))}
    />
  );
}
