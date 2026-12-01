/** Docker 事件过滤：只把真正改变资源的事件计入列表刷新 */

const REFRESH_CONTAINER_ACTIONS = new Set([
  'create', 'start', 'stop', 'die', 'kill', 'restart', 'pause', 'unpause',
  'destroy', 'rename', 'remove', 'commit', 'oom', 'prune', 'update'
])

/** 健康检查的 exec_create / exec_start / exec_die、health_status 等不代表列表变化 */
export function shouldRefreshContainers(action: string): boolean {
  const base = action.split(':')[0].toLowerCase()
  if (base.startsWith('exec_') || base.startsWith('health_')) return false
  return REFRESH_CONTAINER_ACTIONS.has(base)
}

/** 把一条 docker events JSON 映射为需要刷新的页面作用域 */
export function eventRefreshScopes(payload: Record<string, unknown>): string[] {
  const type = String(payload.Type ?? '').toLowerCase()
  const action = String(payload.Action ?? '').toLowerCase()
  if (type === 'container') {
    return shouldRefreshContainers(action) ? ['containers', 'stats', 'compose'] : []
  }
  if (type === 'image') return ['images']
  if (type === 'network') return ['networks']
  if (type === 'volume') return ['volumes']
  return []
}
