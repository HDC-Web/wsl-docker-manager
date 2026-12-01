import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  runCommand,
  runDocker,
  runDockerJson,
  startJob,
  writeJob,
  resizeJob,
  stopJob,
  dockerInvocation,
  prepareSshIdentity,
  sendEvent
} from './exec'
import { store } from './store'
import type {
  AppSettings,
  AppEvent,
  ComposeProject,
  ComposeProjectDetail,
  ComposeDeployOptions,
  ComposeServiceInfo,
  ContainerAction,
  ContainerCreateOptions,
  ContainerStats,
  DockerContext,
  PortCheckResult,
  DockerContainer,
  DockerImage,
  DockerNetwork,
  DockerVolume,
  DiskUsageItem,
  DockerConnection,
  FleetResource,
  ImageDeleteTarget,
  RemoveImagesResult,
  BuildProject,
  BuildRecord,
  BuildArgItem,
  ScanRecord,
  ScanReportFormat,
  ScanSeverity,
  ScanStatus,
  ScanVulnerability,
  SystemInfo,
  WslDistro,
  WslStats,
  CleanupResult,
  CleanupTarget,
  CleanupOverview,
  ContainerFileItem
} from '../shared/types'

const unitFactors: Record<string, number> = {
  B: 1,
  KB: 1024,
  MB: 1024 ** 2,
  GB: 1024 ** 3,
  TB: 1024 ** 4,
  KIB: 1024,
  MIB: 1024 ** 2,
  GIB: 1024 ** 3,
  TIB: 1024 ** 4
}

function parseBytes(value: string | undefined): number {
  if (!value) return 0
  const normalized = value.replace(/\s*\([^)]*\)/g, '').trim()
  const matched = /^([\d.]+)\s*([a-z]*)$/i.exec(normalized)
  if (!matched) return 0
  const factor = unitFactors[matched[2].toUpperCase()] ?? 1
  return Math.round(Number.parseFloat(matched[1]) * factor)
}

function parsePercent(value: string | undefined): number {
  return Number.parseFloat((value ?? '0').replace('%', '')) || 0
}

function parseCount(value: unknown): number {
  if (typeof value === 'number') return value
  const parsed = Number.parseInt(String(value ?? '0'), 10)
  return Number.isFinite(parsed) ? parsed : 0
}

async function toWslPath(windowsPath: string): Promise<string> {
  const settings = store.getEffectiveConnection()
  const converted = await runCommand('wsl.exe', ['-d', settings.distro, '-e', 'wslpath', windowsPath], {
    timeout: 60000
  })
  if (converted.code === 0 && converted.stdout.trim()) return converted.stdout.trim()
  return windowsPath
    .replace(/^([A-Za-z]):\\/, (_match, drive: string) => `/mnt/${drive.toLowerCase()}/`)
    .replace(/\\/g, '/')
}

function splitCommand(value: string): string[] {
  const result: string[] = []
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(value)) !== null) {
    result.push(match[1] ?? match[2] ?? match[3])
  }
  return result
}

function containerState(status: string): DockerContainer['state'] {
  if (/^up/i.test(status)) return /paused/i.test(status) ? 'paused' : 'running'
  if (/paused/i.test(status)) return 'paused'
  if (/^exited/i.test(status)) return 'exited'
  if (/^created/i.test(status)) return 'created'
  if (/restarting/i.test(status)) return 'restarting'
  if (/dead/i.test(status)) return 'dead'
  return 'unknown'
}

function requireSuccess(result: { code: number; stdout: string; stderr: string }): string {
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || '命令执行失败')
  }
  return result.stdout.trim()
}

const cancelledBuilds = new Set<string>()

function isWslPath(value: string): boolean {
  return value.startsWith('/')
}

function shQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}

async function resolveWslPath(value: string): Promise<string> {
  if (!value) return value
  return isWslPath(value) ? value : await toWslPath(value)
}

function buildFileName(project: BuildProject, file: 'dockerfile' | 'dockerignore' | 'script'): string {
  if (file === 'script') return project.scriptPath
  return file === 'dockerfile' ? project.dockerfileName || 'Dockerfile' : '.dockerignore'
}

function projectFilePath(
  project: BuildProject,
  file: 'dockerfile' | 'dockerignore' | 'script'
): string {
  const name = buildFileName(project, file)
  if (!name) throw new Error(file === 'script' ? '未指定构建脚本' : '未指定文件名')
  if (isWslPath(project.directory)) {
    return isWslPath(name) ? name : `${project.directory.replace(/\/$/, '')}/${name}`
  }
  return path.isAbsolute(name) ? name : path.join(project.directory, name)
}

function safeContainerName(name: string): string {
  const cleaned = name.trim().replace(/[^a-zA-Z0-9_.-]/g, '-').replace(/^-+/, '')
  return cleaned || `wdm-build-${Date.now()}`
}

function composeFileArgs(configFiles: string): string[] {
  const args: string[] = []
  for (const file of configFiles.split(',').map((item) => item.trim()).filter(Boolean)) {
    args.push('-f', file)
  }
  return args
}

function safeComposeProjectName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/^-+/, '') || `wdm-compose-${Date.now()}`
}

function composeEnvPath(configFiles: string): string {
  const first = configFiles.split(',').map((item) => item.trim()).find(Boolean)
  if (!first) throw new Error('未找到 Compose 配置文件，无法确定环境变量文件路径')
  const dir = first.includes('/') ? first.slice(0, first.lastIndexOf('/')) : path.dirname(first)
  return isWslPath(first) ? `${dir}/.env` : path.join(dir, '.env')
}

async function readTextFileAt(target: string): Promise<string> {
  if (isWslPath(target)) {
    const result = await runCommand(
      'wsl.exe',
      ['-d', store.getEffectiveConnection().distro, '-e', 'cat', target],
      { timeout: 60000 }
    )
    return result.code === 0 ? result.stdout : ''
  }
  if (!fs.existsSync(target)) return ''
  return fs.readFileSync(target, 'utf8')
}

async function writeTextFileAt(target: string, content: string): Promise<void> {
  if (isWslPath(target)) {
    const distro = store.getEffectiveConnection().distro
    const backup = await runCommand(
      'wsl.exe',
      ['-d', distro, '-e', 'sh', '-c', '[ -f "$1" ] && cp "$1" "$1.bak"', 'sh', target],
      { timeout: 60000 }
    )
    if (backup.code !== 0) throw new Error(backup.stderr || '备份文件失败')
    const written = await runCommand(
      'wsl.exe',
      ['-d', distro, '-e', 'sh', '-c', 'cat > "$1"', 'sh', target],
      { timeout: 60000, input: content }
    )
    if (written.code !== 0) throw new Error(written.stderr || '写入文件失败')
    return
  }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  if (fs.existsSync(target)) fs.copyFileSync(target, `${target}.bak`)
  fs.writeFileSync(target, content, 'utf8')
}

/** 从镜像引用中提取需要登录的仓库地址；Docker Hub 使用默认登录地址。 */
function registryFromReference(reference: string): string {
  const first = reference.split('/')[0] ?? ''
  return first.includes('.') || first.includes(':') || first === 'localhost' ? first : ''
}

const scanSeverities: ScanSeverity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN']

function emptyScanCounts(): Record<ScanSeverity, number> {
  return { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, UNKNOWN: 0 }
}

function normalizeSeverity(value: unknown): ScanSeverity {
  const upper = String(value ?? '').toUpperCase()
  return scanSeverities.includes(upper as ScanSeverity) ? (upper as ScanSeverity) : 'UNKNOWN'
}

function stripAnsi(value: string): string {
  return value.replace(/\u001b\[[0-9;]*m/g, '')
}

interface RawVulnerability {
  VulnerabilityID?: string
  VulnID?: string
  Severity?: string
  PkgName?: string
  InstalledVersion?: string
  FixedVersion?: string
  Title?: string
  PrimaryURL?: string
}

function parseTrivyReport(output: string): {
  counts: Record<ScanSeverity, number>
  vulnerabilities: ScanVulnerability[]
} {
  const stripped = stripAnsi(output)
  const start = stripped.indexOf('{')
  const end = stripped.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('Trivy 未返回 JSON 报告')
  const report = JSON.parse(stripped.slice(start, end + 1)) as {
    Results?: Array<{
      Target?: string
      Vulnerabilities?: RawVulnerability[]
    }>
  }
  const counts = emptyScanCounts()
  const vulnerabilities: ScanVulnerability[] = []
  for (const result of report.Results ?? []) {
    const target = result.Target ?? ''
    for (const item of result.Vulnerabilities ?? []) {
      const severity = normalizeSeverity(item.Severity)
      counts[severity] += 1
      vulnerabilities.push({
        id: item.VulnerabilityID || item.VulnID || 'UNKNOWN',
        severity,
        packageName: item.PkgName ?? '',
        installedVersion: item.InstalledVersion ?? '',
        fixedVersion: item.FixedVersion ?? '',
        title: item.Title ?? '',
        url: item.PrimaryURL ?? '',
        target
      })
    }
  }
  vulnerabilities.sort((a, b) => scanSeverities.indexOf(a.severity) - scanSeverities.indexOf(b.severity))
  return { counts, vulnerabilities }
}

async function scannerInvocation(args: string[]): Promise<{
  cmd: string
  args: string[]
  displayPath: string
}> {
  const settings = store.getEffectiveConnection()
  const configured = store.getScanConfig().trivyPath.trim()
  const binary = configured ? await resolveWslPath(configured) : 'trivy'
  const prefix = ['-d', settings.distro, '-e']
  if (settings.mode === 'tcp') {
    prefix.push('env', `DOCKER_HOST=tcp://${settings.tcpHost}:${settings.tcpPort}`)
  }
  return {
    cmd: 'wsl.exe',
    args: [...prefix, binary, ...args],
    displayPath: configured || 'trivy（PATH）'
  }
}

function buildSarifReport(record: ScanRecord): Record<string, unknown> {
  const level: Record<ScanSeverity, string> = {
    CRITICAL: 'error', HIGH: 'error', MEDIUM: 'warning', LOW: 'note', UNKNOWN: 'warning'
  }
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: 'WSL Docker Manager · Trivy',
          version: '1.0.0',
          rules: Array.from(new Set(record.vulnerabilities.map((item) => item.id))).map((id) => {
            const first = record.vulnerabilities.find((item) => item.id === id)
            return {
              id,
              name: id,
              shortDescription: { text: first?.title || id },
              helpUri: first?.url || undefined
            }
          })
        }
      },
      results: record.vulnerabilities.map((item) => ({
        ruleId: item.id,
        level: level[item.severity],
        message: { text: `${item.packageName} ${item.installedVersion}：${item.title || item.id}` },
        locations: [{
          physicalLocation: {
            artifactLocation: { uri: item.target || record.image },
            region: { startLine: 1 }
          }
        }],
        properties: {
          severity: item.severity,
          packageName: item.packageName,
          installedVersion: item.installedVersion,
          fixedVersion: item.fixedVersion,
          url: item.url
        }
      }))
    }]
  }
}

function buildSpdxReport(record: ScanRecord): Record<string, unknown> {
  const packages = record.vulnerabilities.map((item, index) => ({
    SPDXID: `SPDXRef-Package-${index + 1}`,
    name: item.packageName,
    versionInfo: item.installedVersion,
    downloadLocation: 'NOASSERTION',
    filesAnalyzed: false,
    licenseConcluded: 'NOASSERTION',
    licenseDeclared: 'NOASSERTION',
    copyrightText: 'NOASSERTION',
    description: `${item.severity} · ${item.title || item.id}`,
    externalRefs: item.url
      ? [{ referenceCategory: 'SECURITY', referenceType: 'advisory', referenceLocator: item.url }]
      : undefined
  }))
  return {
    spdxVersion: 'SPDX-2.3',
    dataLicense: 'CC0-1.0',
    SPDXID: 'SPDXRef-DOCUMENT',
    name: `wsl-docker-manager-${record.id}`,
    documentNamespace: `https://wsl-docker-manager.local/spdx/${record.id}`,
    creationInfo: {
      created: record.time,
      creators: ['Tool: WSL Docker Manager-Trivy-1.0.0']
    },
    packages,
    relationships: [{
      spdxElementId: 'SPDXRef-DOCUMENT',
      relationshipType: 'DESCRIBES',
      relatedSpdxElement: 'SPDXRef-DOCUMENT'
    }]
  }
}

async function scanStatus(): Promise<ScanStatus> {
  const settings = store.getEffectiveConnection()
  const configured = store.getScanConfig().trivyPath.trim()
  const displayPath = configured || 'trivy（PATH）'
  try {
    const binary = configured ? await resolveWslPath(configured) : 'trivy'
    // 先静默判断可执行文件是否存在，避免把 WSL 的 execvp 底层报错直接展示给用户。
    const check = await runCommand(
      'wsl.exe',
      ['-d', settings.distro, '-e', 'sh', '-c', `command -v ${shQuote(binary)} >/dev/null 2>&1`],
      { timeout: 30000, priority: true }
    )
    if (check.code !== 0) {
      return {
        installed: false,
        version: '',
        path: displayPath,
        message: configured ? '配置的路径在 WSL 中不可执行，请检查后重新保存。' : '当前 WSL 中未找到 trivy。'
      }
    }

    const invocation = await scannerInvocation(['--version'])
    const result = await runCommand(invocation.cmd, invocation.args, {
      timeout: 30000,
      priority: true
    })
    if (result.code !== 0) {
      const detail = stripAnsi(result.stderr || result.stdout).trim().replace(/\s+/g, ' ').slice(0, 160)
      return {
        installed: false,
        version: '',
        path: displayPath,
        message: /execvp|No such file|not found/i.test(detail)
          ? '当前 WSL 中未找到可执行的 trivy。'
          : detail || 'Trivy 无法执行，请检查路径或依赖。'
      }
    }
    const lines = stripAnsi(result.stdout)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    const versionLine = lines.find((line) => /^Version:/i.test(line)) ?? lines[0] ?? ''
    return {
      installed: true,
      version: versionLine.replace(/^Version:\s*/i, '').trim(),
      path: displayPath,
      message: ''
    }
  } catch (error) {
    return {
      installed: false,
      version: '',
      path: displayPath,
      message: error instanceof Error ? error.message : String(error)
    }
  }
}

function scanErrorFromOutput(output: string, code: number): string {
  // 大报告的 JSON 可能有数十 MB，只在首尾窗口内查找错误行，避免整段切分造成主线程卡顿。
  const cleaned = stripAnsi(output)
  const window = cleaned.length > 40000
    ? `${cleaned.slice(0, 20000)}\n${cleaned.slice(-20000)}`
    : cleaned
  const lines = window
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('{'))
  const errorLine = [...lines].reverse().find((line) => /error|failed|fatal/i.test(line))
  return (errorLine ?? lines[lines.length - 1] ?? '').slice(0, 300) || `Trivy 退出代码 ${code}`
}

const trivyInstallScript = [
  'set -eu',
  'mkdir -p "$HOME/.local/bin"',
  'echo "[1/3] 下载 Trivy 官方安装脚本..."',
  'curl -fsSL --retry 3 https://raw.githubusercontent.com/aquasecurity/trivy/main/contrib/install.sh -o /tmp/wdm-trivy-installer.sh',
  'echo "[2/3] 安装 Trivy 到 $HOME/.local/bin（无需 sudo）..."',
  'sh /tmp/wdm-trivy-installer.sh -b "$HOME/.local/bin"',
  'echo "[3/3] 验证安装结果..."',
  '"$HOME/.local/bin/trivy" --version',
  'echo "TRIVY_PATH=$HOME/.local/bin/trivy"'
].join('\n')

/** docker events 长连接的存活标记与重连定时器 */
const eventWatchers = new Set<string>()
const eventTimers = new Map<string, ReturnType<typeof setTimeout>>()

/** 把上下文转换为 exec 层可用的连接参数 */
function contextToConnection(context: DockerContext): DockerConnection {
  return {
    mode: context.mode,
    distro: context.distro,
    tcpHost: context.tcpHost,
    tcpPort: context.tcpPort,
    sshHost: context.sshHost ?? '',
    sshPort: context.sshPort ?? 22,
    sshUser: context.sshUser ?? 'root',
    privateKeyPath: context.privateKeyPath ?? ''
  }
}

/** 聚合查询：对每个上下文单独调用，失败也返回带错误标记的行，避免一个环境拖垮整页 */
async function fleetQuery<T>(
  contextIds: string[],
  query: (connection: DockerConnection) => Promise<T[]>
): Promise<FleetResource<T>[]> {
  const all = store.listContexts()
  const selected = contextIds.length > 0
    ? all.filter((item) => contextIds.includes(item.id))
    : all.filter((item) => item.fleetEnabled)
  return Promise.all(selected.map(async (context) => {
    try {
      const items = await query(contextToConnection(context))
      return items.map((item) => ({ contextId: context.id, contextName: context.name, item }))
    } catch (error) {
      return [{
        contextId: context.id,
        contextName: context.name,
        item: undefined as unknown as T,
        error: error instanceof Error ? error.message : String(error)
      }]
    }
  })).then((groups) => groups.flat())
}

export const service = {
  async testConnection(): Promise<{ version: string; endpoint: string }> {
    const result = await runDocker(['version', '--format', '{{.Server.Version}}'], { timeout: 60000 })
    const version = requireSuccess(result)
    const invocation = dockerInvocation([])
    return {
      version,
      endpoint: `${invocation.cmd} ${invocation.args.slice(0, -1).join(' ')}`
    }
  },

  /** 测试指定上下文（不切换全局生效连接） */
  async testContext(id: string): Promise<string> {
    const context = store.listContexts().find((item) => item.id === id)
    if (!context) throw new Error('上下文不存在')
    return requireSuccess(await runDocker(['version', '--format', '{{.Server.Version}}'], {
      timeout: 60000,
      connection: contextToConnection(context)
    }))
  },

  /** 统一管理：跨上下文聚合容器 */
  async listFleetContainers(contextIds: string[]): Promise<FleetResource<DockerContainer>[]> {
    return fleetQuery(contextIds, async (connection) => {
      interface Raw {
        ID?: string; Names?: string; Image?: string; Status?: string; Ports?: string
        CreatedAt?: string; Size?: string; Command?: string
      }
      const rows = await runDockerJson<Raw>(['ps', '-a'], { retries: 1, connection })
      return rows.map((row) => {
        const status = row.Status ?? ''
        return {
          id: String(row.ID ?? '').slice(0, 12),
          name: String(row.Names ?? '').replace(/^\//, '').split(',')[0],
          image: row.Image ?? '',
          status,
          state: containerState(status),
          ports: row.Ports || '-',
          createdAt: row.CreatedAt ?? '',
          size: row.Size || '-',
          command: row.Command || ''
        }
      })
    })
  },

  /** 统一管理：跨上下文聚合镜像 */
  async listFleetImages(contextIds: string[]): Promise<FleetResource<DockerImage>[]> {
    return fleetQuery(contextIds, async (connection) => {
      interface Raw {
        ID?: string; Repository?: string; Tag?: string; CreatedAt?: string; Size?: string; Containers?: number | string
      }
      const rows = await runDockerJson<Raw>(['images'], { retries: 1, connection })
      return rows.map((row) => ({
        id: String(row.ID ?? '').replace(/^sha256:/, '').slice(0, 12),
        repository: row.Repository || '<none>',
        tag: row.Tag || '<none>',
        createdAt: row.CreatedAt ?? '',
        size: row.Size || '0B',
        sizeBytes: parseBytes(row.Size),
        containers: parseCount(row.Containers)
      }))
    })
  },

  async listImages(): Promise<DockerImage[]> {
    interface Raw {
      ID?: string
      Repository?: string
      Tag?: string
      CreatedAt?: string
      Size?: string
      Containers?: number | string
    }
    const rows = await runDockerJson<Raw>(['images'], { retries: 2, priority: true })
    return rows.map((row) => ({
      id: String(row.ID ?? '').replace(/^sha256:/, '').slice(0, 12),
      repository: row.Repository || '<none>',
      tag: row.Tag || '<none>',
      createdAt: row.CreatedAt ?? '',
      size: row.Size || '0B',
      sizeBytes: parseBytes(row.Size),
      containers: parseCount(row.Containers)
    }))
  },

  async pullImage(jobId: string, reference: string): Promise<void> {
    const { cmd, args } = dockerInvocation(['pull', reference])
    startJob(jobId, 'progress', cmd, args)
  },

  async removeImage(id: string, force: boolean): Promise<void> {
    requireSuccess(await runDocker(['image', 'rm', force ? '-f' : '', id].filter(Boolean)))
  },

  async removeImages(targets: ImageDeleteTarget[]): Promise<RemoveImagesResult> {
    const deleted: string[] = []
    const failed: Array<{ reference: string; error: string }> = []
    for (const target of targets) {
      try {
        requireSuccess(await runDocker(['image', 'rm', ...(target.force ? ['-f'] : []), target.reference]))
        deleted.push(target.reference)
      } catch (error) {
        failed.push({
          reference: target.reference,
          error: error instanceof Error ? error.message : String(error)
        })
      }
    }
    return { deleted, failed }
  },

  async pushImage(jobId: string, reference: string, username?: string, password?: string): Promise<void> {
    const ref = reference.trim()
    if (!ref) throw new Error('未指定要推送的镜像')
    const user = (username ?? '').trim()
    const pwd = password ?? ''
    if (user && !pwd) throw new Error('已填写用户名，请同时填写密码')
    if (user) {
      const registry = registryFromReference(ref)
      const login = await runDocker(
        ['login', ...(registry ? [registry] : []), '--username', user, '--password-stdin'],
        { input: pwd, timeout: 60000 }
      )
      requireSuccess(login)
    }
    const { cmd, args } = dockerInvocation(['push', ref])
    startJob(jobId, 'progress', cmd, args)
  },

  async pruneImages(): Promise<string> {
    return requireSuccess(await runDocker(['image', 'prune', '-a', '-f'], { timeout: 180000 }))
  },

  async inspectImage(id: string): Promise<string> {
    return requireSuccess(await runDocker(['image', 'inspect', id]))
  },

  async saveImage(id: string, filePath: string): Promise<void> {
    const wslPath = await toWslPath(filePath)
    requireSuccess(await runDocker(['image', 'save', '-o', wslPath, id], { timeout: 300000 }))
  },

  async loadImage(filePath: string): Promise<void> {
    const wslPath = await toWslPath(filePath)
    requireSuccess(await runDocker(['load', '-i', wslPath], { timeout: 300000 }))
  },

  async listContainers(all: boolean): Promise<DockerContainer[]> {
    interface Raw {
      ID?: string
      Names?: string
      Image?: string
      Status?: string
      Ports?: string
      CreatedAt?: string
      Size?: string
      Command?: string
    }
    const args = ['ps', ...(all ? ['-a'] : [])]
    const rows = await runDockerJson<Raw>(args, { retries: 2, priority: true })
    return rows.map((row) => {
      const status = row.Status ?? ''
      return {
        id: String(row.ID ?? '').slice(0, 12),
        name: String(row.Names ?? '').replace(/^\//, '').split(',')[0],
        image: row.Image ?? '',
        status,
        state: containerState(status),
        ports: row.Ports || '-',
        createdAt: row.CreatedAt ?? '',
        size: row.Size || '-',
        command: row.Command || ''
      }
    })
  },

  /**
   * 检测 Docker 端口映射中的宿主端口是否已被本机占用。
   * 支持 8080:80、127.0.0.1:8080:80、0.0.0.0:8080:80/tcp。
   */
  async checkPortOccupancy(ports: string[]): Promise<PortCheckResult[]> {
    const results: PortCheckResult[] = []
    for (const raw of ports) {
      const spec = raw.trim()
      if (!spec) continue
      const parts = spec.split(':')
      const hostPart = parts.length >= 3 ? parts[0] : '127.0.0.1'
      const host = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostPart) ? hostPart : '127.0.0.1'
      const hostPort = Number(parts[parts.length - 2]?.replace(/\/.*$/, '') ?? '')
      if (!Number.isInteger(hostPort) || hostPort <= 0 || hostPort > 65535) continue
      const occupied = await new Promise<boolean>((resolve) => {
        const server = net.createServer()
        server.once('error', () => resolve(true))
        server.listen(hostPort, host, () => server.close(() => resolve(false)))
      })
      results.push({ spec, host, port: hostPort, occupied })
    }
    return results
  },

  async createContainer(options: ContainerCreateOptions): Promise<string> {
    const args: string[] = ['run', '-d', '--name', options.name.trim()]
    if (options.restartPolicy && options.restartPolicy !== 'no') {
      args.push('--restart', options.restartPolicy)
    }
    if (options.privileged) args.push('--privileged')
    for (const item of options.ports) {
      if (item.trim()) args.push('-p', item.trim())
    }
    for (const item of options.volumes) {
      if (item.trim()) args.push('-v', item.trim())
    }
    for (const item of options.env) {
      if (item.trim()) args.push('-e', item.trim())
    }
    if (options.network && options.network !== 'default') args.push('--network', options.network)
    args.push(options.image.trim(), ...splitCommand(options.command.trim()))
    return requireSuccess(await runDocker(args, { timeout: 180000 })).slice(0, 12)
  },

  async containerAction(id: string, action: ContainerAction): Promise<void> {
    if (action === 'remove') {
      requireSuccess(await runDocker(['rm', '-f', id], { timeout: 120000 }))
      return
    }
    requireSuccess(await runDocker([action, id], { timeout: 120000 }))
  },

  async containerBatchAction(ids: string[], action: ContainerAction): Promise<void> {
    const failures: string[] = []
    for (const id of ids) {
      try {
        await this.containerAction(id, action)
      } catch (error) {
        failures.push(`${id}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (failures.length) throw new Error(failures.join('\n'))
  },

  async inspectContainer(id: string): Promise<string> {
    return requireSuccess(await runDocker(['inspect', id]))
  },

  /** 解析 ls -la --time-style=+%Y-%m-%dT%H:%M:%S 的输出为文件列表 */
  async listContainerFiles(id: string, dir: string): Promise<ContainerFileItem[]> {
    const target = dir.trim() || '/'
    // 使用 sh -c 保证在极简镜像中也能运行；ls 不存在时给出明确错误。
    const script = `ls -la --time-style=+%Y-%m-%dT%H:%M:%S ${shQuote(target)} 2>/dev/null || ls -la ${shQuote(target)}`
    const result = await runDocker(['exec', id, '/bin/sh', '-c', script], { timeout: 30000 })
    if (result.code !== 0) {
      throw new Error(result.stderr.trim() || '无法读取容器目录（该容器可能没有 /bin/sh 或 ls）')
    }
    const rows: ContainerFileItem[] = []
    for (const line of result.stdout.split(/\r?\n/)) {
      const text = line.trim()
      if (!text || text.startsWith('total ')) continue
      // 形如: -rw-r--r-- 1 root root 4096 2026-01-01T00:00:00 name
      const matched = /^([-dlbcps][rwxstST-]{9})\s+\d+\s+\S+\s+\S+\s+(\d+)\s+(\S+)\s+(.+)$/.exec(text)
      if (!matched) continue
      const permissions = matched[1]
      const sizeBytes = parseCount(matched[2])
      const modifiedAt = matched[3]
      let name = matched[4].trim()
      if (name === '.' || name === '..') continue
      let isDir = permissions.startsWith('d')
      // 符号链接显示为 "link -> target"，保留完整显示名并标记为链接目标类型
      const linkIndex = name.indexOf(' -> ')
      if (linkIndex >= 0) name = name.slice(0, linkIndex)
      if (permissions.startsWith('l')) isDir = false
      rows.push({
        name,
        path: `${target.replace(/\/$/, '')}/${name}`,
        isDir,
        sizeBytes,
        permissions,
        modifiedAt
      })
    }
    rows.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
    return rows
  },

  async downloadContainerFile(id: string, remotePath: string, localPath: string): Promise<void> {
    const wslPath = await toWslPath(localPath)
    requireSuccess(await runDocker(['cp', `${id}:${remotePath}`, wslPath], { timeout: 120000 }))
  },

  async uploadContainerFile(id: string, localPath: string, remoteDir: string): Promise<void> {
    const wslPath = await toWslPath(localPath)
    const fileName = path.basename(localPath).replace(/\\/g, '/')
    const target = `${remoteDir.replace(/\/$/, '') || '/'}/${fileName}`
    requireSuccess(await runDocker(['cp', wslPath, `${id}:${target}`], { timeout: 120000 }))
  },

  async commitContainer(
    id: string,
    repository: string,
    tag: string,
    message: string,
    author: string
  ): Promise<string> {
    const repo = repository.trim()
    if (!repo) throw new Error('请填写目标镜像仓库名')
    const reference = tag.trim() ? `${repo}:${tag.trim()}` : `${repo}:latest`
    const args = ['commit']
    if (message.trim()) args.push('-m', message.trim())
    if (author.trim()) args.push('-a', author.trim())
    args.push(id, reference)
    requireSuccess(await runDocker(args, { timeout: 300000 }))
    return reference
  },

  async getContainerHealth(id: string): Promise<string> {
    const result = await runDocker(
      ['inspect', '--format', '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}', id],
      { timeout: 30000 }
    )
    if (result.code !== 0) return 'unknown'
    return result.stdout.trim() || 'none'
  },

  /**
   * 启动 docker events 长连接。事件以 dockerEvent 推送到渲染层，
   * 由 App 统一解析并广播刷新信号，替代列表页的定时轮询。
   */
  startDockerEvents(jobId: string): void {
    eventWatchers.add(jobId)
    const launch = async (): Promise<void> => {
      if (!eventWatchers.has(jobId)) return
      try {
        const effective = store.getEffectiveConnection()
        if (effective.mode === 'ssh') await prepareSshIdentity(effective)
        if (!eventWatchers.has(jobId)) return
        const { cmd, args } = dockerInvocation(['events', '--format', '{{json .}}'])
        startJob(jobId, 'dockerEvent', cmd, args, { eventStream: 'stdout' }, (code) => {
          if (!eventWatchers.has(jobId)) return
          const timer = setTimeout(() => void launch(), code === 0 ? 1000 : 3000)
          eventTimers.set(jobId, timer)
        })
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        sendEvent({ type: 'notice', jobId, data: `Docker 事件连接失败：${detail}` })
      }
    }
    void launch()
  },

  async startLogs(jobId: string, id: string, follow: boolean): Promise<void> {
    const effective = store.getEffectiveConnection()
    if (effective.mode === 'ssh') await prepareSshIdentity(effective)
    const { cmd, args } = dockerInvocation(['logs', ...(follow ? ['-f'] : []), '--tail', '300', id])
    startJob(jobId, 'log', cmd, args)
  },

  async startExec(jobId: string, id: string): Promise<void> {
    const effective = store.getEffectiveConnection()
    if (effective.mode === 'ssh') await prepareSshIdentity(effective)
    const { cmd, args } = dockerInvocation(['exec', '-i', id, '/bin/sh'])
    startJob(jobId, 'exec', cmd, args)
  },

  execWrite(jobId: string, data: string): void {
    writeJob(jobId, data)
  },

  execResize(jobId: string, cols: number, rows: number): void {
    resizeJob(jobId, cols, rows)
  },

  stopJob(jobId: string): void {
    eventWatchers.delete(jobId)
    const timer = eventTimers.get(jobId)
    if (timer) clearTimeout(timer)
    eventTimers.delete(jobId)
    stopJob(jobId)
  },

  async getStats(): Promise<ContainerStats[]> {
    interface Raw {
      ID?: string
      Name?: string
      CPUPerc?: string
      MemUsage?: string
      MemPerc?: string
      NetIO?: string
      BlockIO?: string
    }
    const rows = await runDockerJson<Raw>(['stats', '--no-stream'])
    const timestamp = Date.now()
    return rows.map((row) => {
      const memoryParts = String(row.MemUsage ?? ' / ').split('/')
      const netParts = String(row.NetIO ?? ' / ').split('/')
      const blockParts = String(row.BlockIO ?? ' / ').split('/')
      return {
        id: String(row.ID ?? '').slice(0, 12),
        name: row.Name ?? '',
        cpuPercent: parsePercent(row.CPUPerc),
        memUsage: parseBytes(memoryParts[0]),
        memLimit: parseBytes(memoryParts[1]),
        memPercent: parsePercent(row.MemPerc),
        netRx: parseBytes(netParts[0]),
        netTx: parseBytes(netParts[1]),
        blockRead: parseBytes(blockParts[0]),
        blockWrite: parseBytes(blockParts[1]),
        timestamp
      }
    })
  },

  async getSystemInfo(): Promise<SystemInfo> {
    const result = await runDocker(['info', '--format', '{{json .}}'], { timeout: 90000 })
    const text = requireSuccess(result)
    let data: Record<string, unknown> = {}
    try {
      data = JSON.parse(text) as Record<string, unknown>
    } catch {
      throw new Error('无法解析 Docker 系统信息')
    }
    return {
      serverVersion: String(data.ServerVersion ?? ''),
      os: String(data.OperatingSystem ?? ''),
      arch: String(data.Architecture ?? ''),
      cpus: parseCount(data.NCPU),
      memory: parseCount(data.MemTotal),
      dockerRootDir: String(data.DockerRootDir ?? ''),
      images: parseCount(data.Images),
      containers: parseCount(data.Containers),
      containersRunning: parseCount(data.ContainersRunning),
      volumes:
        data.Volumes !== undefined
          ? parseCount(data.Volumes)
          : (await runDockerJson(['volume', 'ls'])).length
    }
  },

  async getDiskUsage(): Promise<DiskUsageItem[]> {
    interface Raw {
      Type?: string
      Total?: string
      TotalCount?: string
      Active?: string
      Size?: string
      Reclaimable?: string
    }
    const rows = await runDockerJson<Raw>(['system', 'df'])
    return rows.map((row) => ({
      type: row.Type ?? '',
      total: parseCount(row.TotalCount ?? row.Total),
      active: parseCount(row.Active),
      size: parseBytes(row.Size),
      reclaimable: parseBytes(row.Reclaimable)
    }))
  },

  async pruneSystem(): Promise<string> {
    return requireSuccess(await runDocker(['system', 'prune', '-f'], { timeout: 300000 }))
  },

  /** 聚合各类可回收空间：镜像、停止容器、未用网络、未用卷、构建缓存 */
  async getCleanupOverview(): Promise<CleanupOverview> {
    const countLines = (text: string): number =>
      text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).length
    const [df, images, containers, networks, volumes] = await Promise.all([
      runDockerJson<{ Type?: string; Size?: string; Reclaimable?: string }>(['system', 'df']),
      runDocker(['images', '--filter', 'dangling=true', '-q']),
      runDocker(['ps', '-a', '--filter', 'status=exited', '-q']),
      runDocker(['network', 'ls', '--filter', 'dangling=true', '-q']),
      runDocker(['volume', 'ls', '--filter', 'dangling=true', '-q'])
    ])
    let buildCacheBytes = 0
    let imagesBytes = 0
    for (const row of df) {
      const type = (row.Type ?? '').toLowerCase()
      if (type === 'build cache') buildCacheBytes = parseBytes(row.Reclaimable)
      if (type === 'images') imagesBytes = parseBytes(row.Reclaimable)
    }
    const volumeNames = volumes.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    let volumeBytes = 0
    if (volumeNames.length > 0) {
      const inspected = await runDocker(
        ['volume', 'inspect', ...volumeNames, '--format', '{{json .UsageData.Size}}'],
        { timeout: 60000 }
      )
      for (const line of inspected.stdout.split(/\r?\n/)) {
        const text = line.trim()
        if (text) volumeBytes += parseCount(text)
      }
    }
    return {
      images: { count: countLines(images.stdout), bytes: imagesBytes },
      containers: { count: countLines(containers.stdout) },
      networks: { count: countLines(networks.stdout) },
      volumes: { count: volumeNames.length, bytes: volumeBytes },
      buildCache: { bytes: buildCacheBytes }
    }
  },

  async runCleanup(targets: CleanupTarget[]): Promise<CleanupResult[]> {
    const jobs: Array<{ key: CleanupTarget; name: string; args: string[] }> = []
    for (const target of targets) {
      if (target === 'images') jobs.push({ key: target, name: '悬空镜像', args: ['image', 'prune', '-f'] })
      else if (target === 'containers') jobs.push({ key: target, name: '停止的容器', args: ['container', 'prune', '-f'] })
      else if (target === 'networks') jobs.push({ key: target, name: '未使用网络', args: ['network', 'prune', '-f'] })
      else if (target === 'volumes') jobs.push({ key: target, name: '未使用数据卷', args: ['volume', 'prune', '-f'] })
      else if (target === 'buildCache') jobs.push({ key: target, name: '构建缓存', args: ['builder', 'prune', '-f', '--filter', 'until=0h'] })
    }
    const results: CleanupResult[] = []
    for (const job of jobs) {
      try {
        const result = await runDocker(job.args, { timeout: 300000 })
        if (result.code !== 0) throw new Error(result.stderr.trim() || '清理失败')
        results.push({ name: job.name, ok: true, detail: result.stdout.trim().slice(0, 200) })
      } catch (error) {
        results.push({
          name: job.name,
          ok: false,
          detail: error instanceof Error ? error.message : String(error)
        })
      }
    }
    return results
  },

  async openExternal(url: string): Promise<void> {
    const { shell } = await import('electron')
    await shell.openExternal(url)
  },

  async listNetworks(): Promise<DockerNetwork[]> {
    interface Raw {
      ID?: string
      Name?: string
      Driver?: string
      Scope?: string
      IPv6?: string
    }
    const rows = await runDockerJson<Raw>(['network', 'ls'], { retries: 2, priority: true })
    return rows.map((row) => ({
      id: String(row.ID ?? '').slice(0, 12),
      name: row.Name ?? '',
      driver: row.Driver ?? '',
      scope: row.Scope ?? '',
      subnet: '-',
      containers: 0
    }))
  },

  async createNetwork(name: string, driver: string, subnet: string): Promise<void> {
    const args = ['network', 'create', '--driver', driver]
    if (subnet.trim()) args.push('--subnet', subnet.trim())
    args.push(name.trim())
    requireSuccess(await runDocker(args))
  },

  async removeNetwork(id: string): Promise<void> {
    requireSuccess(await runDocker(['network', 'rm', id]))
  },

  async inspectNetwork(id: string): Promise<string> {
    return requireSuccess(await runDocker(['network', 'inspect', id]))
  },

  async listVolumes(): Promise<DockerVolume[]> {
    interface Raw {
      Driver?: string
      Name?: string
    }
    const rows = await runDockerJson<Raw>(['volume', 'ls'], { retries: 2, priority: true })
    const details = new Map<
      string,
      { Mountpoint?: string; CreatedAt?: string; UsageData?: { Size?: number } }
    >()
    const names = rows.map((row) => row.Name).filter((name): name is string => Boolean(name))
    if (names.length > 0) {
      // 一次性 inspect 全部数据卷，避免逐个启动 wsl.exe 造成长时间等待
      const result = await runDocker(['volume', 'inspect', ...names, '--format', '{{json .}}'], {
        timeout: 120000
      })
      if (result.code === 0) {
        for (const line of result.stdout.split(/\r?\n/)) {
          const text = line.trim()
          if (!text.startsWith('{')) continue
          try {
            const raw = JSON.parse(text) as {
              Name?: string
              Mountpoint?: string
              CreatedAt?: string
              UsageData?: { Size?: number }
            }
            if (raw.Name) details.set(raw.Name, raw)
          } catch {
            // 忽略无法解析的行
          }
        }
      }
    }
    return rows.map((row) => {
      const raw = details.get(row.Name ?? '')
      return {
        name: row.Name ?? '',
        driver: row.Driver ?? '',
        mountpoint: raw?.Mountpoint ?? '-',
        createdAt: raw?.CreatedAt ?? '-',
        sizeBytes: Number(raw?.UsageData?.Size ?? 0)
      }
    })
  },

  async createVolume(name: string, driver: string): Promise<void> {
    const args = ['volume', 'create', '--driver', driver]
    if (name.trim()) args.push(name.trim())
    requireSuccess(await runDocker(args))
  },

  async removeVolume(name: string): Promise<void> {
    requireSuccess(await runDocker(['volume', 'rm', name]))
  },

  async inspectVolume(name: string): Promise<string> {
    return requireSuccess(await runDocker(['volume', 'inspect', name]))
  },

  async pruneVolumes(): Promise<string> {
    return requireSuccess(await runDocker(['volume', 'prune', '-f'], { timeout: 180000 }))
  },

  async listCompose(): Promise<ComposeProject[]> {
    const result = await runDocker(['compose', 'ls', '--format', 'json'], { timeout: 60000 })
    if (result.code === 0 && result.stdout.trim()) {
      try {
        const parsed = JSON.parse(result.stdout.trim()) as Record<string, string>[]
        const rows = Array.isArray(parsed) ? parsed : [parsed]
        return rows.map((row) => ({
          name: row.Name ?? '',
          status: row.Status ?? '',
          configFiles: row.ConfigFiles ?? '',
          workingDir: row.WorkingDir ?? '',
          services: parseCount(row.Services ?? (/ running\((\d+)\)/.exec(row.Status ?? '')?.[1] ?? 0))
        }))
      } catch {
        // 低版本 compose 不支持 json 格式时回退到表格解析
      }
    }
    const table = await runDocker(['compose', 'ls'], { timeout: 60000 })
    return table.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !/^NAME\s+STATUS/i.test(line))
      .map((line) => {
        const parts = line.split(/\s{2,}/)
        return {
          name: parts[0] ?? '',
          status: parts[1] ?? '',
          configFiles: parts[2] ?? '',
          workingDir: '',
          services: 0
        }
      })
      .filter((item) => item.name.length > 0)
  },

  async composeAction(
    project: string,
    action: 'up' | 'down' | 'restart' | 'pull',
    configFiles: string,
    profiles: string[] = []
  ): Promise<string> {
    const args = ['compose']
    const files = composeFileArgs(configFiles)
    if (files.length > 0) args.push(...files)
    else args.push('-p', project)
    for (const profile of profiles.map((item) => item.trim()).filter(Boolean)) {
      args.push('--profile', profile)
    }
    args.push(action)
    if (action === 'up') args.push('-d')
    return requireSuccess(await runDocker(args, { timeout: 600000 }))
  },

  async composeConfig(configFiles: string): Promise<ComposeProjectDetail> {
    const output = requireSuccess(
      await runDocker(['compose', ...composeFileArgs(configFiles), 'config', '--format', 'json'], {
        timeout: 60000
      })
    )
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(output) as Record<string, unknown>
    } catch {
      throw new Error('无法解析 Compose 配置输出')
    }
    const rawServices = (parsed.services ?? {}) as Record<string, Record<string, unknown>>
    const services: ComposeServiceInfo[] = Object.entries(rawServices).map(([name, raw]) => {
      const depends = raw.depends_on
      const dependsOn = Array.isArray(depends)
        ? depends.map((item) => String(item))
        : depends && typeof depends === 'object'
          ? Object.keys(depends as Record<string, unknown>)
          : []
      const environment: Record<string, string> = {}
      const rawEnv = raw.environment
      if (Array.isArray(rawEnv)) {
        for (const item of rawEnv) {
          const text = String(item)
          const index = text.indexOf('=')
          if (index > 0) environment[text.slice(0, index)] = text.slice(index + 1)
          else environment[text] = ''
        }
      } else if (rawEnv && typeof rawEnv === 'object') {
        for (const [key, value] of Object.entries(rawEnv as Record<string, unknown>)) {
          environment[key] = value === null || value === undefined ? '' : String(value)
        }
      }
      const ports = Array.isArray(raw.ports)
        ? (raw.ports as unknown[]).map((item) => {
            if (typeof item === 'string') return item
            if (item && typeof item === 'object') {
              const port = item as Record<string, unknown>
              const published = port.published === undefined ? '' : String(port.published)
              const target = port.target === undefined ? '' : String(port.target)
              return published ? `${published}:${target}` : target
            }
            return String(item)
          })
        : []
      return {
        name,
        image: String(raw.image ?? ''),
        profiles: Array.isArray(raw.profiles) ? (raw.profiles as unknown[]).map((item) => String(item)) : [],
        dependsOn,
        environment,
        ports,
        status: ''
      }
    })
    const profiles = Array.from(new Set(services.flatMap((item) => item.profiles))).filter(Boolean)
    return { name: String(parsed.name ?? ''), configFiles, services, profiles }
  },

  async readComposeEnv(configFiles: string): Promise<string> {
    return readTextFileAt(composeEnvPath(configFiles))
  },

  async writeComposeEnv(configFiles: string, content: string): Promise<void> {
    await writeTextFileAt(composeEnvPath(configFiles), content)
  },

  /** 在项目目录中查找常见 Compose 文件名，返回可直接用于部署的绝对路径 */
  async listComposeFilesInDirectory(directory: string): Promise<string[]> {
    const target = await resolveWslPath(directory.trim())
    if (!target) throw new Error('请选择 Compose 项目目录')
    const candidates = [
      'compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml',
      'docker-compose.override.yaml', 'docker-compose.override.yml'
    ]
    const script = 'base="$1"; shift; for name in "$@"; do if [ -f "$base/$name" ]; then printf "%s/%s\\n" "$base" "$name"; fi; done'
    const result = await runCommand(
      'wsl.exe',
      ['-d', store.getEffectiveConnection().distro, '-e', 'sh', '-c', script, 'sh', target, ...candidates],
      { timeout: 30000 }
    )
    if (result.code !== 0) throw new Error(result.stderr.trim() || '无法读取 Compose 项目目录')
    const files = result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    if (files.length === 0) throw new Error('该目录下未找到 compose.yaml / docker-compose.yml')
    return files
  },

  /**
   * 从本地配置文件部署 Compose 项目：自动把 Windows 路径转换为 WSL 路径，
   * 先执行 config --quiet 预检，再执行 docker compose up -d。
   */
  async deployCompose(options: ComposeDeployOptions): Promise<string> {
    const rawFiles = (options.configFiles ?? []).map((item) => String(item).trim()).filter(Boolean)
    if (rawFiles.length === 0) throw new Error('请至少选择一个 Compose 配置文件')
    const files = await Promise.all(rawFiles.map(resolveWslPath))

    const fallbackName = files[0]
      .replace(/\\/g, '/')
      .split('/')
      .filter(Boolean)
      .slice(-2, -1)[0] ?? 'wdm-compose'
    const projectName = safeComposeProjectName(options.projectName || fallbackName)
    const fileArgs = files.flatMap((file) => ['-f', file])
    const globalArgs = ['compose', ...fileArgs, '-p', projectName]
    const envFile = options.envFile?.trim()
    if (envFile) globalArgs.push('--env-file', await resolveWslPath(envFile))
    for (const profile of (options.profiles ?? []).map((item) => String(item).trim()).filter(Boolean)) {
      globalArgs.push('--profile', profile)
    }

    // 部署前先验证配置，错误信息比直接 up 更清晰
    const check = await runDocker([...globalArgs, 'config', '--quiet'], { timeout: 120000 })
    if (check.code !== 0) {
      throw new Error(check.stderr.trim() || check.stdout.trim() || 'Compose 配置检查失败')
    }

    const args = [...globalArgs, 'up', '-d']
    if (options.build) args.push('--build')
    if (options.pull) args.push('--pull', 'always')
    if (options.forceRecreate) args.push('--force-recreate')
    return requireSuccess(await runDocker(args, { timeout: 900000 }))
  },

  async listWsl(): Promise<WslDistro[]> {
    const result = await runCommand('wsl.exe', ['--list', '--verbose'], { timeout: 60000 })
    if (result.code !== 0) throw new Error(result.stderr || '无法获取 WSL 发行版列表')
    return result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /\d/.test(line))
      .map((line) => {
        const isDefault = line.startsWith('*')
        const parts = line.replace(/^\*\s*/, '').split(/\s+/)
        return {
          name: parts[0] ?? '',
          state: parts[1] ?? '',
          version: parts[2] ?? '',
          isDefault
        }
      })
      .filter((item) => item.name.length > 0)
  },

  /** 统一管理：列出宿主机全部 WSL 发行版（多发行版视图） */
  async listFleetWsl(): Promise<WslDistro[]> {
    return this.listWsl()
  },

  async setWslState(name: string, start: boolean): Promise<void> {
    const args = start ? ['-d', name, '-e', 'true'] : ['--terminate', name]
    const result = await runCommand('wsl.exe', args, { timeout: 60000 })
    requireSuccess(result)
  },

  async getWslStats(name: string): Promise<WslStats> {
    const script =
      "echo MEM=$(free -m | awk '/^Mem:/{print $2\",\"$3}'); " +
      "echo DISK=$(df -m / | awk 'NR==2{print $2\",\"$3}'); " +
      "echo LOAD=$(cut -d' ' -f1 /proc/loadavg)"
    const result = await runCommand('wsl.exe', ['-d', name, '-e', 'sh', '-c', script], { timeout: 60000 })
    requireSuccess(result)
    const values: Record<string, string> = {}
    for (const line of result.stdout.split(/\r?\n/)) {
      const index = line.indexOf('=')
      if (index > 0) values[line.slice(0, index).trim()] = line.slice(index + 1).trim()
    }
    const memory = (values.MEM ?? '0,0').split(',')
    const disk = (values.DISK ?? '0,0').split(',')
    return {
      distro: name,
      memTotalMb: parseCount(memory[0]),
      memUsedMb: parseCount(memory[1]),
      diskTotalMb: parseCount(disk[0]),
      diskUsedMb: parseCount(disk[1]),
      cpuLoad: Number.parseFloat(values.LOAD ?? '0') || 0
    }
  },

  async readBuildFile(
    projectId: string,
    file: 'dockerfile' | 'dockerignore' | 'script'
  ): Promise<string> {
    const project = store.getBuildProjects().find((item) => item.id === projectId)
    if (!project) throw new Error('镜像制作项目不存在')
    const target = projectFilePath(project, file)
    if (isWslPath(target)) {
      const result = await runCommand(
        'wsl.exe',
        ['-d', store.getEffectiveConnection().distro, '-e', 'cat', target],
        { timeout: 60000 }
      )
      return result.code === 0 ? result.stdout : ''
    }
    if (!fs.existsSync(target)) return ''
    return fs.readFileSync(target, 'utf8')
  },

  async writeBuildFile(
    projectId: string,
    file: 'dockerfile' | 'dockerignore' | 'script',
    content: string
  ): Promise<void> {
    const project = store.getBuildProjects().find((item) => item.id === projectId)
    if (!project) throw new Error('镜像制作项目不存在')
    const target = projectFilePath(project, file)
    if (isWslPath(target)) {
      const distro = store.getEffectiveConnection().distro
      const backup = await runCommand(
        'wsl.exe',
        ['-d', distro, '-e', 'sh', '-c', `[ -f "$1" ] && cp "$1" "$1.bak"`, 'sh', target],
        { timeout: 60000 }
      )
      if (backup.code !== 0) throw new Error(backup.stderr || '备份文件失败')
      const written = await runCommand(
        'wsl.exe',
        ['-d', distro, '-e', 'sh', '-c', `cat > "$1"`, 'sh', target],
        { timeout: 60000, input: content }
      )
      if (written.code !== 0) throw new Error(written.stderr || '写入文件失败')
      return
    }
    fs.mkdirSync(path.dirname(target), { recursive: true })
    if (fs.existsSync(target)) fs.copyFileSync(target, `${target}.bak`)
    fs.writeFileSync(target, content, 'utf8')
  },

  async startBuild(jobId: string, projectId: string, argOverrides?: BuildArgItem[]): Promise<void> {
    const project = store.getBuildProjects().find((item) => item.id === projectId)
    if (!project) throw new Error('镜像制作项目不存在')
    if (!project.directory.trim()) throw new Error('未设置项目目录')
    if (project.mode === 'dockerfile' && !project.imageTags.some((tag) => tag.trim())) {
      throw new Error('请至少填写一个目标镜像标签')
    }
    cancelledBuilds.delete(jobId)
    const startedAt = Date.now()
    const tags = project.imageTags.map((tag) => tag.trim()).filter(Boolean)
    const context = await resolveWslPath(project.directory)
    let cmd = ''
    let args: string[] = []

    if (project.mode === 'script') {
      const script = projectFilePath(project, 'script')
      const lower = script.toLowerCase()
      const extraArgs = splitCommand(project.scriptArgs.trim())
      if (!isWslPath(project.directory) && /\.(bat|cmd)$/.test(lower)) {
        cmd = 'cmd.exe'
        args = ['/c', `"${script}"`, ...tags.map((tag) => `"${tag}"`), ...extraArgs]
      } else if (!isWslPath(project.directory) && lower.endsWith('.ps1')) {
        cmd = 'powershell.exe'
        args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...tags, ...extraArgs]
      } else {
        const scriptWsl = await resolveWslPath(script)
        const parts = [...tags, ...extraArgs]
        const scriptCommand = `cd ${shQuote(context)} && bash ${shQuote(scriptWsl)} ${parts.map(shQuote).join(' ')}`
        cmd = 'wsl.exe'
        args = ['-d', store.getEffectiveConnection().distro, '-e', 'bash', '-c', scriptCommand]
      }
    } else {
      const dockerfile = await resolveWslPath(projectFilePath(project, 'dockerfile'))
      const effectiveArgs = argOverrides ?? project.buildArgs
      const buildArgs: string[] = ['build']
      for (const item of effectiveArgs) {
        if (item.key.trim()) buildArgs.push('--build-arg', `${item.key.trim()}=${item.value ?? ''}`)
      }
      if (project.target.trim()) buildArgs.push('--target', project.target.trim())
      if (project.platform.trim()) buildArgs.push('--platform', project.platform.trim())
      if (project.noCache) buildArgs.push('--no-cache')
      if (project.pull) buildArgs.push('--pull')
      for (const tag of tags) buildArgs.push('-t', tag)
      buildArgs.push('-f', dockerfile, context)
      const invocation = dockerInvocation(buildArgs)
      cmd = invocation.cmd
      args = invocation.args
    }

    const baseCwd = isWslPath(project.directory) ? undefined : project.directory
    startJob(jobId, 'progress', cmd, args, { cwd: baseCwd }, async (code, output) => {
      const cancelled = cancelledBuilds.delete(jobId)
      const success = code === 0 && !cancelled
      let log = output
      if (success && project.postAction === 'run' && tags[0]) {
        sendEvent({ type: 'progress', jobId, data: '\n[构建后] 正在启动容器...\n' })
        try {
          const name = safeContainerName(project.postRunName || `${project.name}-${Date.now()}`)
          const id = await this.createContainer({
            image: tags[0],
            name,
            ports: project.postRunPorts.filter(Boolean),
            volumes: [],
            env: project.postRunEnv.filter(Boolean),
            network: '',
            restartPolicy: '',
            command: '',
            privileged: false
          })
          log += `\n[构建后] 容器 ${name} 已启动 (${id})\n`
          sendEvent({ type: 'progress', jobId, data: `[构建后] 容器 ${name} 已启动 (${id})\n` })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          log += `\n[构建后] 启动容器失败: ${message}\n`
          sendEvent({ type: 'progress', jobId, data: `[构建后] 启动容器失败: ${message}\n` })
        }
      } else if (success && project.postAction === 'push') {
        const image = project.postPushImage.trim() || tags[0]
        if (image) {
          sendEvent({ type: 'progress', jobId, data: `\n[构建后] 正在推送镜像 ${image}...\n` })
          try {
            const result = await runDocker(['push', image], { timeout: 600000 })
            const detail = `${result.stdout}\n${result.stderr}`.trim()
            log += `\n[构建后] 推送 ${image}\n${detail}\n`
            sendEvent({ type: 'progress', jobId, data: detail ? `${detail}\n` : '' })
            if (result.code !== 0) throw new Error(detail || '推送失败')
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            log += `\n[构建后] 推送镜像失败: ${message}\n`
            sendEvent({ type: 'progress', jobId, data: `[构建后] 推送镜像失败: ${message}\n` })
          }
        }
      }
      const record: BuildRecord = {
        id: randomUUID(),
        projectId: project.id,
        projectName: project.name,
        time: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        ok: success,
        cancelled,
        tags,
        mode: project.mode,
        log: log.slice(0, 60000)
      }
      store.addBuildRecord(record)
      store.saveBuildProject({
        ...project,
        lastBuildAt: record.time,
        lastBuildOk: success
      })
      store.addHistory({
        id: randomUUID(),
        time: record.time,
        action: cancelled ? '取消镜像制作' : '制作 Docker 镜像',
        target: project.name,
        ok: success,
        detail: `${tags.join(', ')} · ${(record.durationMs / 1000).toFixed(1)}s${success ? '' : ` · ${log.slice(-200)}`}`
      })
    })
  },

  cancelBuild(jobId: string): void {
    cancelledBuilds.add(jobId)
    stopJob(jobId)
  },

  listBuildRecords(projectId: string): BuildRecord[] {
    return store.getBuildRecords(projectId)
  },

  clearBuildRecords(projectId: string): void {
    store.clearBuildRecords(projectId)
  },

  getScanStatus(): Promise<ScanStatus> {
    return scanStatus()
  },

  async installTrivy(jobId: string): Promise<void> {
    const settings = store.getEffectiveConnection()
    const prepared = await runCommand(
      'wsl.exe',
      ['-d', settings.distro, '-e', 'sh', '-c', 'cat > /tmp/wdm-trivy-install.sh'],
      { input: trivyInstallScript, timeout: 30000 }
    )
    if (prepared.code !== 0) {
      throw new Error(prepared.stderr.trim() || '无法写入 Trivy 安装脚本')
    }
    startJob(
      jobId,
      'log',
      'wsl.exe',
      ['-d', settings.distro, '-e', 'sh', '/tmp/wdm-trivy-install.sh'],
      { timeout: 10 * 60 * 1000 },
      (code, output) => {
        if (code === 0) {
          const matched = /^TRIVY_PATH=(.+)$/m.exec(output)
          if (matched?.[1]) store.setScanConfig({ trivyPath: matched[1].trim() })
          sendEvent({ type: 'notice', jobId, data: 'Trivy 安装完成，可以开始扫描镜像' })
        } else {
          const message = scanErrorFromOutput(output, code)
          sendEvent({ type: 'notice', jobId, data: `Trivy 安装失败：${message}` })
        }
      }
    )
  },

  async scanImage(jobId: string, image: string, imageId: string): Promise<void> {
    const status = await scanStatus()
    if (!status.installed) {
      throw new Error(`未检测到 Trivy，请先安装或配置可执行文件路径（${status.message}）`)
    }
    const given = String(image || '').trim()
    const id = String(imageId || '').trim()
    const ref = given && !given.startsWith('<none>') ? given : id
    if (!ref) throw new Error('未指定要扫描的镜像')
    let target = ref
    if (!given || given.startsWith('<none>')) {
      const resolved = await runDocker(['inspect', '--format', '{{.Id}}', ref], {
        timeout: 30000,
        priority: true
      })
      if (resolved.code === 0 && resolved.stdout.trim()) target = resolved.stdout.trim()
    }
    const invocation = await scannerInvocation([
      'image',
      '--format',
      'json',
      '--quiet',
      '--no-progress',
      target
    ])
    const startedAt = Date.now()
    startJob(
      jobId,
      'log',
      invocation.cmd,
      invocation.args,
      // Trivy 的 JSON 报告可能非常大，只推送 stderr 进度日志，报告本身留给完成回调解析。
      { timeout: 10 * 60 * 1000, eventStream: 'stderr' },
      (code, output) => {
        let error = ''
        let counts = emptyScanCounts()
        let vulnerabilities: ScanVulnerability[] = []
        if (code !== 0) {
          error = scanErrorFromOutput(output, code)
        } else {
          try {
            const parsed = parseTrivyReport(output)
            counts = parsed.counts
            vulnerabilities = parsed.vulnerabilities
            const ignores = new Set(store.getScanIgnores().map((item) => item.trim().toUpperCase()))
            if (ignores.size > 0) {
              vulnerabilities = vulnerabilities.filter((item) => !ignores.has(item.id.trim().toUpperCase()))
              counts = emptyScanCounts()
              for (const item of vulnerabilities) counts[item.severity] += 1
            }
          } catch (parseError) {
            error = parseError instanceof Error ? parseError.message : String(parseError)
          }
        }
        const total = scanSeverities.reduce((sum, key) => sum + counts[key], 0)
        const record: ScanRecord = {
          id: jobId,
          image: given && !given.startsWith('<none>') ? given : id || ref,
          imageId: id,
          time: new Date().toISOString(),
          durationMs: Date.now() - startedAt,
          ok: !error,
          error,
          counts,
          vulnerabilities: vulnerabilities.slice(0, 500)
        }
        store.addScanRecord(record)
        sendEvent({
          type: 'notice',
          jobId,
          data: error ? `扫描失败：${error}` : `扫描完成：发现 ${total} 个已知漏洞`
        })
      }
    )
  },

  listScanRecords(): ScanRecord[] {
    return store.getScanRecords()
  },

  clearScanRecords(): void {
    store.clearScanRecords()
  },

  exportScanReport(recordId: string, format: ScanReportFormat, filePath: string): void {
    const record = store.getScanRecords().find((item) => item.id === recordId)
    if (!record) throw new Error('扫描记录不存在')
    const target = String(filePath || '').trim()
    if (!target) throw new Error('未指定导出路径')
    const content = format === 'json'
      ? JSON.stringify({
          image: record.image,
          imageId: record.imageId,
          scannedAt: record.time,
          durationMs: record.durationMs,
          ok: record.ok,
          error: record.error || undefined,
          counts: record.counts,
          vulnerabilities: record.vulnerabilities
        }, null, 2)
      : format === 'sarif'
        ? JSON.stringify(buildSarifReport(record), null, 2)
        : JSON.stringify(buildSpdxReport(record), null, 2)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content, 'utf8')
  },

  /** 企业部署：读取内置离线资源目录（trivy Linux 二进制与说明） */
  getOfflineAssets(): { path: string; trivy: boolean; readme: boolean } {
    const base = path.join(process.resourcesPath, 'offline')
    return {
      path: base,
      trivy: fs.existsSync(path.join(base, 'trivy')),
      readme: fs.existsSync(path.join(base, 'README.txt'))
    }
  },

  /** 把随包提供的离线 Trivy 二进制安装到 WSL，并设为扫描路径 */
  async installOfflineTrivy(): Promise<{ path: string; version: string }> {
    const base = path.join(process.resourcesPath, 'offline')
    const source = path.join(base, 'trivy')
    if (!fs.existsSync(source)) throw new Error('安装包中未找到离线 Trivy 二进制，请先把 trivy 放到 resources/offline/trivy 后重新打包，或使用一键安装。')
    const settings = store.getEffectiveConnection()
    const targetDir = `${process.env.USERPROFILE?.replace(/\\/g, '/') ?? '/mnt/c/Users/Public'}/.wdm/trivy`
    const wslTarget = await resolveWslPath(targetDir)
    const prepared = await runCommand(
      'wsl.exe',
      ['-d', settings.distro, '-e', 'sh', '-c', `mkdir -p ${shQuote(wslTarget)}`],
      { timeout: 30000 }
    )
    if (prepared.code !== 0) throw new Error(prepared.stderr.trim() || '无法创建 WSL 目标目录')
    // 二进制文件用 base64 传输，避免 utf8 解码损坏字节
    const copied = await runCommand(
      'wsl.exe',
      ['-d', settings.distro, '-e', 'sh', '-c', `base64 -d > ${shQuote(`${wslTarget}/trivy`)}`],
      { input: fs.readFileSync(source).toString('base64'), timeout: 60000 }
    )
    if (copied.code !== 0) throw new Error(copied.stderr.trim() || '复制离线 Trivy 失败')
    const chmod = await runCommand(
      'wsl.exe',
      ['-d', settings.distro, '-e', 'chmod', '+x', `${wslTarget}/trivy`],
      { timeout: 30000 }
    )
    if (chmod.code !== 0) throw new Error(chmod.stderr.trim() || '设置 Trivy 可执行权限失败')
    const scanPath = `${targetDir}/trivy`
    store.setScanConfig({ trivyPath: scanPath })
    const verify = await runCommand('wsl.exe', ['-d', settings.distro, '-e', scanPath, '--version'], { timeout: 30000 })
    const version = stripAnsi(verify.stdout).trim().split(/\r?\n/)[0] ?? ''
    return { path: scanPath, version }
  },

  async readWslConfig(): Promise<string> {
    const target = path.join(os.homedir(), '.wslconfig')
    if (!fs.existsSync(target)) return ''
    return fs.readFileSync(target, 'utf8')
  },

  async writeWslConfig(content: string): Promise<void> {
    const target = path.join(os.homedir(), '.wslconfig')
    if (fs.existsSync(target)) {
      fs.copyFileSync(target, `${target}.bak`)
    }
    fs.writeFileSync(target, content, 'utf8')
  },

  async getWslVhdPath(name: string): Promise<string> {
    const safe = name.replace(/[^A-Za-z0-9._+-]/g, '')
    if (!safe) throw new Error('发行版名称无效')
    const script =
      'Get-ChildItem -Path "$env:LOCALAPPDATA\\Packages" -Recurse -Filter ext4.vhdx -ErrorAction SilentlyContinue ' +
      `| Where-Object { $_.FullName -like "*${safe}*" } ` +
      '| Select-Object -First 1 -ExpandProperty FullName'
    const result = await runCommand('powershell.exe', ['-NoProfile', '-Command', script], { timeout: 60000 })
    return result.stdout.trim()
  },

  async compactWslVhd(name: string): Promise<string> {
    const vhd = await this.getWslVhdPath(name)
    if (!vhd) throw new Error('未找到该发行版的 ext4.vhdx，可能不是默认存储位置')
    requireSuccess(await runCommand('wsl.exe', ['--shutdown'], { timeout: 120000 }))
    const script = `select vdisk file="${vhd}"\nattach vdisk readonly\ncompact vdisk\ndetach vdisk\nexit\n`
    requireSuccess(await runCommand('diskpart', [], { input: script, timeout: 600000 }))
    return vhd
  },

  async backupWslDistro(name: string, filePath: string): Promise<void> {
    const wslPath = await toWslPath(filePath)
    requireSuccess(await runCommand('wsl.exe', ['--export', name, wslPath], { timeout: 600000 }))
  },

  async restoreWslDistro(name: string, installDir: string, tarPath: string): Promise<void> {
    const wslDir = await toWslPath(installDir)
    const wslTar = await toWslPath(tarPath)
    requireSuccess(
      await runCommand('wsl.exe', ['--import', name, wslDir, wslTar, '--version', '2'], { timeout: 600000 })
    )
  }
}

export type Service = typeof service
export type ServiceEvent = AppEvent
export type ServiceSettings = AppSettings
