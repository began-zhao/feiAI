import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/vision/route";
import { apiUser } from "@/lib/session";
import { seed } from "../../../../packages/core/test/integration/helpers";

vi.mock("@/lib/session", () => ({ apiUser: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("视觉理解仅在确认当前模型和报价后提交采样图，失败后可重试", async () => {
  vi.mocked(apiUser).mockResolvedValue((await seed()).member);
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  vi.stubEnv("VISION_CHAT_URL", "https://example.invalid/v1/chat/completions");
  vi.stubEnv("VISION_API_KEY", "test-only");
  vi.stubEnv("VISION_MODEL", "vision-test");
  vi.stubEnv("VISION_PRICE", "");
  const channel = { model: "vision-test", price: "测试报价" };
  const frame = "data:image/jpeg;base64,/9j/2Q==";
  const post = (price = channel.price, frames = [frame]) =>
    POST(new Request("http://localhost/api/vision", { method: "POST", body: JSON.stringify({ ...channel, price, frames }) }));

  expect(await (await GET()).json()).toEqual({ model: null });
  expect((await post()).status).toBe(400);
  vi.stubEnv("VISION_PRICE", channel.price);
  expect(await (await GET()).json()).toEqual(channel);
  expect((await post("旧报价")).status).toBe(409);
  expect((await post(channel.price, Array(9).fill(frame))).status).toBe(400);
  expect(send).not.toHaveBeenCalled();

  send.mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect((await post()).status).toBe(502);
  send.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "  {商品}，自然窗光  " } }] }));
  expect(await (await post(channel.price, [frame, frame])).json()).toEqual({ text: "{商品}，自然窗光" });
  const body = JSON.parse(send.mock.calls[1]![1].body);
  expect(body.model).toBe(channel.model);
  expect(body.messages[0].content.map((c: {type:string}) => c.type)).toEqual(["text", "image_url", "image_url"]);
});
