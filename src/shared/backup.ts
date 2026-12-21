/**
 * 备份文件滚动清理的纯逻辑（主进程调用，抽到 shared 便于单测）。
 */
/** 自动备份文件名：moolog-YYYYMMDD.db */
export const BACKUP_FILE_RE = /^moolog-\d{8}\.db$/

/**
 * 从目录文件列表中选出应删除的最旧备份：
 * 只认 moolog-YYYYMMDD.db 命名（还原前快照等其它文件不动），
 * 文件名含日期，字典序即时间序；保留最新 keepCount 份。
 */
export function selectExpiredBackups(files: string[], keepCount: number): string[] {
  const backups = files.filter((f) => BACKUP_FILE_RE.test(f)).sort()
  return backups.slice(0, Math.max(0, backups.length - keepCount))
}
