/** SSH 私钥身份的纯函数：主进程与自动化测试共用 */

import type { DockerConnection } from './types'

/** 纯 JS FNV-1a 哈希，避免 shared 模块依赖 Node API（渲染层也要引用） */
function fnv1aHex(value: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** 由主机、端口、用户与私钥路径生成稳定的 WSL SSH 配置别名 */
export function sshIdentityAlias(connection: Pick<DockerConnection, 'sshHost' | 'sshPort' | 'sshUser' | 'privateKeyPath'>): string {
  const seed = `${connection.sshHost}|${connection.sshPort}|${connection.sshUser}|${connection.privateKeyPath}`
  return `wdm-${fnv1aHex(seed)}${fnv1aHex(seed.split('').reverse().join('')).slice(0, 4)}`
}

/**
 * 构造 docker -H 的 SSH 目标。
 * 配置了私钥时使用 WSL ~/.ssh/config 中的别名（别名内含 IdentityFile），
 * 否则使用原始的 user@host:port。
 */
export function sshDockerHost(connection: Pick<DockerConnection, 'sshHost' | 'sshPort' | 'sshUser' | 'privateKeyPath'>): string {
  const host = connection.sshHost.trim()
  if (!host) throw new Error('SSH 上下文缺少主机地址')
  const user = connection.sshUser.trim() || 'root'
  const port = Number(connection.sshPort) || 22
  if (connection.privateKeyPath.trim()) return `ssh://${sshIdentityAlias(connection)}`
  return `ssh://${user}@${host}:${port}`
}

/** 转义 shell 单引号参数，避免路径中的特殊字符破坏 WSL 脚本 */
export function shQuote(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}
