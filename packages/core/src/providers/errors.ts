export type ProviderErrorCode =
  /** 提示词或图片没通过供应商的内容审核。不重试，直接失败并退额度。 */
  | "content_policy"
  /** Key 无效或没有权限。不重试。 */
  | "auth"
  /** 参数不被接受。不重试。 */
  | "invalid_request"
  /** 被限流。稍后重试。 */
  | "rate_limited"
  /** 供应商服务异常或网络问题。稍后重试。 */
  | "upstream";

const RETRYABLE: ReadonlySet<ProviderErrorCode> = new Set(["rate_limited", "upstream"]);

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  constructor(code: ProviderErrorCode, message: string) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
  }
  get retryable(): boolean {
    return RETRYABLE.has(this.code);
  }
}

/** 面向用户的错误说明。 */
export function describeErrorCode(code: string | null | undefined): string {
  switch (code) {
    case "media":
      return "成片合成失败";
    case "content_policy":
      return "未通过内容审核";
    case "auth":
      return "供应商 Key 无效";
    case "invalid_request":
      return "参数不被供应商接受";
    case "rate_limited":
      return "供应商限流";
    case "upstream":
      return "供应商服务异常";
    case "upstream_failed":
      return "上游节点没有生成成功";
    default:
      return "生成失败";
  }
}
