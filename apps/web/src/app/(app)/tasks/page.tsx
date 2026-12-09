import { listTasks } from "@feiai/core";
import { TasksScreen } from "@/components/tasks/tasks-screen";
import { requireUser } from "@/lib/session";
import { toTaskView } from "@/lib/views";

export default async function TasksPage() {
  const user = await requireUser();
  const tasks = await listTasks(user.id, 100, { includeAll: true });
  return <TasksScreen tasks={tasks.map(toTaskView)} />;
}
