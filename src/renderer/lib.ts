import { Modal } from 'antd'
import type { AiAnalysisContext, Result } from '../shared/types'

/**
 * antd 5 + React 19 下静态 Modal.confirm 在未挂载独立容器时会静默失败，
 * 因此由 App 上下文注入 modal 实例；注入前回退到静态 API 兜底。
 */
type ConfirmImpl = (
  title: string,
  content: string,
  onConfirm: () => void | Promise<void>
) => void

let confirmImpl: ConfirmImpl | null = null

/** 由 App 上下文注入基于 modal.confirm 的实现，避免静态 Modal 失效 */
export function registerConfirm(impl: ConfirmImpl): void {
  confirmImpl = impl
}

export async function unwrap<T>(promise: Promise<Result<T>>): Promise<T> {
  const result = await promise
  if (!result.ok) throw new Error(result.error || '操作失败')
  return result.data as T
}

export function formatBytes(bytes: number, digits = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** index
  return `${value.toFixed(index === 0 ? 0 : digits)} ${units[index]}`
}

export function formatTime(value: string | number | undefined): string {
  if (!value) return '-'
  if (typeof value === 'number') return new Date(value).toLocaleTimeString('zh-CN', { hour12: false })
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
}

export function newJobId(prefix = 'job'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function confirmDanger(
  title: string,
  content: string,
  onConfirm: () => void | Promise<void>
): void {
  if (confirmImpl) {
    confirmImpl(title, content, onConfirm)
    return
  }
  Modal.confirm({
    title,
    content,
    okText: '确认执行',
    okType: 'danger',
    cancelText: '取消',
    centered: true,
    onOk: async () => {
      await onConfirm()
    }
  })
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * AI 分析入口：向右下角悬浮面板发送事件，携带分析上下文就地弹出。
 */
export function analyzeWithAi(title: string, content: string): void {
  const context: AiAnalysisContext = { title, content }
  // 由右下角悬浮面板就地弹出，保证任意页面都能使用且不打断当前页面
  window.dispatchEvent(new CustomEvent('floating-ai-open', { detail: context }))
}
