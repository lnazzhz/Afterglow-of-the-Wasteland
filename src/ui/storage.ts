/**
 * 浏览器存储适配器。
 *
 * UI 层不得直接访问 localStorage（02-技术架构 的规定）：所有读写都从这里的
 * 接口走。将来换成 IndexedDB 或别的什么，只改这一个文件。
 */

export interface StorageDriver {
  read(key: string): string | null
  write(key: string, value: string): void
  remove(key: string): void
}

export const SAVE_KEY = 'afterglow-save-v1'
export const ARCHIVE_KEY = 'afterglow-archive-v1'
export const SETTINGS_KEY = 'afterglow-settings-v1'

class LocalStorageDriver implements StorageDriver {
  read(key: string): string | null {
    try {
      return window.localStorage.getItem(key)
    } catch {
      return null
    }
  }
  write(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      // 存储被禁用或满了：游戏继续运行，只是这次没存上
    }
  }
  remove(key: string): void {
    try {
      window.localStorage.removeItem(key)
    } catch {
      // 同上
    }
  }
}

let driver: StorageDriver = new LocalStorageDriver()

/** 换一个存储后端。测试和无浏览器环境用 */
export function useStorage(next: StorageDriver): void {
  driver = next
}

export function readStored(key: string): string | null {
  return driver.read(key)
}

export function writeStored(key: string, value: string): void {
  driver.write(key, value)
}

export function removeStored(key: string): void {
  driver.remove(key)
}
