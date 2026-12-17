/**
 * 渲染进程侧 window.moolog 类型声明。
 * 注意：形状须与 src/preload/index.ts 暴露的 API 保持一致（preload 与 renderer
 * 分属不同 tsconfig，无法直接互相引用类型）。
 */
import type {
  AiGenerateRequest,
  AiSettings,
  AiStreamEvent,
  AppearanceSettings,
  PromptSettings,
  Report,
  ReportListQuery,
  ReportSaveRequest
} from '@shared/types'

interface MoologApi {
  report: {
    list(q: ReportListQuery): Promise<{ total: number; items: Report[] }>
    get(id: number): Promise<Report | null>
    save(req: ReportSaveRequest): Promise<Report>
    remove(id: number): Promise<boolean>
    overtimeStats(yearMonth: string): Promise<{ count: number; total: number; workday: number; weekendHoliday: number }>
  }
  settings: {
    getAi(): Promise<AiSettings>
    saveAi(v: AiSettings): Promise<void>
    getAppearance(): Promise<AppearanceSettings>
    saveAppearance(v: AppearanceSettings): Promise<void>
    getPrompt(): Promise<PromptSettings>
    savePrompt(v: PromptSettings): Promise<void>
    testAi(v: AiSettings): Promise<{ ok: boolean; message: string }>
    dataPath(): Promise<string>
  }
  ai: {
    generate(req: AiGenerateRequest): Promise<string>
    cancel(requestId: string): Promise<void>
    onStream(listener: (event: AiStreamEvent) => void): () => void
  }
  exportWord(reportId: number): Promise<{ ok: boolean; message: string }>
}

declare global {
  interface Window {
    moolog: MoologApi
  }
}

export {}
