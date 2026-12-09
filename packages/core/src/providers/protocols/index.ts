import type { Protocol } from "../types";
import { arkProtocol } from "./ark";
import { dashscopeProtocol } from "./dashscope";
import { openaiChatImageProtocol, openaiImagesProtocol } from "./openai";

export const PROTOCOLS: Record<Protocol["id"], Protocol> = {
  ark: arkProtocol,
  "openai-images": openaiImagesProtocol,
  "openai-chat-image": openaiChatImageProtocol,
  dashscope: dashscopeProtocol,
};
