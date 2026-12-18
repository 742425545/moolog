/**
 * 渲染进程工具函数。
 */

/**
 * Vue 响应式对象（Proxy）无法跨 Electron IPC 克隆（报 "An object could not be cloned"），
 * 传给 window.moolog.* 前先转成纯对象。
 */
export function toPlain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}
