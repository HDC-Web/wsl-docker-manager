import * as pty from 'node-pty'
import type { IPty } from 'node-pty'
import { sendEvent } from './exec'
import { store } from './store'
import { runCommand } from './exec'

/** 交互式 PTY 会话：常驻 TTY，独立于 exec 的命令队列 */
const sessions = new Map<string, IPty>()

function distroOf(distro: string): string {
  const value = String(distro ?? '').trim() || store.getEffectiveConnection().distro
  if (!value) throw new Error('未设置 WSL 发行版，请先在「设置 → Docker 连接」中配置')
  return value
}

async function homeOf(distro: string): Promise<string> {
  try {
    const result = await runCommand('wsl.exe', ['-d', distro, '-e', 'sh', '-c', 'printf %s "$HOME"'], { timeout: 15000 })
    const home = result.stdout.trim()
    if (result.code === 0 && home.startsWith('/')) return home
  } catch {
    // 回退到默认路径
  }
  return `/home/${process.env.USERNAME ?? 'user'}`
}

/**
 * 启动 WSL 交互式终端。使用 ConPTY 提供真实 TTY：
 * shell 自带 readline（Tab 补全、方向键历史、Ctrl+C 等），渲染层只负责显示与转发按键。
 */
export async function startWslPty(
  jobId: string,
  distro: string,
  cols: number,
  rows: number
): Promise<void> {
  stopWslPty(jobId)
  const name = distroOf(distro)
  const home = await homeOf(name)
  const term = pty.spawn('wsl.exe', ['-d', name, '--cd', home, '-e', 'bash', '-l'], {
    name: 'xterm-256color',
    cols: Math.max(20, Number(cols) || 100),
    rows: Math.max(5, Number(rows) || 30),
    cwd: process.cwd(),
    env: { ...process.env, TERM: 'xterm-256color' }
  })
  sessions.set(jobId, term)
  term.onData((data) => sendEvent({ type: 'pty', jobId, data }))
  term.onExit(({ exitCode }) => {
    sessions.delete(jobId)
    sendEvent({ type: 'pty', jobId, data: `\r\n[进程退出，代码 ${exitCode}]`, done: true })
  })
}

export function writeWslPty(jobId: string, data: string): void {
  sessions.get(jobId)?.write(data)
}

export function resizeWslPty(jobId: string, cols: number, rows: number): void {
  const c = Math.max(20, Number(cols) || 100)
  const r = Math.max(5, Number(rows) || 30)
  try {
    sessions.get(jobId)?.resize(c, r)
  } catch {
    // ConPTY 在进程启动瞬间可能拒绝 resize，忽略即可
  }
}

export function stopWslPty(jobId: string): void {
  const term = sessions.get(jobId)
  if (term) {
    sessions.delete(jobId)
    try { term.kill() } catch { /* 已退出 */ }
  }
}

export function stopAllWslPty(): void {
  for (const jobId of [...sessions.keys()]) stopWslPty(jobId)
}
