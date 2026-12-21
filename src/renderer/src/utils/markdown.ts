/**
 * Markdown → 安全 HTML：marked 解析后经 DOMPurify 净化，供 v-html 渲染。
 * 正文与 AI 流式输出都可能携带 HTML（含第三方模型端点的内容），一律视为不可信输入：
 * 脚本 / 事件属性 / javascript: 链接在此被剥除。
 */
import { marked } from 'marked'
import DOMPurify from 'dompurify'

export function renderMarkdown(md: string): string {
  return DOMPurify.sanitize(marked.parse(md || '_（空）_', { async: false }) as string)
}
