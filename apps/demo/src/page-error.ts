/** 页面数据加载失败（status 是接口返回的状态码，0 表示网络错误）。 */
export class PageError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
