import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
import { canvases, eq, getDb, mediaWorkers, results, tasks } from "@feiai/db";
import { claimTask, getStorage, processTask, startFilmWorker } from "@feiai/core";
import { defaultData, type Clip } from "@feiai/core/canvas-graph";
import { GET as adminAudio } from "@/app/api/admin/audio/route";
import { apiAdmin, apiUser } from "@/lib/session";
import { GET, POST, DELETE } from "@/app/api/films/route";
import { balance, productImage, seed, taskRow } from "../../../../packages/core/test/integration/helpers";

vi.mock("@/lib/session", () => ({ apiUser: vi.fn(), apiAdmin: vi.fn() }));

async function setup() {
  const { member, admin, p1 } = await seed();
  vi.mocked(apiUser).mockResolvedValue(member);
  const db = getDb();
  const [task] = await db
    .insert(tasks)
    .values({
      tool: "video",
      userId: admin.id,
      provider: "local",
      model: "test",
      status: "succeeded",
      cost: 0,
      input: { count: 1, aspectRatio: "9:16", prompt: "test", productId: p1.id },
    })
    .returning();
  const [image, video, audio] = await db
    .insert(results)
    .values([
      { taskId: task!.id, index: 0, type: "image", storageKey: "film/img.png", mime: "image/png" },
      { taskId: task!.id, index: 1, type: "video", storageKey: "film/src.mp4", mime: "video/mp4", durationMs: 2000 },
      { taskId: task!.id, index: 2, type: "audio", storageKey: "film/line.wav", mime: "audio/wav", durationMs: 1000 },
    ])
    .returning();
  const base: Clip = {
    id: "still",
    name: "主图",
    kind: "画面",
    start: 0,
    length: 1,
    offset: 0,
    gain: 1,
    speed: 1,
    fade: 0,
    loop: false,
    mute: false,
  };
  const clips: Clip[] = [
    { ...base, result: image!.id },
    { ...base, id: "shot", start: 1, offset: 0.1, result: video!.id },
    { ...base, id: "voice", kind: "配音", result: audio!.id, length: 0.7, speed: 1.2 },
    { ...base, id: "bg", kind: "配乐", result: audio!.id, fade: 0.2, gain: 0.4, loop: true, length: 2 },
    { ...base, id: "fx", kind: "音效", result: audio!.id, start: 1.1, length: 0.5 },
    { ...base, id: "sub", kind: "字幕", text: "商品 {test} \\N demo" },
  ];
  const data = { ...defaultData("movie"), clips, keyword: "商品", native: true };
  const [canvas] = await db
    .insert(canvases)
    .values({
      userId: member.id,
      name: "商品展示",
      graph: {
        nodes: [{ id: "movie", type: "movie", position: { x: 0, y: 0 }, data }],
        edges: [],
      },
    })
    .returning();
  const body = { canvas: canvas!.id, node: "movie" };
  const url = "http://localhost/api/films";
  const submit = () => POST(new Request(url, { method: "POST", body: JSON.stringify(body) }));
  const list = async () => (await GET(new Request(url + "?canvas=" + canvas!.id))).json();
  const cancel = (id: string) => DELETE(new Request(url, { method: "DELETE", body: JSON.stringify({ id }) }));
  return { db, member, admin, p1, submit, list, cancel, canvas: canvas! };
}

it("高清合成检查在线状态、任务归属、重复点击、队列隔离、取消和失败重试", async () => {
  const { db, member, admin, submit, list, cancel, canvas } = await setup();
  expect((await submit()).status).toBe(503);
  await db.insert(mediaWorkers).values({ id: crypto.randomUUID() });
  vi.mocked(apiUser).mockResolvedValue(admin);
  expect((await submit()).status).toBe(404);
  vi.mocked(apiUser).mockResolvedValue(member);
  const jobs = await Promise.all([submit(), submit()]);
  const { id } = await jobs[0]!.json();
  expect(id).toBeTruthy();
  expect((await jobs[1]!.json()).id).toBe(id);
  vi.mocked(apiAdmin).mockResolvedValue(admin);
  const stats = async () => (await (await adminAudio()).json()).film;
  expect(await stats()).toEqual({ online: 1, queued: 1, running: 0, failed: 0 });
  expect(await claimTask()).toBeNull();
  const task = await claimTask("film");
  expect(task?.id).toBe(id);
  expect(await stats()).toMatchObject({ queued: 0, running: 1 });
  vi.mocked(apiUser).mockResolvedValue(admin);
  expect((await list()).jobs).toHaveLength(0);
  expect((await cancel(id)).status).toBe(409);
  vi.mocked(apiUser).mockResolvedValue(member);
  expect((await cancel(id)).status).toBe(200);
  await processTask(task!);
  expect((await taskRow(id)).status).toBe("canceled");
  const retry = await (await submit()).json();
  await db
    .update(canvases)
    .set({ graph: { nodes: [], edges: [] } })
    .where(eq(canvases.id, canvas.id));
  await processTask((await claimTask("film"))!);
  expect((await taskRow(retry.id)).status).toBe("failed");
  expect((await taskRow(retry.id)).error).toContain("素材");
  expect(await stats()).toMatchObject({ failed: 1, running: 0 });
  expect(await balance(member.id)).toBe(500);
});

it("识别超限素材，不重复解码或自动重试", async () => {
  const { db, submit } = await setup();
  await db.insert(mediaWorkers).values({ id: crypto.randomUUID() });
  const { id } = await (await submit()).json();
  const get = vi.spyOn(getStorage(), "get").mockResolvedValue({
    data: Buffer.alloc(0),
    mime: "video/mp4",
    range: { start: 0, end: 128 * 1024 * 1024, size: 129 * 1024 * 1024 },
  });
  try {
    await processTask((await claimTask("film"))!);
    expect(get).toHaveBeenCalledWith(expect.any(String), { start: 0, end: 128 * 1024 * 1024 });
    expect(await taskRow(id)).toMatchObject({
      status: "failed",
      attempts: 1,
      errorCode: "invalid",
      error: expect.stringContaining("128 MB"),
    });
  } finally {
    get.mockRestore();
  }
});

it.skipIf(!process.env.FFMPEG_PATH)(
  "真实 FFmpeg 混合图像、视频、原声、三条音轨和字幕并生成高清 MP4 与封面",
  async () => {
    const { member, submit, list, p1, canvas, db } = await setup();
    const movie = canvas.graph.nodes[0]!.data;
    const clips = movie.clips as Clip[];
    // 旧记录将旁白误标为 0.1 秒，实际音频足够长，不能按错误时长截断。
    await db.update(results).set({ durationMs: 100 }).where(eq(results.id, clips[2]!.result!));
    clips[2]!.offset = 0.11;
    clips[0]!.length = 0.5;
    clips[1]!.start = 5;
    clips[1]!.length = 5;
    Object.assign(clips[3]!, { length: 1, fade: 0, fadeOut: 0.8, music: { from: 0.1, to: 0.9, follow: true }, offset: 0.1 });
    clips.push({ ...clips[0]!, id: "closing", start: 10, length: 5 });
    clips.splice(
      1,
      0,
      ...Array.from({ length: 9 }, (_, i) => ({
        ...clips[0]!,
        id: "short-" + i,
        start: (i + 1) / 2,
      })),
    );
    await db.update(canvases).set({ graph: canvas.graph }).where(eq(canvases.id, canvas.id));
    const stop = await startFilmWorker();
    try {
      const store = getStorage();
      await store.put("film/img.png", await productImage("#124589", true), "image/png");
      const sample = async (args: string[]) =>
        (
          await promisify(execFile)(process.env.FFMPEG_PATH!, ["-v", "error", ...args, "pipe:1"], {
            encoding: "buffer",
            windowsHide: true,
          })
        ).stdout;
      await store.put(
        "film/src.mp4",
        await sample([
          "-f",
          "lavfi",
          "-i",
          "color=red:s=180x320:d=2",
          "-f",
          "lavfi",
          "-i",
          "anullsrc=r=48000:cl=stereo",
          "-t",
          "2",
          "-c:v",
          "libx264",
          "-c:a",
          "aac",
          "-movflags",
          "frag_keyframe+empty_moov",
          "-f",
          "mp4",
        ]),
        "video/mp4",
      );
      await store.put(
        "film/line.wav",
        await sample(["-f", "lavfi", "-i", "sine=frequency=450:duration=1", "-f", "wav"]),
        "audio/wav",
      );
      const { id } = await (await submit()).json();
      const claimed = await claimTask("film");
      expect(claimed?.id).toBe(id);
      vi.stubEnv("FFPROBE_PATH", "feiai-missing-probe");
      try {
        await processTask(claimed!);
      } finally {
        vi.unstubAllEnvs();
      }
      const retry = await taskRow(id);
      expect(retry).toMatchObject({ attempts: 1, lockedAt: null, errorCode: "media" });
      expect(await claimTask("film")).toBeNull();
      await db
        .update(tasks)
        .set({ runAfter: new Date(0) })
        .where(eq(tasks.id, id));
      await db
        .update(canvases)
        .set({ graph: { nodes: [], edges: [] } })
        .where(eq(canvases.id, canvas.id));
      await processTask((await claimTask("film"))!, (_, message) => console.warn(message));
      const { jobs } = await list();
      expect(jobs[0]).toMatchObject({ id, status: "succeeded", cost: 0, productId: p1.id });
      const file = jobs[0].results[0];
      expect(file).toMatchObject({ type: "video", width: 1080, height: 1920 });
      expect(file.durationMs).toBeCloseTo(15000, -2);
      expect(jobs[0].filmAttempts).toBe(2);
      expect(file.posterUrl).toMatch(/poster\.jpg$/);
      const output = await store.get(file.url.slice("/api/files/".length));
      expect(output?.data.subarray(4, 8).toString()).toBe("ftyp");
      const { spawnSync } = await import("node:child_process");
      const pcm = spawnSync(
        process.env.FFMPEG_PATH!,
        ["-v", "error", "-i", "pipe:0", "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"],
        { input: output!.data, windowsHide: true },
      );
      expect(pcm.status).toBe(0);
      expect(pcm.stdout.length, pcm.stderr.toString()).toBeGreaterThanOrEqual(239840);
      const power = (second: number) => {
        const start = Math.floor(second * 8000) * 2;
        let total = 0;
        for (let i = start; i < start + 800; i += 2) total += Math.abs(pcm.stdout.readInt16LE(i));
        return total / 400;
      };
      expect(power(13.9)).toBeGreaterThan(100);
      expect(power(14.55)).toBeGreaterThan(power(13.9) * 0.35);
      expect(power(14.55)).toBeLessThan(power(13.9) * 0.75);
      expect(power(14.94)).toBeLessThan(power(13.9) * 0.15);
      const frame = (time: string) => {
        const decoded = spawnSync(
          process.env.FFMPEG_PATH!,
          [
            "-v",
            "error",
            "-i",
            "pipe:0",
            "-ss",
            time,
            "-frames:v",
            "1",
            "-vf",
            "crop=1080:420:0:1340,scale=108:42",
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
            "pipe:1",
          ],
          { input: output!.data, windowsHide: true },
        );
        expect(decoded.status).toBe(0);
        expect(decoded.stdout.length).toBe(108 * 42 * 3);
        return decoded.stdout;
      };
      const subtitle = frame("0.5"),
        plain = frame("2"),
        red = frame("5.04");
      expect(subtitle.filter((v, i) => v - plain[i]! > 50).length).toBeGreaterThan(30);
      expect(frame("4.92")[0]).toBeLessThan(200);
      expect(red[0]).toBeGreaterThan(200);
      expect(red[2]).toBeLessThan(30);
      await db.update(canvases).set({ graph: canvas.graph }).where(eq(canvases.id, canvas.id));
      const next = await (await submit()).json();
      expect((await list()).jobs.map((j: { id: string }) => j.id)).toEqual([next.id, id]);
      expect(await balance(member.id)).toBe(500);
    } finally {
      await stop();
    }
    expect((await list()).online).toBe(false);
  },
  90000,
);
