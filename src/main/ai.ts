import type {
  AiAnalysisContext,
  AiChatMessage,
  AiChatResult,
  AiConfig,
  AiModelOption,
  AiProvider
} from '../shared/types'
import { spawn, type ChildProcess } from 'node:child_process'
import { describeAiModules } from '../shared/aiModules'
import { dockerInvocation, prepareSshIdentity, sendEvent, terminate } from './exec'
import { service } from './service'
import { store } from './store'

const DEFAULT_SYSTEM_PROMPT = [
  '你是 WSL Docker 管理器内置的运维助手，熟悉 Docker、WSL、容器编排与 Linux 排障。',
  '回答使用简体中文，语气专业简洁，优先给出可执行的命令或步骤。',
  '分析日志时先指出关键错误与根因，再给出修复建议；分析漏洞时说明风险、影响范围与升级或缓解方案。',
  '当用户从页面带入日志、报错或扫描结果要求分析时，这些材料是本次回答的首要事实来源：先定位原文中的关键错误，再分析原因和给出处理建议，不要转移到无关主题。',
  '不确定的结论要明确标注，不要臆造命令或版本信息。',
  '你可以调用 run_docker_command 工具执行只读 Docker 命令来核实实时状态（详见工具说明）。仅在问题明确要求实时数据、或带入材料不足以判断时调用；用户只是要求分析已有错误文本时，直接基于文本回答，不要调用工具。'
].join('\n')

/** 单次送入模型的上下文上限，避免日志/漏洞明细过大导致请求失败 */
const MAX_CONTEXT_CHARS = 24000

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: ToolCallRequest[]
  tool_call_id?: string
}

interface ToolCallRequest {
  id: string
  name: string
  arguments: string
}

/** 最多连续执行的工具轮次，避免模型反复调用工具 */
const MAX_TOOL_ROUNDS = 6

/**
 * 只读命令白名单：仅允许查询类 docker 子命令，禁止任何会改变状态的操作。
 * 每个条目是子命令首词，args 由模型给出，但仍在此做二次校验。
 */
const READ_ONLY_DOCKER_COMMANDS = new Set([
  'ps', 'images', 'inspect', 'logs', 'stats', 'info', 'version',
  'network', 'volume', 'compose', 'system', 'image', 'container',
  'config', 'context', 'plugin', 'node', 'search'
])

/** 这些子命令本身只读，但其二级动词可能改变状态，需另行拦截 */
const MUTATING_PATTERNS = /\b(rm|rmi|prune|stop|start|restart|kill|pause|unpause|up|down|create|run|build|push|pull|tag|exec|commit|cp|rename|update|deploy|scale|down|login|logout|save|load|import|export|system\s+prune)\b/i

/** 暴露给界面展示的只读命令白名单 */
export function getAiToolPolicy(): { commands: string[]; blockedPattern: string } {
  return { commands: [...READ_ONLY_DOCKER_COMMANDS].sort(), blockedPattern: MUTATING_PATTERNS.source }
}

function describeToolPlan(args: string[]): string[] {
  const first = args[0] ?? 'unknown'
  const rest = args.slice(1).join(' ')
  return [
    `读取 docker ${first} 的实时数据`,
    rest ? `参数：${rest}` : '使用默认参数',
    '仅读取，不修改容器、镜像或宿主机状态'
  ]
}

const controllers = new Map<string, AbortController>()
/** toolId -> 子进程 */
const runningToolJobs = new Map<string, ChildProcess>()
/** jobId -> 该对话下所有 toolId */
const jobTools = new Map<string, Set<string>>()

function chatEndpoint(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '')
  if (!base) throw new Error('请先填写 API 地址')
  if (/\/chat\/completions$/.test(base)) return base
  return `${base}/chat/completions`
}

function modelsEndpoint(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '')
  if (!base) throw new Error('请先填写 API 地址')
  if (/\/models$/.test(base)) return base
  if (/\/chat\/completions$/.test(base)) return base.replace(/\/chat\/completions$/, '/models')
  return `${base}/models`
}

function friendlyError(status: number, body: string): Error {
  if (status === 401) return new Error('API 密钥无效或已过期，请检查设置中的密钥')
  if (status === 403) return new Error('没有权限访问该接口，请检查账号权限或模型开通状态')
  if (status === 404) return new Error('接口地址不正确，请检查 API 地址（通常需以 /v1 结尾）')
  if (status === 429) return new Error('请求过于频繁或额度不足，请稍后重试')
  if (status >= 500) return new Error(`模型服务暂时不可用（HTTP ${status}）`)
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string }; message?: string }
    if (parsed.error?.message) return new Error(parsed.error.message)
    if (parsed.message) return new Error(parsed.message)
  } catch {
    // 非 JSON 响应时使用下面的兜底文案
  }
  return new Error(`模型服务返回错误（HTTP ${status}）`)
}

function authHeaders(provider: AiProvider): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  // Ollama 等本地服务无需密钥，未填写时不发送 Authorization
  if (provider.apiKey.trim()) headers.Authorization = `Bearer ${provider.apiKey.trim()}`
  return headers
}

/** 解析 providerId::model 引用；未指定时使用配置中的 activeModel */
function resolveModel(config: AiConfig, modelRef?: string): { provider: AiProvider; model: string } {
  const ref = (modelRef || config.activeModel || '').trim()
  if (!ref) throw new Error('尚未选择模型，请先在设置中配置服务商并勾选模型')
  const separator = ref.indexOf('::')
  if (separator <= 0) throw new Error('模型引用格式不正确，请重新选择模型')
  const providerId = ref.slice(0, separator)
  const model = ref.slice(separator + 2)
  const provider = config.providers.find((item) => item.id === providerId)
  if (!provider) throw new Error('所选服务商不存在，请到设置中重新配置')
  if (!provider.enabled) throw new Error('所选服务商已停用，请到设置中启用')
  if (!model) throw new Error('模型名称为空，请重新选择模型')
  return { provider, model }
}

/** 汇总所有已启用服务商中用户勾选的模型，供下拉选择 */
export function listAiModels(): AiModelOption[] {
  const config = store.getAiRawConfig()
  const options: AiModelOption[] = []
  for (const provider of config.providers) {
    if (!provider.enabled) continue
    for (const model of provider.selectedModels) {
      options.push({
        value: `${provider.id}::${model}`,
        label: `${provider.name} / ${model}`,
        providerId: provider.id,
        providerName: provider.name,
        model
      })
    }
  }
  return options
}

/**
 * 从 OpenAI 兼容 /models 接口拉取模型列表。
 * 兼容 { data: [{id}] } 与 Ollama 的 { models: [{name}] } 两种响应。
 */
export async function fetchAiModels(providerId: string): Promise<string[]> {
  const config = store.getAiRawConfig()
  const provider = config.providers.find((item) => item.id === providerId)
  if (!provider) throw new Error('服务商不存在')
  if (!provider.baseUrl.trim()) throw new Error('请先填写 API 地址')

  const response = await fetch(modelsEndpoint(provider.baseUrl), {
    method: 'GET',
    headers: authHeaders(provider)
  })
  if (!response.ok) throw friendlyError(response.status, await response.text())
  const text = await response.text()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('模型服务返回的列表不是有效 JSON')
  }
  const payload = parsed as {
    data?: Array<{ id?: string }>
    models?: Array<{ name?: string; model?: string }>
  }
  const models = Array.isArray(payload.data)
    ? payload.data.map((item) => String(item?.id ?? '').trim())
    : Array.isArray(payload.models)
      ? payload.models.map((item) => String(item?.name ?? item?.model ?? '').trim())
      : []
  const unique = Array.from(new Set(models.filter(Boolean)))
  if (!unique.length) throw new Error('未获取到可用模型，请检查 API 地址或手动填写模型名')
  store.saveAiProviderModels(providerId, unique)
  return unique
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

/** 给单个数据源加超时，避免某条 Docker 命令卡住整个对话 */
function withTimeout<T>(task: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    task.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))
  ])
}

/** 提供给模型的工具定义（OpenAI function calling 格式） */
const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'run_docker_command',
      description:
        '执行只读 Docker 命令以获取真实数据。当用户明确询问容器数量、资源占用、镜像列表、网络、日志、健康状态等实时信息时调用。仅允许查询类命令，禁止任何修改、删除、启停操作。若用户已提供日志或错误信息、只是要求分析原因，则不要调用此工具，直接基于文本分析。',
      parameters: {
        type: 'object',
        properties: {
          args: {
            type: 'array',
            items: { type: 'string' },
            description: 'docker 之后的命令参数数组，例如 ["ps", "-a"]、["stats", "--no-stream"]、["logs", "--tail", "50", "my-container"]'
          },
          reason: {
            type: 'string',
            description: '简要说明为什么执行该命令，会展示给用户'
          }
        },
        required: ['args', 'reason']
      }
    }
  }
]

/** 校验模型给出的 docker 参数是否属于只读白名单 */
function validateDockerArgs(args: unknown): string[] {
  if (!Array.isArray(args) || !args.length) throw new Error('命令参数为空')
  const parts = args.map((item) => String(item).trim()).filter(Boolean)
  if (!parts.length) throw new Error('命令参数为空')
  const first = parts[0].toLowerCase()
  if (!READ_ONLY_DOCKER_COMMANDS.has(first)) {
    throw new Error(`不允许执行 docker ${first}：仅支持只读查询命令（ps/images/inspect/logs/stats/info/network/volume/compose 等）`)
  }
  const joined = parts.join(' ')
  if (MUTATING_PATTERNS.test(joined)) {
    throw new Error('命令中包含会修改状态的操作，出于安全考虑已拒绝执行')
  }
  if (/[;&|`$<>]/.test(joined)) {
    throw new Error('命令中包含 Shell 特殊符号，出于安全考虑已拒绝执行')
  }
  return parts.slice(0, 12)
}

/** 判断命令是否会持续输出实时数据（需要长驻与停止按钮） */
function isStreamingCommand(args: string[]): boolean {
  const joined = args.join(' ').toLowerCase()
  if (/\b(follow|-f|--follow)\b/.test(joined)) return true
  if (/^stats\b/.test(joined) && !/--no-stream|-no-stream/.test(joined)) return true
  return false
}

const MAX_TOOL_OUTPUT = 8000
/** 流式命令最长运行时间，超过后主动终止，防止无限输出 */
const STREAMING_TOOL_TIMEOUT = 45000
const NORMAL_TOOL_TIMEOUT = 30000

/**
 * 执行一条 AI 请求的只读 docker 命令。
 * 输出通过 aiTool 事件实时推送（start/output/end），供前端展示命令卡片与停止按钮。
 * 用户点击停止时 abort signal，进程树被强制终止并推送 stopped 状态。
 */
async function executeToolCall(
  jobId: string,
  toolId: string,
  args: string[],
  reason: string,
  signal: AbortSignal
): Promise<{ output: string; ok: boolean; stopped: boolean }> {
  const command = `docker ${args.join(' ')}`
  const streaming = isStreamingCommand(args)
  try {
    const effective = store.getEffectiveConnection()
    if (effective.mode === 'ssh') await prepareSshIdentity(effective)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return { output: `SSH 私钥配置失败：${detail}`, ok: false, stopped: false }
  }
  sendEvent({
    type: 'aiTool',
    jobId,
    data: JSON.stringify({
      toolId,
      command,
      reason,
      streaming,
      plan: describeToolPlan(args),
      allowed: true,
      risk: 'low'
    }),
    tool: 'start'
  })

  const { cmd, args: fullArgs } = dockerInvocation(args)
  let output = ''
  let stopped = false
  let settled = false

  const result = await new Promise<{ code: number }>((resolve) => {
    const child: ChildProcess = spawn(cmd, fullArgs, { windowsHide: true, shell: false })
    runningToolJobs.set(toolId, child)
    if (!jobTools.has(jobId)) jobTools.set(jobId, new Set())
    jobTools.get(jobId)!.add(toolId)

    const clean = (value: Buffer): string => value.toString('utf8').replace(/\0/g, '')
    const pushOutput = (chunk: Buffer): void => {
      const text = clean(chunk)
      if (!text || settled) return
      output += text
      // 实时增量推送；累积到上限后停止追加，避免大输出拖垮渲染层
      if (output.length <= MAX_TOOL_OUTPUT * 2) {
        sendEvent({ type: 'aiTool', jobId, data: text, tool: 'output' })
      }
    }
    child.stdout?.on('data', pushOutput)
    child.stderr?.on('data', pushOutput)

    const timeout = setTimeout(() => {
      stopped = true
      terminate(child)
    }, streaming ? STREAMING_TOOL_TIMEOUT : NORMAL_TOOL_TIMEOUT)

    const finish = (code: number): void => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      signal.removeEventListener('abort', onAbort)
      runningToolJobs.delete(toolId)
      jobTools.get(jobId)?.delete(toolId)
      resolve({ code })
    }
    const onAbort = (): void => {
      if (settled) return
      stopped = true
      terminate(child)
      // 给进程一点时间退出，避免长时间无响应
      setTimeout(() => finish(-1), 400)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    child.on('close', (code) => finish(code ?? -1))
    child.on('error', () => finish(-1))
  })

  const text = output.slice(0, MAX_TOOL_OUTPUT).trim()
  const ok = !stopped && result.code === 0
  sendEvent({
    type: 'aiTool',
    jobId,
    data: JSON.stringify({ toolId, ok, stopped, code: result.code, output: text }),
    tool: 'end'
  })
  return { output: text, ok, stopped }
}

/** 用户主动停止某条正在运行的命令；结束命令后同时终止本轮对话 */
export function stopAiTool(jobId: string, toolId: string): void {
  const child = runningToolJobs.get(toolId)
  if (child) {
    terminate(child)
    runningToolJobs.delete(toolId)
    jobTools.get(jobId)?.delete(toolId)
    // 流式数据命令被停止即视为本轮对话结束
    stopAiChat(jobId)
  } else {
    // 进程已结束或尚未注册，直接结束对话
    stopAiChat(jobId)
  }
}

/**
 * 按选中的模块拉取应用实时数据，生成结构化快照文本。
 * 每个数据源失败或超时都用占位说明降级，不影响其它模块。
 */
async function buildModuleDataSnapshot(modules: string[] | undefined): Promise<string> {
  if (!modules?.length) return ''
  const sections: string[] = []
  const need = (key: string): boolean => modules.includes(key)

  // 容器管理：运行中容器数量 + 每个容器的资源占用
  if (need('containers')) {
    const [allResult, statsResult] = await Promise.all([
      withTimeout(service.listContainers(true), 12000, null),
      withTimeout(service.getStats(), 12000, null)
    ])
    const containers = allResult
    const stats = statsResult
    if (!containers) {
      sections.push('【容器管理】当前无法获取容器列表（Docker 连接可能不可用）。')
    } else {
      const running = containers.filter((item) => item.state === 'running')
      const lines = [
        `【容器管理】容器总数 ${containers.length}，运行中 ${running.length}。`,
        running.length
          ? `运行中容器：${running.map((item) => `${item.name}（镜像 ${item.image}，状态 ${item.status}）`).join('；')}`
          : '当前没有运行中的容器。'
      ]
      if (stats && stats.length) {
        lines.push('资源占用（运行中容器实时数据）：')
        for (const item of stats.slice(0, 40)) {
          lines.push(
            `- ${item.name}：CPU ${item.cpuPercent.toFixed(2)}%，内存 ${formatBytes(item.memUsage)} / ${formatBytes(item.memLimit)}（${item.memPercent.toFixed(1)}%），网络 收 ${formatBytes(item.netRx)} / 发 ${formatBytes(item.netTx)}，磁盘 读 ${formatBytes(item.blockRead)} / 写 ${formatBytes(item.blockWrite)}`
          )
        }
        if (stats.length > 40) lines.push(`…（另有 ${stats.length - 40} 个容器未列出）`)
      } else {
        lines.push('资源占用数据暂不可用（docker stats 未返回数据）。')
      }
      sections.push(lines.join('\n'))
    }
  }

  // 总览监控：引擎信息 + 资源汇总 + 磁盘占用
  if (need('dashboard')) {
    const [infoResult, statsResult, diskResult] = await Promise.all([
      withTimeout(service.getSystemInfo(), 12000, null),
      withTimeout(service.getStats(), 12000, null),
      withTimeout(service.getDiskUsage(), 12000, null)
    ])
    const info = infoResult
    const lines: string[] = ['【总览监控】']
    if (info) {
      lines.push(
        `Docker ${info.serverVersion}，系统 ${info.os} / ${info.arch}，CPU ${info.cpus} 核，内存 ${formatBytes(info.memory)}。`
      )
      lines.push(
        `镜像 ${info.images} 个，容器 ${info.containers} 个（运行中 ${info.containersRunning}），数据卷 ${info.volumes} 个。`
      )
    } else {
      lines.push('Docker 引擎信息暂不可用。')
    }
    if (statsResult?.length) {
      const cpu = statsResult.reduce((sum, item) => sum + item.cpuPercent, 0)
      const mem = statsResult.reduce((sum, item) => sum + item.memUsage, 0)
      lines.push(`运行中容器 ${statsResult.length} 个，合计 CPU ${cpu.toFixed(2)}%，合计内存占用 ${formatBytes(mem)}。`)
    }
    if (diskResult?.length) {
      lines.push(
        `磁盘占用：${diskResult
          .map((item) => `${item.type} ${formatBytes(item.size)}（可回收 ${formatBytes(item.reclaimable)}）`)
          .join('；')}。`
      )
    }
    sections.push(lines.join('\n'))
  }

  // 镜像管理
  if (need('images')) {
    const images = await withTimeout(service.listImages(), 12000, null)
    if (!images) {
      sections.push('【镜像管理】当前无法获取镜像列表。')
    } else {
      const lines = [`【镜像管理】本地镜像 ${images.length} 个，合计占用 ${formatBytes(images.reduce((sum, item) => sum + item.sizeBytes, 0))}。`]
      for (const item of images.slice(0, 40)) {
        lines.push(`- ${item.repository}:${item.tag}，${formatBytes(item.sizeBytes)}，关联容器 ${item.containers}`)
      }
      if (images.length > 40) lines.push(`…（另有 ${images.length - 40} 个镜像未列出）`)
      sections.push(lines.join('\n'))
    }
  }

  // 网络管理
  if (need('networks')) {
    const networks = await withTimeout(service.listNetworks(), 12000, null)
    sections.push(
      networks
        ? `【网络管理】共 ${networks.length} 个网络：${networks
            .slice(0, 30)
            .map((item) => `${item.name}（${item.driver}，${item.subnet || '无子网'}，连接容器 ${item.containers}）`)
            .join('；')}。`
        : '【网络管理】当前无法获取网络列表。'
    )
  }

  // 数据卷
  if (need('volumes')) {
    const volumes = await withTimeout(service.listVolumes(), 12000, null)
    sections.push(
      volumes
        ? `【数据卷】共 ${volumes.length} 个：${volumes
            .slice(0, 30)
            .map((item) => `${item.name}（${formatBytes(item.sizeBytes)}）`)
            .join('；')}。`
        : '【数据卷】当前无法获取数据卷列表。'
    )
  }

  // Compose 项目
  if (need('compose')) {
    const projects = await withTimeout(service.listCompose(), 12000, null)
    sections.push(
      projects
        ? `【Compose 项目】共 ${projects.length} 个：${projects
            .slice(0, 30)
            .map((item) => `${item.name}（${item.status}，${item.services} 个服务）`)
            .join('；')}。`
        : '【Compose 项目】当前无法获取项目列表。'
    )
  }

  // 镜像制作项目
  if (need('builds')) {
    const projects = store.getBuildProjects()
    const lines = [`【镜像制作】共 ${projects.length} 个构建项目：${projects
      .slice(0, 30)
      .map((item) => `${item.name}（目录 ${item.directory || '未设置'}）`)
      .join('；')}。`]
    sections.push(lines.join('\n'))
  }

  // WSL 联动
  if (need('wsl')) {
    const distros = await withTimeout(service.listWsl(), 12000, null)
    sections.push(
      distros
        ? `【WSL 联动】共 ${distros.length} 个发行版：${distros
            .map((item) => `${item.name}（${item.state}${item.isDefault ? '，默认' : ''}）`)
            .join('；')}。`
        : '【WSL 联动】当前无法获取发行版列表。'
    )
  }

  // 漏洞扫描：只取汇总，明细过多
  if (need('scan')) {
    const records = store.getScanRecords()
    if (records.length) {
      const latest = records[0]
      const total = Object.values(latest.counts).reduce((sum, value) => sum + value, 0)
      sections.push(
        `【漏洞扫描】历史扫描 ${records.length} 次，最近一次镜像 ${latest.image || latest.imageId}，${latest.ok ? `漏洞总数 ${total}（严重 ${latest.counts.CRITICAL}，高危 ${latest.counts.HIGH}，中危 ${latest.counts.MEDIUM}，低危 ${latest.counts.LOW}）` : `扫描失败：${latest.error}`}。`
      )
    } else {
      sections.push('【漏洞扫描】暂无扫描记录。')
    }
  }

  // 操作历史
  if (need('history')) {
    const history = store.getHistory()
    sections.push(
      history.length
        ? `【操作历史】最近 ${Math.min(history.length, 20)} 条：${history
            .slice(0, 20)
            .map((item) => `${item.time} ${item.action} ${item.target}（${item.ok ? '成功' : '失败'}）`)
            .join('；')}。`
        : '【操作历史】暂无操作记录。'
    )
  }

  // 磁盘清理：可回收空间概览
  if (need('cleanup')) {
    const overview = await withTimeout(service.getCleanupOverview(), 12000, null)
    if (overview) {
      sections.push(
        `【磁盘清理】可回收概览：悬空镜像 ${overview.images.count} 个（${formatBytes(overview.images.bytes)}），停止容器 ${overview.containers.count} 个，未用网络 ${overview.networks.count} 个，未用数据卷 ${overview.volumes.count} 个（${formatBytes(overview.volumes.bytes)}），构建缓存 ${formatBytes(overview.buildCache.bytes)}。`
      )
    } else {
      sections.push('【磁盘清理】当前无法获取可回收空间数据。')
    }
  }

  // 定时任务
  if (need('tasks')) {
    const tasks = store.listTasks()
    sections.push(
      tasks.length
        ? `【定时任务】共 ${tasks.length} 个：${tasks
            .slice(0, 30)
            .map((item) => `${item.name}（${item.action}，每 ${item.intervalMinutes} 分钟，${item.enabled ? '已启用' : '已停用'}，${item.lastRunAt ? `上次 ${item.lastRunAt}` : '未执行'}）`)
            .join('；')}。`
        : '【定时任务】暂无定时任务。'
    )
  }

  if (!sections.length) return ''
  const text = `以下是应用当前界面的实时数据快照（采集时间 ${new Date().toLocaleString('zh-CN')}），请基于这些真实数据回答用户问题；若数据不可用，请如实说明，不要编造：\n\n${sections.join('\n\n')}`
  return text.length > MAX_CONTEXT_CHARS
    ? `${text.slice(0, MAX_CONTEXT_CHARS)}\n…（数据快照过长已截断）`
    : text
}

async function buildMessages(
  config: AiConfig,
  history: AiChatMessage[],
  context?: AiAnalysisContext,
  modules?: string[]
): Promise<ChatMessage[]> {
  const messages: ChatMessage[] = [
    { role: 'system', content: config.systemPrompt.trim() || DEFAULT_SYSTEM_PROMPT }
  ]
  const hasContext = Boolean(context?.content?.trim())
  const moduleHint = describeAiModules(modules)
  if (moduleHint) {
    messages.push({
      role: 'system',
      content: hasContext
        ? `${moduleHint}\n注意：用户已带入具体材料，本次回答以材料为准，模块信息仅作背景。`
        : moduleHint
    })
  }
  // 用户带入具体材料时不再拉取模块数据快照，避免实时数据稀释错误原文
  if (!hasContext) {
    const snapshot = await buildModuleDataSnapshot(modules)
    if (snapshot) {
      messages.push({ role: 'system', content: snapshot })
    }
  }
  if (context?.content?.trim()) {
    const content = context.content.length > MAX_CONTEXT_CHARS
      ? `${context.content.slice(0, MAX_CONTEXT_CHARS)}\n…（内容过长已截断）`
      : context.content
    messages.push({
      role: 'system',
      content: [
        '用户从页面带入了一段分析材料，这是本次回答的首要事实来源。',
        '请严格围绕材料中的问题（尤其是错误原文）回答；不要因为材料中出现路径、镜像名、磁盘信息等就转向无关主题。',
        '材料未明确要求时不要调用工具查询实时数据。'
      ].join('\n')
    })
    messages.push({
      role: 'user',
      content: `【分析材料：${context.title}】\n${content}\n\n请严格基于上述材料回答接下来的问题。`
    })
  }
  for (const item of history.slice(-20)) {
    const role = item.role === 'assistant' ? 'assistant' : 'user'
    messages.push({ role, content: item.content })
  }
  return messages
}

interface StreamOptions {
  jobId?: string
  signal?: AbortSignal
  tools?: boolean
}

interface StreamResult {
  content: string
  toolCalls: ToolCallRequest[]
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number }
}

/** 调用 OpenAI 兼容流式接口；返回文本、工具调用与 token 用量 */
async function streamChat(
  provider: AiProvider,
  model: string,
  messages: ChatMessage[],
  temperature: number,
  maxTokens: number,
  options: StreamOptions = {}
): Promise<StreamResult> {
  const body: Record<string, unknown> = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: true
  }
  if (options.tools) {
    body.tools = TOOL_DEFINITIONS
    body.tool_choice = 'auto'
    // 请求在最后一块返回 usage（多数服务兼容；不支持的服务会忽略）
    body.stream_options = { include_usage: true }
  }

  const response = await fetch(chatEndpoint(provider.baseUrl), {
    method: 'POST',
    headers: authHeaders(provider),
    body: JSON.stringify(body),
    signal: options.signal
  })

  if (!response.ok) {
    throw friendlyError(response.status, await response.text())
  }
  if (!response.body) throw new Error('模型服务未返回流式内容')

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let full = ''
  const toolMap = new Map<number, ToolCallRequest>()
  let usage: StreamResult['usage']

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true }).replace(/\0/g, '')
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const text = line.trim()
        if (!text.startsWith('data:')) continue
        const payload = text.slice(5).trim()
        if (!payload || payload === '[DONE]') continue
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{
              delta?: {
                content?: string
                tool_calls?: Array<{
                  index?: number
                  id?: string
                  type?: string
                  function?: { name?: string; arguments?: string }
                }>
              }
            }>
            usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
            error?: { message?: string }
          }
          if (parsed.error?.message) throw new Error(parsed.error.message)
          if (parsed.usage) {
            usage = {
              promptTokens: Number(parsed.usage.prompt_tokens ?? 0),
              completionTokens: Number(parsed.usage.completion_tokens ?? 0),
              totalTokens: Number(parsed.usage.total_tokens ?? 0)
            }
          }
          const delta = parsed.choices?.[0]?.delta
          if (delta?.content) {
            full += delta.content
            if (options.jobId) {
              sendEvent({ type: 'ai', jobId: options.jobId, data: delta.content })
            }
          }
          if (delta?.tool_calls) {
            for (const call of delta.tool_calls) {
              const index = call.index ?? 0
              const existing = toolMap.get(index) ?? { id: '', name: '', arguments: '' }
              if (call.id) existing.id = call.id
              if (call.function?.name) existing.name += call.function.name
              if (call.function?.arguments) existing.arguments += call.function.arguments
              toolMap.set(index, existing)
            }
          }
        } catch (error) {
          if (error instanceof Error && /密钥|模型服务|权限|额度|接口地址/.test(error.message)) throw error
        }
      }
    }
  } finally {
    reader.releaseLock()
  }

  const toolCalls = Array.from(toolMap.values()).filter((item) => item.name.trim())
  if (!full.trim() && !toolCalls.length) {
    throw new Error('模型未返回内容，请检查模型名称或稍后重试')
  }
  return { content: full, toolCalls, usage }
}

/** 发起一次 AI 对话；增量、工具执行状态与 token 用量通过 app-event 推送 */
export async function aiChat(
  jobId: string,
  messages: AiChatMessage[],
  context?: AiAnalysisContext,
  modelRef?: string,
  modules?: string[]
): Promise<AiChatResult> {
  stopAiChat(jobId)
  const config = store.getAiRawConfig()
  const { provider, model } = resolveModel(config, modelRef)
  const controller = new AbortController()
  controllers.set(jobId, controller)

  const conversation = await buildMessages(config, messages, context, modules)
  const totalUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
  let lastContent = ''

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      if (controller.signal.aborted) throw new Error('已停止生成')
      const result = await streamChat(
        provider,
        model,
        conversation,
        config.temperature,
        config.maxTokens,
        { jobId, signal: controller.signal, tools: true }
      )
      if (result.usage) {
        totalUsage.promptTokens += result.usage.promptTokens
        totalUsage.completionTokens += result.usage.completionTokens
        totalUsage.totalTokens += result.usage.totalTokens
      }
      lastContent = result.content

      if (!result.toolCalls.length) {
        const hasUsage = totalUsage.totalTokens > 0
        if (hasUsage) {
          sendEvent({
            type: 'aiUsage',
            jobId,
            data: JSON.stringify(totalUsage)
          })
        }
        return { content: result.content, usage: hasUsage ? totalUsage : undefined }
      }

      // 把带工具调用的 assistant 消息放入上下文
      conversation.push({
        role: 'assistant',
        content: result.content || '',
        tool_calls: result.toolCalls.map((call) => ({
          id: call.id || `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          name: call.name,
          arguments: call.arguments
        }))
      })

      let anyStopped = false
      for (const call of result.toolCalls) {
        if (controller.signal.aborted) {
          anyStopped = true
          break
        }
        const toolId = call.id || `call_${Date.now()}`
        let parsed: { args?: unknown; reason?: string }
        try {
          parsed = JSON.parse(call.arguments) as { args?: unknown; reason?: string }
        } catch {
          parsed = {}
        }
        let output: string
        try {
          const args = validateDockerArgs(parsed.args)
          const executed = await executeToolCall(
            jobId,
            toolId,
            args,
            String(parsed.reason ?? '获取实时数据'),
            controller.signal
          )
          output = executed.output
          if (executed.stopped) anyStopped = true
          if (!executed.ok && !executed.stopped) {
            output = `命令执行失败：${output || '未知错误'}`
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          output = `命令未执行：${message}`
          sendEvent({
            type: 'aiTool',
            jobId,
            data: JSON.stringify({ toolId, ok: false, stopped: false, code: -1, output }),
            tool: 'end'
          })
        }
        conversation.push({
          role: 'tool',
          tool_call_id: toolId,
          content: output.slice(0, MAX_TOOL_OUTPUT)
        })
      }

      if (anyStopped || controller.signal.aborted) {
        throw new Error('已停止生成')
      }
    }

    // 达到工具轮次上限，用最后一轮文本收尾
    const hasUsage = totalUsage.totalTokens > 0
    if (hasUsage) {
      sendEvent({ type: 'aiUsage', jobId, data: JSON.stringify(totalUsage) })
    }
    return { content: lastContent, usage: hasUsage ? totalUsage : undefined }
  } catch (error) {
    if (controller.signal.aborted) throw new Error('已停止生成')
    throw error
  } finally {
    controllers.delete(jobId)
    jobTools.delete(jobId)
    sendEvent({ type: 'ai', jobId, data: '', done: true })
  }
}

export function stopAiChat(jobId: string): void {
  const controller = controllers.get(jobId)
  if (controller) {
    controller.abort()
    controllers.delete(jobId)
  }
  // 同时停止该对话下所有正在运行的工具命令
  const tools = jobTools.get(jobId)
  if (tools) {
    for (const toolId of tools) {
      const child = runningToolJobs.get(toolId)
      if (child) terminate(child)
      runningToolJobs.delete(toolId)
    }
    jobTools.delete(jobId)
  }
}

/** 连通性测试：使用指定服务商和模型发一条最小请求，不落盘 */
export async function testAiConfig(providerId: string, model: string): Promise<{ model: string; reply: string }> {
  const config = store.getAiRawConfig()
  const provider = config.providers.find((item) => item.id === providerId)
  if (!provider) throw new Error('服务商不存在')
  if (!model.trim()) throw new Error('请先填写模型名称')
  const result = await streamChat(
    provider,
    model.trim(),
    [{ role: 'user', content: '请只回复“连接正常”四个字，用于测试接口连通性。' }],
    0,
    64
  )
  return { model: model.trim(), reply: result.content.trim().slice(0, 200) }
}
