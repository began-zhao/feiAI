/** 极简 IndexedDB：kv 存演示状态，files 存演示里上传的文件。 */
const DB = "feiai-demo";
let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("kv");
      req.result.createObjectStore("files");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      opening = null;
      reject(req.error);
    };
  });
  return opening;
}

async function run<T>(store: "kv" | "files", mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const kv = {
  get: <T>(key: string) => run<T | undefined>("kv", "readonly", (s) => s.get(key) as IDBRequest<T | undefined>),
  set: (key: string, value: unknown) => run("kv", "readwrite", (s) => s.put(value, key)),
};

export interface StoredBlob {
  data: Blob;
  mime: string;
}

export const files = {
  get: (key: string) => run<StoredBlob | undefined>("files", "readonly", (s) => s.get(key) as IDBRequest<StoredBlob | undefined>),
  put: (key: string, value: StoredBlob) => run("files", "readwrite", (s) => s.put(value, key)),
  clear: () => run("files", "readwrite", (s) => s.clear()),
};
