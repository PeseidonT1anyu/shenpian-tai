import type { Note } from "../types";

export type VideoIdentity = { name: string; size: number; lastModified: number };

export type SavedDesk = {
  version: 1;
  app: "shenpian-tai";
  video: VideoIdentity;
  notes: Note[];
  selectedId: string | null;
  inFrame: number | null;
  outFrame: number | null;
  savedAt: number;
};

const DB = "shenpian-tai";
const STORE = "projects";

export function exactKey(video: VideoIdentity): string {
  return `${video.name}::${video.size}::${video.lastModified}`;
}

export function looseKey(video: VideoIdentity): string {
  return `${video.name}::${video.size}`;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("无法打开本地数据库"));
  });
}

function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const store = tx.objectStore(STORE);
        let result: T | undefined;
        try {
          const request = fn(store);
          if (request) request.onsuccess = () => {
            result = request.result;
          };
        } catch (error) {
          db.close();
          reject(error);
          return;
        }
        tx.oncomplete = () => {
          db.close();
          resolve(result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error("本地数据库读写失败"));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error("本地数据库事务中断"));
        };
      }),
  );
}

export function loadSaved(video: VideoIdentity): Promise<SavedDesk | null> {
  return run<SavedDesk | undefined>("readonly", (store) => store.get(exactKey(video))).then((exact) => {
    if (exact?.version === 1) return exact;
    return run<SavedDesk | undefined>("readonly", (store) => store.get(looseKey(video))).then((loose) =>
      loose?.version === 1 ? loose : null,
    );
  });
}

export function saveDesk(desk: SavedDesk): Promise<void> {
  return run("readwrite", (store) => {
    store.put(desk, exactKey(desk.video));
    store.put(desk, looseKey(desk.video));
  }).then(() => undefined);
}

export function projectFromUnknown(value: unknown): SavedDesk | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<SavedDesk>;
  if (record.version !== 1 || !Array.isArray(record.notes) || !record.video || typeof record.video.name !== "string") return null;
  return {
    version: 1,
    app: "shenpian-tai",
    video: {
      name: record.video.name,
      size: Number(record.video.size) || 0,
      lastModified: Number(record.video.lastModified) || 0,
    },
    notes: record.notes as Note[],
    selectedId: record.selectedId ?? null,
    inFrame: record.inFrame ?? null,
    outFrame: record.outFrame ?? null,
    savedAt: Number(record.savedAt) || Date.now(),
  };
}
