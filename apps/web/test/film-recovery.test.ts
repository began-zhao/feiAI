import { afterEach, expect, it, vi } from "vitest";
import { finishAudio, pendingAudio, pendingKey, runAudio } from "@/components/canvas/film/media";

const job = { user: "member", canvas: "summer", target: "audio" };
const input = { role: "配音", model: "voice", voice: "test", text: "香氛", language: "Auto", cost: 1 } as const;

afterEach(() => vi.unstubAllGlobals());

it("恢复记录损坏不影响面板，存储写入失败不提交计费任务", async () => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  const getItem = vi.fn().mockReturnValueOnce("{").mockReturnValueOnce('{"id":"bad"}').mockReturnValue(null);
  vi.stubGlobal("localStorage", { getItem, setItem() { throw Error("quota"); } });
  expect(pendingAudio(job)).toBeNull();
  expect(pendingAudio(job)).toBeNull();
  await expect(runAudio(job, input)).rejects.toThrow("未扣点");
  expect(send).not.toHaveBeenCalled();
});

it("断网后按用户和画布恢复任务，只查询原任务，不再次发起生成", async () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k),
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  const send = vi.fn().mockRejectedValueOnce(Error("offline"));
  vi.stubGlobal("fetch", send);
  await expect(runAudio(job, input)).rejects.toThrow("网络连接失败");
  const { id } = pendingAudio(job)!;
  expect(JSON.parse(send.mock.calls[0]![1].body).requestId).toBe(id);
  expect(pendingAudio({ ...job, user: "other" })).toBeNull();
  expect(pendingAudio({ ...job, canvas: "other" })).toBeNull();
  await expect(runAudio(job, input)).rejects.toThrow("先恢复结果");
  send.mockResolvedValueOnce(Response.json({ tasks: [{ id, status: "succeeded", soundRole: "配音" }] }));
  expect((await runAudio(job)).id).toBe(id);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1]![0]).toBe("/api/tasks?ids=" + id);
  finishAudio(job, id);
  expect(store.has(pendingKey(job))).toBe(false);
});
