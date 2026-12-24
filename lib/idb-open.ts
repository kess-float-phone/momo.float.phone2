// Resilient IndexedDB open.
//
// Several stores open their database at a fixed version constant. The data
// backup/restore engine, however, bumps a database's version whenever it needs to
// create object stores. After restoring into a fresh browser the stored version
// can end up HIGHER than the code's constant, and `indexedDB.open(name, fixed)`
// then fails with "An attempt was made to open a database using a lower version
// than the existing version." — breaking that whole store.
//
// openIndexedDbAtLeast() opens normally at minVersion (so first-time creation and
// real upgrades run the onUpgrade callback), and only if that throws a VersionError
// (the stored DB is already newer) does it reopen without a version, adopting the
// existing schema — whose stores were already created by the restore.

//
// 還有一種壞法：別處不帶版本號開了一個還不存在的庫，留下「有庫、沒有任何倉庫」的空殼。
// 版本已經到了，onUpgrade 不會再跑，之後每次讀寫都失敗；遇到就升一版把倉庫補建回來。

/** 只開已經存在的庫；不存在就回 missing，不留下空殼。 */
export function openExistingIndexedDb(name: string): Promise<{ db: IDBDatabase | null; missing: boolean }> {
  return new Promise((resolve) => {
    let missing = false;
    const request = indexedDB.open(name);
    request.onupgradeneeded = () => {
      missing = true;
      request.transaction?.abort();
    };
    request.onsuccess = () => {
      if (!missing) return resolve({ db: request.result, missing: false });
      request.result.close();
      resolve({ db: null, missing: true });
    };
    request.onerror = (event) => {
      event.preventDefault?.();
      resolve({ db: null, missing });
    };
  });
}

const BLOCKED_WAIT_MS = 4000;

export function openIndexedDbAtLeast(
  name: string,
  minVersion: number,
  onUpgrade: (db: IDBDatabase, oldVersion: number, tx: IDBTransaction | null) => void,
): Promise<IDBDatabase> {
  const openAt = (version?: number, waitWhenBlocked = false): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      let req: IDBOpenDBRequest;
      try {
        req = version ? indexedDB.open(name, version) : indexedDB.open(name);
      } catch (err) {
        reject(err);
        return;
      }
      req.onupgradeneeded = (event) => onUpgrade(req.result, event.oldVersion, req.transaction);
      let gaveUp = false;
      req.onsuccess = () => {
        // 等太久已經回報失敗的，晚到的連線要關掉，不然會反過來擋住別人升級
        if (gaveUp) req.result.close();
        else resolve(req.result);
      };
      req.onerror = () => reject(req.error);
      // 別的連線還沒放手：通常一下子就好，等一會兒再算失敗（這時讀 req.error 會丟錯，要自己給一個）
      if (!waitWhenBlocked) req.onblocked = () => {
        setTimeout(() => {
          if (req.readyState === "done") return;
          gaveUp = true;
          reject(new DOMException("database is blocked by another connection", "AbortError"));
        }, BLOCKED_WAIT_MS);
      };
    });

  // iPhone 從背景回來後，第一次開庫常失敗一次（UnknownError／InvalidStateError），再開就好
  const openWithRetry = async (version?: number): Promise<IDBDatabase> => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await openAt(version);
      } catch (err) {
        const name = err instanceof DOMException ? err.name : "";
        if (attempt >= 2 || (name !== "UnknownError" && name !== "InvalidStateError")) throw err;
        await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
      }
    }
  };

  return openWithRetry(minVersion).catch((err: unknown) => {
    // The stored DB is already at a higher version (e.g. inflated by a restore) —
    // reopen at whatever version exists; its stores are already there.
    if (err instanceof DOMException && err.name === "VersionError") {
      return openAt(undefined);
    }
    throw err;
  }).then((db) => {
    if (db.objectStoreNames.length !== 0) return db;
    // 空殼：升一版補建。別的地方同時在補時會撞到 VersionError，直接用補好的那份。
    const nextVersion = db.version + 1;
    db.close();
    return openAt(nextVersion, true).catch((err: unknown) => {
      if (err instanceof DOMException && err.name === "VersionError") return openAt(undefined);
      throw err;
    });
  });
}
