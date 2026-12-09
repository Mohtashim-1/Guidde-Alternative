// Screen/webcam video chunks in IndexedDB (shared by the recorder page, review page and
// service worker, which all run on the extension's origin). Chunks are written every second,
// so a crash or closed window loses at most the last second.

const DB = "guide-recorder";
const CHUNKS = "chunks";
const META = "meta";

export type Stream = "screen" | "camera";
export interface VideoMeta {
  hasScreen: boolean;
  hasCamera: boolean;
  hasAudio: boolean;
  mimeType: string;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore(CHUNKS, { autoIncrement: true }).createIndex("stream", "stream");
      db.createObjectStore(META);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(stores, mode);
        const req = fn(t);
        t.oncomplete = () => {
          db.close();
          resolve(req ? req.result : undefined);
        };
        t.onerror = () => {
          db.close();
          reject(t.error);
        };
      }),
  );
}

export const clearVideo = () =>
  tx([CHUNKS, META], "readwrite", (t) => {
    t.objectStore(CHUNKS).clear();
    t.objectStore(META).clear();
  });

export const addChunk = (stream: Stream, data: Blob) =>
  tx([CHUNKS], "readwrite", (t) => t.objectStore(CHUNKS).add({ stream, data }));

export const saveMeta = (meta: VideoMeta) => tx([META], "readwrite", (t) => t.objectStore(META).put(meta, "meta"));

export async function getMeta(): Promise<VideoMeta | null> {
  return ((await tx<VideoMeta>([META], "readonly", (t) => t.objectStore(META).get("meta"))) as VideoMeta | undefined) ?? null;
}

/** All chunks of one stream, in order, as one WebM blob (null if nothing was recorded). */
export async function getVideo(stream: Stream): Promise<Blob | null> {
  const rows = (await tx<{ stream: Stream; data: Blob }[]>([CHUNKS], "readonly", (t) =>
    t.objectStore(CHUNKS).index("stream").getAll(stream),
  )) as { data: Blob }[] | undefined;
  if (!rows?.length) return null;
  const blob = new Blob(
    rows.map((r) => r.data),
    { type: "video/webm" },
  );
  return blob.size ? blob : null;
}
