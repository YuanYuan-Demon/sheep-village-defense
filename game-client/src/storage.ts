import { validate, fresh } from './rules'
import type { Save } from './rules'

let db: IDBDatabase | undefined
export async function restore() {
  db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('baro-local', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('progress')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('存档被占用'))
  })
  const request = db.transaction('progress').objectStore('progress').get('m1-v1')
  return new Promise<Save>((resolve, reject) => {
    request.onsuccess = () => {
      try {
        if (request.result === undefined) return resolve(fresh())
        if (!validate(request.result)) throw Error('存档无效')
        resolve(request.result)
      } catch (e) {
        db = undefined
        reject(e)
      }
    }
    request.onerror = () => reject(request.error)
  })
}

export async function persist(state: Save) {
  if (!db) throw Error('存档不可用')
  const tx = db.transaction('progress', 'readwrite')
  tx.objectStore('progress').put(state, 'm1-v1')
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}
