/**
 * 集成测试的环境变量。全局准备（global-setup）和每个测试进程（setup）都先调用它，
 * 保证不会读到根目录 .env 里的正式配置（数据库、S3、真实模型渠道）。
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      "集成测试需要一个专用的 Postgres 数据库，请设置 TEST_DATABASE_URL，例如：\n" +
        "  TEST_DATABASE_URL=postgres://feiai:feiai@localhost:5432/feiai_test pnpm test:int\n" +
        "数据库不存在时会自动创建；每次运行都会清空它。",
    );
  }
  const name = decodeURIComponent(new URL(url).pathname.slice(1));
  // 每次运行都会清空整个库，库名不带 test 时拒绝执行，防止误连正式数据库
  if (!/test/i.test(name)) throw new Error(`TEST_DATABASE_URL 的库名必须包含 test（现在是 ${name}），测试会清空这个库`);
  return url;
}

export function applyTestEnv(): void {
  process.env.DATABASE_URL = testDatabaseUrl();
  process.env.DB_POOL_SIZE = "5";
  process.env.STORAGE_DRIVER = "local";
  process.env.STORAGE_DIR ??= mkdtempSync(join(tmpdir(), "feiai-test-"));
  process.env.MOCK_PROVIDER = "on";
  process.env.MOCK_DELAY_MS = "0";
  process.env.FEIAI_SECRET = "integration-test-secret-0123456789";
  process.env.AIGC_PRODUCER = "feiAI 测试";
  // 自动抠图用测试引擎（按背景色区分前景，不下载模型）
  process.env.CUTOUT_MODEL = "mock";
  // .env 里配置的方舟渠道不能在测试里生效。设成空字符串而不是删除：读取 .env 时不会覆盖已有的变量
  process.env.ARK_API_KEY = "";
}
