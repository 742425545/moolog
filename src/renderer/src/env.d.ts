/**
 * 渲染进程侧 window.moolog 类型声明：直接引用 shared/api.ts 的契约
 * （preload 用 satisfies 校验实现，三处共用一份类型，不会再漂移）。
 */
import type { MoologApi } from '@shared/api'

declare global {
  interface Window {
    moolog: MoologApi
  }
}

export {}
