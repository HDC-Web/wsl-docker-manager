import { useEffect } from 'react'

/**
 * 订阅 App 层广播的 docker events 刷新信号。
 * scopes 为空时接受所有刷新；传入时只响应指定资源范围。
 */
export function useDockerRefresh(handler: () => void, scopes: string[] = []): void {
  const scopeKey = scopes.join('|')
  useEffect(() => {
    const listener = (event: Event): void => {
      const detail = (event as CustomEvent<string[]>).detail
      if (!Array.isArray(detail)) return
      if (scopeKey && !detail.some((scope) => scopeKey.split('|').includes(scope))) return
      handler()
    }
    window.addEventListener('docker-refresh', listener)
    return () => window.removeEventListener('docker-refresh', listener)
  }, [handler, scopeKey])
}
