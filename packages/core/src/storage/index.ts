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
      return { data, mime: MIME_BY_EXT[extname(key).toLowerCase()] ?? "application/octet-stream" };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }
}

let instance: Storage | undefined;

export function getStorage(): Storage {
  if (!instance) {
    loadRootEnv();
    const driver = process.env.STORAGE_DRIVER ?? "local";
    if (driver !== "local") throw new Error(`暂不支持的存储驱动：${driver}（v0.1 只支持 local）`);
    instance = new LocalStorage(fromRoot(process.env.STORAGE_DIR ?? "./data/storage"));
  }
  return instance;
}

/** 浏览器访问存储文件的地址，由 web 的 /api/files 路由提供。 */
export function fileUrl(key: string | null | undefined): string | null {
  return key ? `/api/files/${key}` : null;
}
