import fs from 'node:fs'
import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { BrowserWindow } from 'electron'
import type { AppEvent, DockerConnection } from '../shared/types'
import { shQuote, sshDockerHost, sshIdentityAlias } from '../shared/sshIdentity'
import { store } from './store'

export interface ExecResult {
  stdout: string
  stderr: string
  code: number
}

const jobs = new Map<string, ChildProcess>()

export function sendEvent(event: AppEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.webContents.isDestroyed()) {
      window.webContents.send('app-event', event)
    }
  }
}

function clean(value: string): string {
  return value.replace(/\0/g, '')
}

export interface RunOptions {
  timeout?: number
  cwd?: string
  input?: string
  /** 高优先级命令可插到慢速轮询命令之前，仍然串行执行以避免 WSL 并发启动开销 */
  priority?: boolean
  /** startJob 中允许推送到渲染层的输出流；默认全部，扫描大 JSON 报告时可只取 stderr */
  eventStream?: 'all' | 'stdout' | 'stderr' | 'none'
}

// WSL 互操作在并发启动多个 wsl.exe 时可能出现显著延迟，短命令统一排队执行。
interface QueueItem {
  run: () => Promise<unknown>
  resolve: (value: unknown) => void
  reject: (reason?: unknown) => void
}

const commandQueue: QueueItem[] = []
let drainingQueue = false

function drainQueue(): void {
  if (drainingQueue) return
  const item = commandQueue.shift()
  if (!item) return
  drainingQueue = true
  Promise.resolve()
    .then(item.run)
    .then(item.resolve, item.reject)
    .finally(() => {
      drainingQueue = false
      drainQueue()
    })
}

function enqueue<T>(task: () => Promise<T>, priority = false): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const item: QueueItem = {
      run: task as () => Promise<unknown>,
      resolve: resolve as (value: unknown) => void,
      reject
    }
    if (priority) commandQueue.unshift(item)
    else commandQueue.push(item)
    drainQueue()
  })
}

function runCommandUnqueued(cmd: string, args: string[], options: RunOptions = {}): Promise<ExecResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      windowsHide: true,
      shell: false,
      cwd: options.cwd
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const timeout = options.timeout ?? 90000

    const finish = (code: number, error?: string): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve({ stdout: clean(stdout), stderr: clean(stderr) + (error ? `\n${error}` : ''), code })
    }

    const timer = setTimeout(() => {
      terminate(child)
      finish(-1, '命令执行超时')
    }, timeout)

    child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8') })
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
    child.on('error', (error) => finish(-1, error.message))
    child.on('close', (code) => finish(code ?? -1))
    if (options.input !== undefined) {
      child.stdin?.write(options.input)
      child.stdin?.end()
    }
  })
}

export function runCommand(cmd: string, args: string[], options: RunOptions = {}): Promise<ExecResult> {
  return enqueue(() => runCommandUnqueued(cmd, args, options), options.priority ?? false)
}

/**
 * 构造 docker 命令。支持三种接入方式：
 * - wsl：wsl.exe -d <distro> -e docker ...
 * - tcp：wsl.exe -d <distro> -e docker -H tcp://host:port ...
 * - ssh：wsl.exe -d <distro> -e docker -H ssh://user@host:port ...
 * 显式传入 connection 时不会读取全局生效连接，供统一管理聚合查询使用。
 */
export function dockerInvocation(
  args: string[],
  connection: DockerConnection = store.getEffectiveConnection()
): { cmd: string; args: string[] } {
  if (connection.mode === 'ssh') {
    // 配置私钥时使用 ~/.ssh/config 别名；别名条目由 prepareSshIdentity 写入 WSL。
    const target = sshDockerHost(connection)
    const prefix = ['-d', connection.distro, '-e', 'docker', '-H', target]
    return { cmd: 'wsl.exe', args: [...prefix, ...args] }
  }
  const prefix = ['-d', connection.distro, '-e', 'docker']
  if (connection.mode === 'tcp') {
    prefix.push('-H', `tcp://${connection.tcpHost}:${connection.tcpPort}`)
  }
  return { cmd: 'wsl.exe', args: [...prefix, ...args] }
}

/**
 * 为 SSH 连接准备私钥：把 Windows 私钥复制到 WSL 用户目录，并在 ~/.ssh/config
 * 写入带标记的 Host 别名（IdentityFile 指向副本）。Docker CLI 的 ssh:// 目标使用该别名，
 * 这样即使私钥不在默认路径也能生效。整个过程幂等，重复调用只覆盖对应别名块。
 */
const preparedSshAliases = new Set<string>()

export async function prepareSshIdentity(connection: DockerConnection = store.getEffectiveConnection()): Promise<void> {
  if (connection.mode !== 'ssh') return
  const keyPath = connection.privateKeyPath.trim()
  const host = connection.sshHost.trim()
  if (!keyPath || !host) return
  const alias = sshIdentityAlias(connection)
  if (preparedSshAliases.has(alias)) return

  let privateKey: string
  try {
    privateKey = fs.readFileSync(path.resolve(keyPath), 'utf8')
  } catch {
    // 私钥路径也可能是 WSL 内路径
    const read = await runCommand('wsl.exe', ['-d', connection.distro, '-e', 'cat', keyPath], { timeout: 20000 })
    if (read.code !== 0 || !read.stdout.trim()) throw new Error(`无法读取 SSH 私钥：${read.stderr.trim() || keyPath}`)
    privateKey = read.stdout
  }
  if (!/^-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(privateKey.trim())) {
    throw new Error('SSH 私钥格式不正确，请确认选择的是私钥文件（BEGIN ... PRIVATE KEY）')
  }

  const user = connection.sshUser.trim() || 'root'
  const port = Number(connection.sshPort) || 22
  const markerStart = `# >>> wdm ${alias} >>>`
  const markerEnd = `# <<< wdm ${alias} <<<`
  const script = [
    'set -eu',
    'mkdir -p "$HOME/.ssh/wdm-keys"',
    'chmod 700 "$HOME/.ssh"',
    `cat > "$HOME/.ssh/wdm-keys/${alias}" <<'WDM_PRIVATE_KEY'`,
    privateKey.trim(),
    'WDM_PRIVATE_KEY',
    `chmod 600 "$HOME/.ssh/wdm-keys/${alias}"`,
    'CONFIG="$HOME/.ssh/config"',
    'touch "$CONFIG"',
    'chmod 600 "$CONFIG"',
    'TMP=$(mktemp)',
    `awk -v b=${shQuote(markerStart)} -v e=${shQuote(markerEnd)} 'index($0,b){skip=1} !skip{print} index($0,e){skip=0}' "$CONFIG" > "$TMP"`,
    'cat >> "$TMP" <<WDM_CONFIG',
    markerStart,
    `Host ${alias}`,
    `  HostName ${host}`,
    `  User ${user}`,
    `  Port ${port}`,
    `  IdentityFile ~/.ssh/wdm-keys/${alias}`,
    '  IdentitiesOnly yes',
    '  StrictHostKeyChecking accept-new',
    markerEnd,
    'WDM_CONFIG',
    'mv "$TMP" "$CONFIG"',
    'chmod 600 "$CONFIG"'
  ].join('\n')

  const result = await runCommand('wsl.exe', ['-d', connection.distro, '-e', 'sh'], { input: script, timeout: 30000 })
  if (result.code !== 0) throw new Error(`配置 SSH 私钥失败：${result.stderr.trim() || 'WSL 命令执行失败'}`)
  preparedSshAliases.add(alias)
}

export interface RunDockerOptions extends RunOptions {
  /** 显式指定连接；不传则使用当前生效上下文 */
  connection?: DockerConnection
}

export async function runDocker(args: string[], options: RunDockerOptions = {}): Promise<ExecResult> {
  const { connection, ...runOptions } = options
  const effective = connection ?? store.getEffectiveConnection()
  // SSH 私钥按需写入 WSL 的 ~/.ssh/config，失败时抛出明确错误，避免静默回退到默认密钥
  if (effective.mode === 'ssh') await prepareSshIdentity(effective)
  const invocation = dockerInvocation(args, effective)
  return runCommand(invocation.cmd, invocation.args, runOptions)
}

export interface DockerJsonOptions extends RunDockerOptions {
  /** 空结果或超时时的最大重试次数（默认 0；列表查询可显式开启） */
  retries?: number
  /** 重试基础间隔毫秒数，实际间隔按次数递增（默认 400ms） */
  retryDelayMs?: number
}

/**
 * WSL 冷启动时 docker 命令会短暂返回空输出或直接超时，此处自动重试。
 * 对真实空列表最多增加数秒延迟，但可避免首次打开页面误显示“暂无数据”。
 */
export async function runDockerJson<T = Record<string, string>>(
  args: string[],
  options: DockerJsonOptions = {}
): Promise<T[]> {
  const { retries = 0, retryDelayMs = 400, ...runOptions } = options
  for (let attempt = 0; attempt <= retries; attempt++) {
    const result = await runDocker([...args, '--format', '{{json .}}'], runOptions)
    const timedOut = result.code === -1 && /超时/.test(result.stderr)
    if (result.code !== 0 && !timedOut) {
      throw new Error(result.stderr.trim() || result.stdout.trim() || 'Docker 命令执行失败')
    }
    const rows = result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line) as T)
    if (!timedOut && rows.length > 0) return rows
    if (attempt < retries) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs * (attempt + 1)))
      continue
    }
    if (timedOut) throw new Error(result.stderr.trim() || 'Docker 命令执行超时')
    return rows
  }
  return []
}

export function startJob(
  jobId: string,
  type: AppEvent['type'],
  cmd: string,
  args: string[],
  options: RunOptions = {},
  onDone?: (code: number, output: string) => Promise<void> | void
): void {
  stopJob(jobId)
  const child = spawn(cmd, args, { windowsHide: true, shell: false, cwd: options.cwd })
  jobs.set(jobId, child)
  let output = ''
  const eventStream = options.eventStream ?? 'all'
  const dispatch = (stream: 'stdout' | 'stderr') => (data: Buffer): void => {
    const text = clean(data.toString('utf8'))
    if (!text) return
    // 完整输出始终保留给完成回调（如 Trivy JSON 报告），只限制实时推送的日志流。
    output += text
    if (eventStream === 'all' || eventStream === stream) {
      sendEvent({ type, jobId, data: text })
    }
  }
  child.stdout?.on('data', dispatch('stdout'))
  child.stderr?.on('data', dispatch('stderr'))
  let finished = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const finish = (code: number, error?: string): void => {
    if (finished) return
    finished = true
    if (timer) clearTimeout(timer)
    jobs.delete(jobId)
    const message = error ?? `[进程退出，代码 ${code}]`
    const complete = async (): Promise<void> => {
      if (onDone) {
        try {
          await onDone(code, output + (error ? `\n${error}` : ''))
        } catch (doneError) {
          const text = doneError instanceof Error ? doneError.message : String(doneError)
          sendEvent({ type, jobId, data: `[完成后操作失败] ${text}` })
        }
      }
      sendEvent({ type, jobId, data: message, done: true })
    }
    void complete()
  }
  if (options.timeout) {
    timer = setTimeout(() => {
      terminate(child)
      finish(-1, '命令执行超时')
    }, options.timeout)
  }
  child.on('close', (code) => finish(code ?? -1))
  child.on('error', (error) => finish(-1, error.message))
}

export function writeJob(jobId: string, data: string): boolean {
  return Boolean(jobs.get(jobId)?.stdin?.write(data))
}

export function resizeJob(_jobId: string, _cols: number, _rows: number): boolean {
  // 当前 exec 使用非 TTY 管道模式，无需发送窗口尺寸；保留接口以便后续扩展。
  return true
}

export function terminate(child: ChildProcess): void {
  if (!child.pid) return
  try {
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true })
  } catch {
    child.kill()
  }
}

export function stopJob(jobId: string): void {
  const child = jobs.get(jobId)
  if (child) {
    terminate(child)
    jobs.delete(jobId)
  }
}

/** 退出应用时清理所有长连接任务，避免残留 wsl.exe / docker 子进程 */
export function stopAllJobs(): void {
  for (const jobId of [...jobs.keys()]) stopJob(jobId)
}
