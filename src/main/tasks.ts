import { Notification } from 'electron'
import { store } from './store'
import { service } from './service'
import { runDocker } from './exec'
import type { ScheduledTask, ScheduledTaskAction, CleanupTarget } from '../shared/types'

/**
 * 定时任务调度：每 30 秒检查一次到期任务，按间隔重复执行。
 * 动作在应用运行时生效；程序退出不执行补偿，符合桌面工具定位。
 */

let timer: NodeJS.Timeout | null = null

function notify(title: string, body: string): void {
  try {
    if (Notification.isSupported()) new Notification({ title, body, silent: false }).show()
  } catch {
    // 通知不可用时静默降级，不影响任务执行
  }
}

async function executeAction(task: ScheduledTask): Promise<boolean> {
  try {
    const action: ScheduledTaskAction = task.action
    if (action === 'cleanup') {
      const targets = (task.payload || 'images,containers,networks,volumes,buildCache')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean) as CleanupTarget[]
      const results = await service.runCleanup(targets)
      const failed = results.filter((item) => !item.ok)
      if (failed.length) throw new Error(failed.map((item) => item.name).join('、'))
      notify('定时清理完成', `${task.name}：已清理 ${results.length} 类资源`)
    } else if (action === 'scan') {
      const image = task.payload.trim()
      if (!image) throw new Error('未指定扫描镜像')
      const jobId = `task-scan-${Date.now()}`
      await service.scanImage(jobId, image, '')
      notify('定时扫描已提交', `${task.name}：${image}`)
    } else if (action === 'containerAction') {
      const [id, actionName] = task.payload.split('|').map((item) => item.trim())
      if (!id || !actionName) throw new Error('格式应为 容器ID|start|stop|restart')
      await runDocker([actionName, id])
      notify('定时容器操作完成', `${task.name}：${actionName} ${id.slice(0, 12)}`)
    } else if (action === 'notice') {
      notify(task.name, task.payload || '定时任务提醒')
    } else {
      throw new Error(`未知动作类型：${action}`)
    }
    return true
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    notify(`${task.name} 失败`, message.slice(0, 160))
    return false
  }
}

async function tick(): Promise<void> {
  const now = Date.now()
  try {
    const backup = store.runAutoBackupIfDue()
    if (backup) notify('自动备份完成', `${backup.fileName} · ${backup.sections.length} 项内容`)
  } catch (error) {
    notify('自动备份失败', error instanceof Error ? error.message.slice(0, 160) : String(error))
  }
  for (const task of store.listTasks()) {
    if (!task.enabled) continue
    const intervalMs = Math.max(1, Number(task.intervalMinutes) || 60) * 60 * 1000
    const last = task.lastRunAt ? new Date(task.lastRunAt).getTime() : 0
    if (now - last < intervalMs) continue
    const ok = await executeAction(task)
    store.updateTaskRun(task.id, ok)
  }
}

export function startScheduler(): void {
  if (timer) return
  timer = setInterval(() => void tick(), 30 * 1000)
  timer.unref?.()
}

export function stopScheduler(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}

/** 立即执行指定任务，返回是否成功 */
export async function runTaskNow(id: string): Promise<boolean> {
  const task = store.listTasks().find((item) => item.id === id)
  if (!task) throw new Error('任务不存在')
  const ok = await executeAction(task)
  store.updateTaskRun(id, ok)
  return ok
}
