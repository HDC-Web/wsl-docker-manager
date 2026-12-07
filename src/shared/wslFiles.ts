/** WSL 文件管理：共享类型与路径工具 */

export interface WslFileEntry {
  /** 文件/目录名 */
  name: string
  /** WSL 内绝对路径 */
  path: string
  type: 'dir' | 'file' | 'link'
  size: number
  /** ISO 时间字符串，无法解析时为空 */
  mtime: string
  /** 权限位，如 drwxr-xr-x */
  mode: string
}

/** 规范化 WSL 绝对路径；相对路径按用户主目录解析 */
export function normalizeWslPath(input: string, home = '/home'): string {
  let value = String(input ?? '').trim()
  if (!value || value === '~') return home || '/'
  if (value.startsWith('~/')) value = `${home.replace(/\/$/, '')}/${value.slice(2)}`
  if (!value.startsWith('/')) value = `${home.replace(/\/$/, '')}/${value}`
  const parts: string[] = []
  for (const part of value.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      parts.pop()
      continue
    }
    parts.push(part)
  }
  return `/${parts.join('/')}`
}

/** 拼接 WSL 路径，避免重复斜杠 */
export function joinWslPath(base: string, name: string): string {
  const parent = normalizeWslPath(base)
  const clean = String(name ?? '').replace(/^\/+|\/+$/g, '')
  if (!clean || clean === '.' || clean === '..') return parent
  return parent === '/' ? `/${clean}` : `${parent}/${clean}`
}
