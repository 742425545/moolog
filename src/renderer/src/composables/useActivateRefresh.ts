/**
 * keep-alive 缓存的页面回到前台时触发刷新；跳过首次挂载后紧随的那次 onActivated
 * （首帧数据已由 onMounted 加载，再刷一次是重复请求）。
 * 不在 keep-alive 内的组件不会触发 onActivated，调用本函数等于空操作。
 */
import { onActivated } from 'vue'

export function useActivateRefresh(refresh: () => void): void {
  let first = true
  onActivated(() => {
    if (first) {
      first = false
      return
    }
    refresh()
  })
}
