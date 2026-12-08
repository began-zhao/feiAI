import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fromRoot, loadRootEnv } from "@feiai/db";

export interface StoredFile {
  data: Buffer;
  mime: string;
}

export interface Storage {
  put(key: string, data: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<StoredFile | null>;
}

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
};

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "video/mp4": "mp4",
};

export function extForMime(mime: string): string {
  return EXT_BY_MIME[mime] ?? "bin";
}

/** 用户上传允许的图片格式。不接受 SVG：它可以内嵌脚本。 */
const UPLOAD_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

export function isAllowedUploadMime(mime: string): boolean {
  return UPLOAD_MIMES.has(mime);
}

/** key 只允许字母数字和 / _ - .，不允许 ..，防止路径穿越。 */
export function assertSafeKey(key: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9/_.-]*$/.test(key) || key.includes("..") || key.includes("//")) {
    throw new Error(`非法的存储 key：${key}`);
  }
}

class LocalStorage implements Storage {
  constructor(private readonly baseDir: string) {}

  async put(key: string, data: Buffer): Promise<void> {
    assertSafeKey(key);
    const file = join(this.baseDir, key);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, data);
  }

  async get(key: string): Promise<StoredFile | null> {
    assertSafeKey(key);
    try {
      const data = await readFile(join(this.baseDir, key));
      return { data, mime: mimeForKey(key) };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }
}

function mimeForKey(key: string): string {
  return MIME_BY_EXT[extname(key).toLowerCase()] ?? "application/octet-stream";
}

/**
 * S3 兼容存储：AWS S3、MinIO、阿里云 OSS、腾讯云 COS、Cloudflare R2 等。
 * 文件仍然通过 /api/files 读取（需要登录），桶本身不需要也不应该公开。
 */
class S3Storage implements Storage {
  private client: Promise<import("@aws-sdk/client-s3").S3Client>;

  constructor(
    private readonly bucket: string,
    private readonly prefix: string,
    config: { endpoint?: string; region: string; forcePathStyle: boolean; accessKeyId: string; secretAccessKey: string },
  ) {
    // 按需加载 SDK，用本地存储时不引入
    this.client = import("@aws-sdk/client-s3").then(
      ({ S3Client }) =>
        new S3Client({
          endpoint: config.endpoint,
          region: config.region,
          forcePathStyle: config.forcePathStyle,
          credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
        }),
    );
  }

  async put(key: string, data: Buffer, mime: string): Promise<void> {
    assertSafeKey(key);
    const { PutObjectCommand } = await import("@aws-sdk/client-s3");
    await (await this.client).send(
      new PutObjectCommand({ Bucket: this.bucket, Key: this.prefix + key, Body: data, ContentType: mime }),
    );
  }

  async get(key: string): Promise<StoredFile | null> {
    assertSafeKey(key);
    const { GetObjectCommand } = await import("@aws-sdk/client-s3");
    try {
      const res = await (await this.client).send(new GetObjectCommand({ Bucket: this.bucket, Key: this.prefix + key }));
      const data = Buffer.from(await res.Body!.transformToByteArray());
      return { data, mime: res.ContentType || mimeForKey(key) };
    } catch (err) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404) return null;
      throw err;
    }
  }
}

function required(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`STORAGE_DRIVER=s3 时需要配置 ${name}`);
  return v;
}

/** 本地目录存储。迁移脚本也用它读取旧文件。 */
export function createLocalStorage(dir = process.env.STORAGE_DIR ?? "./data/storage"): Storage {
  loadRootEnv();
  return new LocalStorage(fromRoot(dir));
}

let instance: Storage | undefined;

export function getStorage(): Storage {
  if (!instance) {
    loadRootEnv();
    const driver = process.env.STORAGE_DRIVER ?? "local";
    if (driver === "local") {
      instance = createLocalStorage();
    } else if (driver === "s3") {
      const prefix = (process.env.S3_PREFIX ?? "").replace(/^\/+|\/+$/g, "");
      instance = new S3Storage(required("S3_BUCKET"), prefix ? `${prefix}/` : "", {
        endpoint: process.env.S3_ENDPOINT?.trim() || undefined,
        region: process.env.S3_REGION?.trim() || "us-east-1",
        forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true",
        accessKeyId: required("S3_ACCESS_KEY_ID"),
        secretAccessKey: required("S3_SECRET_ACCESS_KEY"),
      });
    } else {
      throw new Error(`不支持的存储驱动：${driver}（可选 local、s3）`);
    }
  }
  return instance;
}

/** 浏览器访问存储文件的地址，由 web 的 /api/files 路由提供。 */
export function fileUrl(key: string | null | undefined): string | null {
  return key ? `/api/files/${key}` : null;
}
