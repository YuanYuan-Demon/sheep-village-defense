import { validate, fresh } from './rules'
import type { Save } from './rules'

// Compatibility versions, not the Git commit ID. Bump when rules or engine semantics
// change incompatibly, and implement an explicit migration before accepting older saves.
const schemaVersion = 1
const rulesVersion = 'baro-prototype-1'
const engineVersion = 'planner-compat-1'
const key = 'm1-v1'
type Stored = { schemaVersion: number; rulesVersion: string; engineVersion: string; revision: number; state: Save }

let db: IDBDatabase | undefined
let revision = 0
let queue: Promise<void> = Promise.resolve()
let conflict = false
export class SaveConflict extends Error {}

function decode(value: unknown): { state: Save; revision: number } {
  if (value === undefined) return { state: fresh(), revision: 0 }
  // Legacy prototype records were written as bare Save objects.
  if (validate(value)) return { state: value, revision: 0 }
  if (!value || typeof value !== 'object') throw Error('存档无效')
  const row = value as Partial<Stored>
  if (row.schemaVersion !== schemaVersion || row.rulesVersion !== rulesVersion ||
      row.engineVersion !== engineVersion || typeof row.revision !== 'number' ||
      !Number.isSafeInteger(row.revision) || row.revision < 1 || !validate(row.state))
    throw Error('存档无效或版本不兼容')
  return { state: row.state, revision: row.revision }
}

export async function restore() {
  try {
    db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('baro-local', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('progress')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
      request.onblocked = () => reject(new Error('存档被占用'))
    })
    db.onversionchange = () => { db?.close(); db = undefined }
    const request = db.transaction('progress').objectStore('progress').get(key)
    const row = await new Promise<ReturnType<typeof decode>>((resolve, reject) => {
      request.onsuccess = () => { try { resolve(decode(request.result)) } catch (e) { reject(e) } }
      request.onerror = () => reject(request.error)
    })
    revision = row.revision
    return row.state
  } catch (e) {
    db?.close()
    db = undefined
    throw e
  }
}

function write(state: Save): Promise<void> {
  if (conflict) return Promise.reject(new SaveConflict('其他页面已保存，请重新加载'))
  if (!db) return Promise.reject(Error('存档不可用'))
  return new Promise((resolve, reject) => {
    const tx = db!.transaction('progress', 'readwrite')
    const store = tx.objectStore('progress')
    const request = store.get(key)
    let failure: unknown
    const next = revision + 1
    request.onsuccess = () => {
      try {
        if (decode(request.result).revision !== revision) {
          conflict = true
          throw new SaveConflict('其他页面已保存，请重新加载')
        }
        store.put({ schemaVersion, rulesVersion, engineVersion, revision: next, state } satisfies Stored, key)
      } catch (e) {
        failure = e
        tx.abort()
      }
    }
    tx.oncomplete = () => { revision = next; resolve() }
    tx.onabort = () => reject(failure ?? tx.error ?? Error('存档事务中断'))
  })
}

export function persist(state: Save) {
  if (!validate(state)) return Promise.reject(Error('存档无效'))
  const snapshot = structuredClone(state)
  // Serialize same-tab writes and keep the revision check inside the write transaction.
  const operation = queue.then(() => write(snapshot))
  queue = operation.catch(() => {})
  return operation
}
