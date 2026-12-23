/**
 * 备份相关纯逻辑（主进程调用，抽到 shared 便于单测）。
 */
/** 自动备份文件名：moolog-YYYYMMDD.db */
export const BACKUP_FILE_RE = /^moolog-\d{8}\.db$/
/** 还原前防呆快照文件名：moolog-before-restore-YYYYMMDD-HHmmss.db */
export const SNAPSHOT_FILE_RE = /^moolog-before-restore-\d{8}-\d{6}\.db$/
/** 还原前快照最多保留份数（超出删最旧；不参与每日滚动清理） */
export const SNAPSHOT_KEEP = 3

/**
 * 从目录文件列表中选出应删除的最旧自动备份：
 * 只认 moolog-YYYYMMDD.db 命名（还原前快照等其它文件不动），
 * 文件名含日期，字典序即时间序；保留最新 keepCount 份。
 */
export function selectExpiredBackups(files: string[], keepCount: number): string[] {
  const backups = files.filter((f) => BACKUP_FILE_RE.test(f)).sort()
  return backups.slice(0, Math.max(0, backups.length - keepCount))
}

/**
 * 从目录文件列表中选出应删除的最旧「还原前快照」（超出 SNAPSHOT_KEEP 份的部分）。
 * 快照文件名含时间戳，字典序即时间序。
 */
export function selectExpiredSnapshots(files: string[], keepCount = SNAPSHOT_KEEP): string[] {
  const snaps = files.filter((f) => SNAPSHOT_FILE_RE.test(f)).sort()
  return snaps.slice(0, Math.max(0, snaps.length - keepCount))
}

/** 备份文件分类（列表展示用）：auto / snapshot / manual */
export function classifyBackupFile(name: string): 'auto' | 'snapshot' | 'manual' {
  if (BACKUP_FILE_RE.test(name)) return 'auto'
  if (SNAPSHOT_FILE_RE.test(name)) return 'snapshot'
  return 'manual'
}
