# feiAI

面向电商团队**内部使用**的开源 AI 创作平台：围绕商品（SKU）生成白底图、场景图，后续扩展到模特图、商品视频、排版、批量生产和节点画布。

- 以商品为中心：先选商品，再选场景模板，提示词由模板和商品卖点自动拼好，运营不需要会写提示词
- 接第三方模型 API，供应商可插拔；不填任何 Key 也能用内置的 Mock 供应商完整体验
- 所有生成都是异步任务，提交前显示预计消耗，失败自动退回额度
- 深色 / 浅色两套主题（Graphite Studio 设计规范）

> **v0.1 状态**：骨架版本，可以跑通「商品库 → 工作台生成 → 结果流 → 任务中心」。还没有登录系统，详见下方「安全说明」。

## 快速开始

需要 Node.js 22+（推荐 24）、pnpm、Docker（用来跑 Postgres）。

```bash
cp .env.example .env          # 按需修改，不改也能用 Mock 跑起来
docker compose up -d          # 启动 Postgres
pnpm install
pnpm db:setup                 # 建表 + 初始化管理员账号、模板、示例商品
pnpm dev                      # 同时启动 Web（http://127.0.0.1:3000）和 Worker
```

打开工作台，选一个示例商品和场景模板，点「生成」。默认模型是 Mock，会在几秒后返回示意图。
在描述里写「审核测试」可以体验内容审核失败、额度自动退回的流程。

### 接入真实模型

在 `.env` 里填上 `ARK_API_KEY`（火山引擎方舟），重启后模型下拉框里会出现 Seedream。
没填 Key 的供应商不会出现在界面里。

> 方舟适配器按公开文档编写，尚未用真实 Key 做端到端验证；如果字段有出入，只需修改 `packages/core/src/providers/volcengine.ts`。

## 架构

```
apps/
  web/       Next.js（App Router）+ Tailwind v4：页面和 API
  worker/    任务执行进程：领取任务 → 调用供应商 → 轮询 → 保存结果
packages/
  core/      供应商接口与实现、任务队列、额度账本、提示词拼装、文件存储
  db/        Drizzle ORM 表结构、迁移、种子数据
```

- **只依赖 Postgres**：任务队列直接用 Postgres 实现（`FOR UPDATE SKIP LOCKED`），不需要 Redis。Worker 可以起多个实例，不会重复执行同一个任务；Worker 崩溃后，任务会在锁超时（5 分钟）后被重新领取。
- **额度账本**：提交时预扣（`reserve`），失败全额退回（`refund`）。每次额度变动都写入 `credit_ledger`，用户余额等于账本之和。
- **错误分级**：内容审核、Key 无效、参数错误直接失败；限流和供应商异常自动重试，最多 3 次，按指数退避。
- **文件存储**：v0.1 存在本机目录（`STORAGE_DIR`），通过 `/api/files/*` 读取。S3 兼容存储在后续版本加入。

### 新增一个模型供应商

1. 在 `packages/core/src/providers/` 下新建文件，实现 `ImageProvider` 接口：
   - 同步接口：`submit` 直接返回 `{ kind: "done", files }`
   - 异步接口：`submit` 返回 `{ kind: "pending", providerTaskId }`，再实现 `poll`
   - 出错时抛出 `ProviderError`，并选对错误码，决定是否重试
2. 把它加到 `providers/registry.ts` 的 `ALL` 数组里
3. 在 `.env.example` 里补上需要的配置项

## 常用命令

| 命令 | 作用 |
|---|---|
| `pnpm dev` | 启动 Web 和 Worker（开发模式） |
| `pnpm db:setup` | 执行迁移并写入种子数据（可重复执行） |
| `pnpm db:generate` | 修改 `packages/db/src/schema.ts` 后生成新的迁移文件 |
| `pnpm typecheck` | 全仓库类型检查 |
| `pnpm build` | 构建 Web 生产版本 |

## 安全说明

- **v0.1 没有登录系统**：所有请求都以 `.env` 中 `DEFAULT_USER_EMAIL` 对应的账号执行。Web 默认只监听 `127.0.0.1`。在接入登录之前，**不要把服务暴露到公网或不受信任的网络**。
- 上传只接受 PNG / JPG / WebP，不接受 SVG。存储文件的响应带有严格的 CSP 和 `nosniff` 头。
- 本项目定位为企业内部工具。如果你把它部署成面向公众的服务，需要自行完成当地法规要求的备案、内容审核和 AI 生成内容标识等义务。

## 路线图

- **v0.1**（当前）：商品库、工作台（白底图 / 场景图 / 自由生成）、异步任务、额度账本、Mock 与方舟供应商、深浅主题
- **v0.2**：登录与成员管理、批量生产与结果审核矩阵、作品库与多平台尺寸导出、管理后台与成本看板、S3 存储、生成图写入 AI 隐式标识
- **v0.3**：节点画布（打组保存为工作流）、排版编辑器（文字图层绑定商品数据）、图生视频、演示模式静态站
