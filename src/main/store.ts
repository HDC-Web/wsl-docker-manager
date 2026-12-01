import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type {
  AutoBackupConfig,
  AiChatSession,
  AiConfig,
  AiConfigView,
  AiProvider,
  AiProviderInput,
  AppSettings,
  BackupInfo,
  BackupSection,
  BuildProject,
  BuildRecord,
  DockerConnection,
  DockerContext,
  OperationRecord,
  ScheduledTask,
  ScanConfig,
  ScanRecord,
  StarGateConfig,
  UpdateConfig
} from '../shared/types'
import { DEFAULT_AI_MODULE } from '../shared/aiModules'
import { GITHUB_REPO_SLUG } from '../shared/github'

const defaults: AppSettings = {
  mode: 'wsl',
  distro: 'Ubuntu-24.04',
  tcpHost: '127.0.0.1',
  tcpPort: 2375,
  sshHost: '',
  sshPort: 22,
  sshUser: 'root',
  privateKeyPath: '',
  refreshInterval: 3,
  theme: 'light',
  autoRefresh: true,
  keepAliveInterval: 5,
  keepWslSession: false,
  autoLaunch: false,
  closeToTray: true,
  startMinimized: false,
  language: 'system',
  activeContextId: ''
}

/** 预置服务商模板；用户可添加多个实例（例如两个不同账号的 DeepSeek） */
export const AI_PRESETS = [
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'qwen', name: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { id: 'kimi', name: 'Kimi (Moonshot)', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'ollama', name: '本地 Ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' },
  { id: 'custom', name: '自定义（OpenAI 兼容）', baseUrl: '', model: '' }
] as const

function defaultProvider(): AiProvider {
  return {
    id: 'provider-default',
    preset: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    enabled: true,
    availableModels: [],
    selectedModels: [],
    modelsFetchedAt: ''
  }
}

const defaultAutoBackup: AutoBackupConfig = {
  enabled: false,
  intervalHours: 24,
  keepCount: 7,
  sections: ['settings', 'contexts', 'tasks', 'aiConfig', 'aiSessions', 'buildProjects', 'scanConfig'],
  includeSecrets: false,
  lastRunAt: ''
}

/** 更新源固定为项目 GitHub Releases；默认开启系统自动检查 */
const defaultUpdateConfig: UpdateConfig = {
  enabled: true,
  repo: GITHUB_REPO_SLUG,
  checkOnStartup: true,
  lastCheckAt: '',
  lastVersion: '',
  lastResult: null
}

const defaultStarGate: StarGateConfig = {
  verified: false,
  username: '',
  verifiedAt: ''
}

const defaultAiConfig: AiConfig = {
  providers: [defaultProvider()],
  activeModel: '',
  temperature: 0.3,
  maxTokens: 2048,
  systemPrompt: ''
}

interface StoreData {
  settings: AppSettings
  history: OperationRecord[]
  buildProjects: BuildProject[]
  buildRecords: BuildRecord[]
  scanConfig: ScanConfig
  scanRecords: ScanRecord[]
  scanIgnores: string[]
  autoBackup: AutoBackupConfig
  updateConfig: UpdateConfig
  starGate: StarGateConfig
  aiConfig: AiConfig
  aiSessions: AiChatSession[]
  contexts: DockerContext[]
  tasks: ScheduledTask[]
}

/** 上下文归一化：兼容旧版本缺少 SSH / fleetEnabled 字段的数据 */
function normalizeContext(raw: Partial<DockerContext> | undefined, index: number): DockerContext {
  if (!raw || !raw.id || !raw.name) {
    return {
      id: `context-${index + 1}`, name: '未命名上下文', mode: 'wsl',
      distro: 'Ubuntu-24.04', tcpHost: '127.0.0.1', tcpPort: 2375,
      sshHost: '', sshPort: 22, sshUser: 'root', privateKeyPath: '', fleetEnabled: false
    }
  }
  return {
    id: String(raw.id),
    name: String(raw.name),
    mode: raw.mode === 'tcp' || raw.mode === 'ssh' ? raw.mode : 'wsl',
    distro: String(raw.distro ?? 'Ubuntu-24.04'),
    tcpHost: String(raw.tcpHost ?? '127.0.0.1'),
    tcpPort: Number(raw.tcpPort) || 2375,
    sshHost: String(raw.sshHost ?? ''),
    sshPort: Number(raw.sshPort) || 22,
    sshUser: String(raw.sshUser ?? 'root'),
    privateKeyPath: String(raw.privateKeyPath ?? ''),
    fleetEnabled: raw.fleetEnabled !== false
  }
}

/** 密钥只回传掩码，避免渲染层、日志与操作历史接触明文 */
function normalizeAutoBackup(raw: Partial<AutoBackupConfig> | undefined): AutoBackupConfig {
  const valid = new Set<AutoBackupConfig['sections'][number]>([
    'settings', 'contexts', 'tasks', 'aiConfig', 'aiSessions', 'buildProjects', 'scanConfig', 'history'
  ])
  return {
    enabled: raw?.enabled === true,
    intervalHours: Math.min(720, Math.max(1, Number(raw?.intervalHours) || 24)),
    keepCount: Math.min(100, Math.max(1, Number(raw?.keepCount) || 7)),
    sections: Array.isArray(raw?.sections)
      ? raw!.sections!.filter((item): item is AutoBackupConfig['sections'][number] => valid.has(item as never))
      : [...defaultAutoBackup.sections],
    includeSecrets: raw?.includeSecrets === true,
    lastRunAt: String(raw?.lastRunAt ?? '')
  }
}

function normalizeUpdateConfig(raw: Partial<UpdateConfig> | undefined): UpdateConfig {
  return {
    // 自动检查由系统控制，不提供人工校验开关；旧配置自动迁移到 GitHub Releases
    enabled: true,
    repo: String(raw?.repo ?? '').trim() || GITHUB_REPO_SLUG,
    checkOnStartup: true,
    lastCheckAt: String(raw?.lastCheckAt ?? ''),
    lastVersion: String(raw?.lastVersion ?? ''),
    lastResult: raw?.lastResult && typeof raw.lastResult === 'object' ? raw.lastResult : null
  }
}

function normalizeStarGate(raw: Partial<StarGateConfig> | undefined): StarGateConfig {
  return {
    verified: raw?.verified === true,
    username: String(raw?.username ?? ''),
    verifiedAt: String(raw?.verifiedAt ?? '')
  }
}

/** 密钥只回传掩码，避免渲染层、日志与操作历史接触明文 */
function maskKey(key: string): string {
  if (!key) return ''
  if (key.length <= 8) return `${key.slice(0, 2)}****`
  return `${key.slice(0, 4)}****${key.slice(-4)}`
}

function normalizeProvider(raw: Partial<AiProvider> | undefined, index: number): AiProvider {
  const preset = String(raw?.preset ?? 'custom')
  const template = AI_PRESETS.find((item) => item.id === preset)
  return {
    id: String(raw?.id ?? `provider-${index + 1}`),
    preset,
    name: String(raw?.name ?? template?.name ?? '自定义模型'),
    baseUrl: String(raw?.baseUrl ?? template?.baseUrl ?? ''),
    apiKey: String(raw?.apiKey ?? ''),
    enabled: raw?.enabled !== false,
    availableModels: Array.isArray(raw?.availableModels)
      ? raw!.availableModels!.filter((item): item is string => typeof item === 'string')
      : [],
    selectedModels: Array.isArray(raw?.selectedModels)
      ? raw!.selectedModels!.filter((item): item is string => typeof item === 'string')
      : [],
    modelsFetchedAt: String(raw?.modelsFetchedAt ?? '')
  }
}

function normalizeAiConfig(raw: Partial<AiConfig> | undefined): AiConfig {
  // 兼容 v18 单服务商配置：provider/baseUrl/apiKey/model 为顶层字段
  const legacy = raw as unknown as {
    provider?: string
    baseUrl?: string
    apiKey?: string
    model?: string
    temperature?: number
    maxTokens?: number
    systemPrompt?: string
  }
  let providers: AiProvider[]
  let activeModel = String(raw?.activeModel ?? '')

  if (Array.isArray(raw?.providers) && raw!.providers!.length > 0) {
    providers = raw!.providers!.map((item, index) => normalizeProvider(item, index))
  } else if (legacy?.baseUrl || legacy?.apiKey || legacy?.model) {
    const migrated = normalizeProvider({
      id: 'provider-default',
      preset: legacy.provider || 'custom',
      name: AI_PRESETS.find((item) => item.id === legacy.provider)?.name ?? '自定义模型',
      baseUrl: legacy.baseUrl ?? '',
      apiKey: legacy.apiKey ?? '',
      enabled: true,
      availableModels: legacy.model ? [legacy.model] : [],
      selectedModels: legacy.model ? [legacy.model] : []
    }, 0)
    providers = [migrated]
    activeModel = `${migrated.id}::${legacy.model || ''}`
  } else {
    providers = [defaultProvider()]
  }

  // 校验 activeModel 是否仍指向有效模型
  const valid = providers.some((provider) =>
    provider.enabled && (
      !activeModel ||
      (activeModel.startsWith(`${provider.id}::`) &&
        provider.selectedModels.includes(activeModel.slice(provider.id.length + 2)))
    )
  )
  if (!valid) {
    const first = providers.find((provider) => provider.enabled && provider.selectedModels.length > 0)
    activeModel = first ? `${first.id}::${first.selectedModels[0]}` : ''
  }

  return {
    providers,
    activeModel,
    temperature: Number.isFinite(raw?.temperature) ? Number(raw!.temperature) : defaultAiConfig.temperature,
    maxTokens: Number.isFinite(raw?.maxTokens) ? Number(raw!.maxTokens) : defaultAiConfig.maxTokens,
    systemPrompt: String(raw?.systemPrompt ?? '')
  }
}

let cache: StoreData | null = null

function filePath(): string {
  return path.join(app.getPath('userData'), 'wsl-docker-manager.json')
}

function load(): StoreData {
  if (cache) return cache
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath(), 'utf8')) as Partial<StoreData>
    cache = {
      settings: { ...defaults, ...(parsed.settings ?? {}) },
      history: Array.isArray(parsed.history) ? parsed.history : [],
      buildProjects: Array.isArray(parsed.buildProjects) ? parsed.buildProjects : [],
      buildRecords: Array.isArray(parsed.buildRecords) ? parsed.buildRecords : [],
      scanConfig: { trivyPath: String(parsed.scanConfig?.trivyPath ?? '') },
      scanRecords: Array.isArray(parsed.scanRecords) ? parsed.scanRecords : [],
      scanIgnores: Array.isArray(parsed.scanIgnores)
        ? parsed.scanIgnores.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
        : [],
      autoBackup: normalizeAutoBackup(parsed.autoBackup),
      updateConfig: normalizeUpdateConfig(parsed.updateConfig),
      starGate: normalizeStarGate(parsed.starGate),
      aiConfig: normalizeAiConfig(parsed.aiConfig),
      aiSessions: Array.isArray(parsed.aiSessions) ? parsed.aiSessions : [],
      contexts: Array.isArray(parsed.contexts)
        ? parsed.contexts.filter((item): item is DockerContext => Boolean(item && item.id && item.name)).map((item, i) => normalizeContext(item, i))
        : [],
      tasks: Array.isArray(parsed.tasks)
        ? parsed.tasks.filter((item): item is ScheduledTask => Boolean(item && item.id && item.action))
        : []
    }
  } catch {
    cache = {
      settings: { ...defaults },
      history: [],
      buildProjects: [],
      buildRecords: [],
      scanConfig: { trivyPath: '' },
      scanRecords: [],
      scanIgnores: [],
      autoBackup: { ...defaultAutoBackup, sections: [...defaultAutoBackup.sections] },
      updateConfig: { ...defaultUpdateConfig },
      starGate: { ...defaultStarGate },
      aiConfig: { ...defaultAiConfig },
      aiSessions: [],
      contexts: [],
      tasks: []
    }
  }
  return cache
}

function persist(): void {
  const target = filePath()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, JSON.stringify(load(), null, 2), 'utf8')
}

export const store = {
  getSettings(): AppSettings {
    return { ...load().settings }
  },
  setSettings(settings: AppSettings): AppSettings {
    load().settings = { ...settings }
    persist()
    return this.getSettings()
  },
  getHistory(): OperationRecord[] {
    return load().history.slice(0, 200)
  },
  addHistory(record: OperationRecord): void {
    const data = load()
    data.history = [record, ...data.history].slice(0, 200)
    persist()
  },
  clearHistory(): void {
    load().history = []
    persist()
  },

  getBuildProjects(): BuildProject[] {
    return load().buildProjects.slice()
  },
  saveBuildProject(project: BuildProject): BuildProject {
    const data = load()
    const index = data.buildProjects.findIndex((item) => item.id === project.id)
    if (index >= 0) data.buildProjects[index] = project
    else data.buildProjects.unshift(project)
    persist()
    return project
  },
  removeBuildProject(id: string): void {
    const data = load()
    data.buildProjects = data.buildProjects.filter((item) => item.id !== id)
    data.buildRecords = data.buildRecords.filter((item) => item.projectId !== id)
    persist()
  },

  getBuildRecords(projectId: string): BuildRecord[] {
    const records = load().buildRecords
    return (projectId ? records.filter((item) => item.projectId === projectId) : records).slice(0, 100)
  },
  addBuildRecord(record: BuildRecord): void {
    const data = load()
    data.buildRecords = [record, ...data.buildRecords].slice(0, 100)
    persist()
  },
  clearBuildRecords(projectId: string): void {
    const data = load()
    data.buildRecords = projectId
      ? data.buildRecords.filter((item) => item.projectId !== projectId)
      : []
    persist()
  },

  getAutoBackupConfig(): AutoBackupConfig {
    return { ...load().autoBackup, sections: [...load().autoBackup.sections] }
  },
  setAutoBackupConfig(config: AutoBackupConfig): AutoBackupConfig {
    load().autoBackup = normalizeAutoBackup(config)
    persist()
    return this.getAutoBackupConfig()
  },

  getUpdateConfig(): UpdateConfig {
    return { ...load().updateConfig }
  },
  setUpdateConfig(config: UpdateConfig): UpdateConfig {
    load().updateConfig = normalizeUpdateConfig(config)
    persist()
    return this.getUpdateConfig()
  },

  getStarGateStatus(): StarGateConfig {
    return { ...load().starGate }
  },
  markStarGateVerified(username: string): StarGateConfig {
    load().starGate = {
      verified: true,
      username: String(username ?? '').trim(),
      verifiedAt: new Date().toISOString()
    }
    persist()
    return this.getStarGateStatus()
  },

  getScanConfig(): ScanConfig {
    return { ...load().scanConfig }
  },
  setScanConfig(config: ScanConfig): ScanConfig {
    load().scanConfig = { trivyPath: String(config.trivyPath ?? '').trim() }
    persist()
    return this.getScanConfig()
  },

  getScanRecords(): ScanRecord[] {
    return load().scanRecords.slice(0, 50)
  },
  addScanRecord(record: ScanRecord): void {
    const data = load()
    data.scanRecords = [record, ...data.scanRecords].slice(0, 50)
    persist()
  },
  clearScanRecords(): void {
    load().scanRecords = []
    persist()
  },
  getScanIgnores(): string[] {
    return load().scanIgnores.slice()
  },
  setScanIgnores(ids: string[]): string[] {
    const normalized = Array.from(new Set(ids.map((id) => String(id).trim()).filter(Boolean)))
    load().scanIgnores = normalized
    persist()
    return normalized.slice()
  },

  getAiConfig(): AiConfigView {
    const config = load().aiConfig
    return {
      providers: config.providers.map((provider) => ({
        id: provider.id,
        preset: provider.preset,
        name: provider.name,
        baseUrl: provider.baseUrl,
        enabled: provider.enabled,
        availableModels: provider.availableModels.slice(),
        selectedModels: provider.selectedModels.slice(),
        modelsFetchedAt: provider.modelsFetchedAt,
        apiKeyMasked: maskKey(provider.apiKey),
        hasApiKey: Boolean(provider.apiKey)
      })),
      activeModel: config.activeModel,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      systemPrompt: config.systemPrompt
    }
  },
  /** apiKey 留空表示保留原服务商密钥；返回掩码视图，避免明文密钥跨 IPC 暴露 */
  setAiConfig(input: {
    providers: AiProviderInput[]
    activeModel: string
    temperature: number
    maxTokens: number
    systemPrompt: string
  }): AiConfigView {
    const data = load()
    const existing = new Map(data.aiConfig.providers.map((item) => [item.id, item]))
    const providers = input.providers.map((item, index) => {
      const previous = existing.get(item.id)
      return normalizeProvider({
        ...item,
        apiKey: item.apiKey ? item.apiKey : previous?.apiKey ?? '',
        availableModels: item.availableModels ?? previous?.availableModels ?? [],
        modelsFetchedAt: item.modelsFetchedAt ?? previous?.modelsFetchedAt ?? ''
      }, index)
    })
    data.aiConfig = normalizeAiConfig({
      providers,
      activeModel: input.activeModel,
      temperature: input.temperature,
      maxTokens: input.maxTokens,
      systemPrompt: input.systemPrompt
    })
    persist()
    return this.getAiConfig()
  },
  getAiRawConfig(): AiConfig {
    return { ...load().aiConfig }
  },
  /** 供 /models 拉取后保存可用模型列表 */
  saveAiProviderModels(providerId: string, models: string[]): void {
    const data = load()
    const provider = data.aiConfig.providers.find((item) => item.id === providerId)
    if (!provider) throw new Error('服务商不存在')
    provider.availableModels = Array.from(new Set(models))
    provider.modelsFetchedAt = new Date().toISOString()
    // 已勾选模型若仍在新列表中则保留，否则清空
    provider.selectedModels = provider.selectedModels.filter((item) => provider.availableModels.includes(item))
    data.aiConfig = normalizeAiConfig(data.aiConfig)
    persist()
  },

  getAiSessions(moduleId?: string): AiChatSession[] {
    const sessions = load().aiSessions
    const scoped = moduleId
      ? sessions.filter((item) => (item.moduleId ?? DEFAULT_AI_MODULE) === moduleId)
      : sessions
    return scoped.slice(0, 50)
  },
  saveAiSession(session: AiChatSession): AiChatSession {
    const data = load()
    const saved: AiChatSession = { ...session, moduleId: session.moduleId ?? DEFAULT_AI_MODULE }
    const index = data.aiSessions.findIndex((item) => item.id === saved.id)
    if (index >= 0) data.aiSessions[index] = saved
    else data.aiSessions.unshift(saved)
    // 每个模块独立保留最近 50 个会话，避免模块之间互相挤占
    const counts = new Map<string, number>()
    data.aiSessions = data.aiSessions.filter((item) => {
      const key = item.moduleId ?? DEFAULT_AI_MODULE
      const count = counts.get(key) ?? 0
      counts.set(key, count + 1)
      return count < 50
    })
    persist()
    return saved
  },
  removeAiSession(id: string): void {
    const data = load()
    data.aiSessions = data.aiSessions.filter((item) => item.id !== id)
    persist()
  },
  clearAiSessions(moduleId?: string): void {
    const data = load()
    data.aiSessions = moduleId
      ? data.aiSessions.filter((item) => (item.moduleId ?? DEFAULT_AI_MODULE) !== moduleId)
      : []
    persist()
  },

  /** 导出完整配置（含明文 API Key），仅主进程使用，不写入操作历史 */
  exportConfig(): string {
    return JSON.stringify(load(), null, 2)
  },
  /** 导入配置：保留密钥等敏感字段，其余字段逐项做类型校验 */
  importConfig(content: string): void {
    const parsed = JSON.parse(content) as Partial<StoreData>
    if (!parsed || typeof parsed !== 'object') throw new Error('配置文件格式不正确')
    const data = load()
    if (parsed.settings && typeof parsed.settings === 'object') {
      data.settings = { ...defaults, ...parsed.settings }
    }
    if (Array.isArray(parsed.contexts)) {
      data.contexts = parsed.contexts.map((item, i) => normalizeContext(item, i))
    }
    if (Array.isArray(parsed.tasks)) data.tasks = parsed.tasks
    if (Array.isArray(parsed.history)) data.history = parsed.history
    if (Array.isArray(parsed.buildProjects)) data.buildProjects = parsed.buildProjects
    if (Array.isArray(parsed.buildRecords)) data.buildRecords = parsed.buildRecords
    if (Array.isArray(parsed.scanRecords)) data.scanRecords = parsed.scanRecords
    if (Array.isArray(parsed.scanIgnores)) data.scanIgnores = parsed.scanIgnores.filter((item) => typeof item === 'string')
    if (parsed.scanConfig && typeof parsed.scanConfig === 'object') {
      data.scanConfig = { trivyPath: String(parsed.scanConfig.trivyPath ?? '') }
    }
    if (parsed.updateConfig && typeof parsed.updateConfig === 'object') {
      data.updateConfig = normalizeUpdateConfig(parsed.updateConfig)
    }
    // Star 校验属于本机首次启动门禁，不随配置导入被覆盖
    if (parsed.autoBackup && typeof parsed.autoBackup === 'object') {
      data.autoBackup = normalizeAutoBackup(parsed.autoBackup)
    }
    if (parsed.aiConfig && typeof parsed.aiConfig === 'object') {
      data.aiConfig = normalizeAiConfig(parsed.aiConfig)
    }
    if (Array.isArray(parsed.aiSessions)) data.aiSessions = parsed.aiSessions
    persist()
  },

  // ==================== 备份与恢复 ====================

  /** 备份目录：userData/backups */
  backupDir(): string {
    return path.join(app.getPath('userData'), 'backups')
  },

  /**
   * 创建备份。按 sections 勾选裁剪数据，可排除 API Key：排除时把 providers 的 apiKey 置空，
   * 恢复时会自动保留本机已有密钥。写入 userData/backups 目录。
   */
  createBackup(sections: BackupSection[], includeSecrets: boolean, auto = false): BackupInfo {
    const data = load()
    const dir = this.backupDir()
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })

    const payload: Record<string, unknown> = {}
    const picked = new Set(sections)
    if (picked.has('settings')) payload.settings = data.settings
    if (picked.has('contexts')) payload.contexts = data.contexts
    if (picked.has('tasks')) payload.tasks = data.tasks
    if (picked.has('aiConfig')) {
      payload.aiConfig = includeSecrets
        ? data.aiConfig
        : {
            ...data.aiConfig,
            providers: data.aiConfig.providers.map((provider) => ({ ...provider, apiKey: '' }))
          }
    }
    if (picked.has('aiSessions')) payload.aiSessions = data.aiSessions
    if (picked.has('buildProjects')) {
      payload.buildProjects = data.buildProjects
      payload.buildRecords = data.buildRecords
    }
    if (picked.has('scanConfig')) {
      payload.scanConfig = data.scanConfig
      payload.scanRecords = data.scanRecords
      payload.scanIgnores = data.scanIgnores
      payload.updateConfig = data.updateConfig
    }
    if (picked.has('history')) payload.history = data.history

    const createdAt = new Date().toISOString()
    const baseName = `${auto ? 'auto-backup' : 'backup'}-${createdAt.replace(/[:.]/g, '-')}`
    const envelope = {
      format: 'wdm-backup',
      version: 1,
      createdAt,
      appVersion: app.getVersion(),
      sections: [...picked],
      includeSecrets,
      data: payload
    }
    const filePath = path.join(dir, `${baseName}.json`)
    fs.writeFileSync(filePath, JSON.stringify(envelope, null, 2), 'utf8')
    return {
      fileName: path.basename(filePath),
      createdAt,
      appVersion: envelope.appVersion,
      sections: envelope.sections,
      includeSecrets,
      size: fs.statSync(filePath).size,
      local: true
    }
  },

  /** 列出本机备份目录中的备份（按创建时间倒序） */
  listBackups(): BackupInfo[] {
    const dir = this.backupDir()
    if (!fs.existsSync(dir)) return []
    const result: BackupInfo[] = []
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue
      const file = path.join(dir, name)
      try {
        const stat = fs.statSync(file)
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
          format?: string
          createdAt?: string
          appVersion?: string
          sections?: BackupSection[]
          includeSecrets?: boolean
        }
        if (parsed.format !== 'wdm-backup') continue
        result.push({
          fileName: name,
          createdAt: String(parsed.createdAt ?? stat.mtime.toISOString()),
          appVersion: String(parsed.appVersion ?? ''),
          sections: Array.isArray(parsed.sections) ? parsed.sections : [],
          includeSecrets: parsed.includeSecrets !== false,
          size: stat.size,
          local: true
        })
      } catch {
        // 忽略损坏的备份文件，不阻断列表
      }
    }
    return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  },

  /**
   * 按配置执行自动备份：到期才创建，并只清理自动备份（不影响手动/导入备份）。
   * 由 30 秒调度器驱动，应用退出期间不补偿。
   */
  runAutoBackupIfDue(force = false): BackupInfo | null {
    const config = load().autoBackup
    if ((!force && !config.enabled) || config.sections.length === 0) return null
    const intervalMs = Math.max(1, config.intervalHours) * 60 * 60 * 1000
    const last = config.lastRunAt ? new Date(config.lastRunAt).getTime() : 0
    if (Number.isFinite(last) && Date.now() - last < intervalMs) return null

    const info = this.createBackup(config.sections, config.includeSecrets, true)
    load().autoBackup.lastRunAt = info.createdAt
    persist()

    const autoBackups = this.listBackups().filter((item) => item.fileName.startsWith('auto-backup-'))
    for (const item of autoBackups.slice(config.keepCount)) this.deleteBackup(item.fileName)
    return info
  },

  deleteBackup(fileName: string): void {
    // 仅允许删除备份目录内的文件，防止路径穿越
    const safeName = path.basename(fileName)
    if (!safeName.endsWith('.json')) throw new Error('无效的备份文件名')
    const file = path.join(this.backupDir(), safeName)
    if (fs.existsSync(file)) fs.unlinkSync(file)
  },

  /** 从备份 JSON 内容恢复。只覆盖备份中包含的分组；密钥为空时保留本机原值。 */
  restoreFromContent(content: string, onlySections?: BackupSection[]): BackupInfo {
    const parsed = JSON.parse(content) as {
      format?: string
      version?: number
      createdAt?: string
      appVersion?: string
      sections?: BackupSection[]
      includeSecrets?: boolean
      data?: Record<string, unknown>
    }
    if (parsed.format !== 'wdm-backup') throw new Error('备份文件格式不正确，请选择本工具生成的备份')
    if (!parsed.data || typeof parsed.data !== 'object') throw new Error('备份文件内容为空或已损坏')

    const data = load()
    const payload = parsed.data
    const sections = new Set(onlySections ?? parsed.sections ?? [])
    const has = (section: BackupSection): boolean => sections.has(section)

    if (has('settings') && payload.settings && typeof payload.settings === 'object') {
      data.settings = { ...defaults, ...(payload.settings as Partial<AppSettings>) }
    }
    if (has('contexts') && Array.isArray(payload.contexts)) {
      data.contexts = (payload.contexts as Array<Partial<DockerContext>>).map(normalizeContext)
    }
    if (has('tasks') && Array.isArray(payload.tasks)) data.tasks = payload.tasks as ScheduledTask[]
    if (has('aiConfig') && payload.aiConfig && typeof payload.aiConfig === 'object') {
      const incoming = normalizeAiConfig(payload.aiConfig as Partial<AiConfig>)
      // 备份不含密钥时，按服务商 id 保留本机已有 apiKey
      if (!parsed.includeSecrets) {
        const localKeys = new Map(data.aiConfig.providers.map((provider) => [provider.id, provider.apiKey]))
        incoming.providers = incoming.providers.map((provider) => ({
          ...provider,
          apiKey: localKeys.get(provider.id) ?? ''
        }))
      }
      data.aiConfig = incoming
    }
    if (has('aiSessions') && Array.isArray(payload.aiSessions)) data.aiSessions = payload.aiSessions as AiChatSession[]
    if (has('buildProjects') && Array.isArray(payload.buildProjects)) {
      data.buildProjects = payload.buildProjects as BuildProject[]
      if (Array.isArray(payload.buildRecords)) data.buildRecords = payload.buildRecords as BuildRecord[]
    }
    if (has('scanConfig')) {
      if (payload.scanConfig && typeof payload.scanConfig === 'object') {
        data.scanConfig = { trivyPath: String((payload.scanConfig as ScanConfig).trivyPath ?? '') }
      }
      if (Array.isArray(payload.scanRecords)) data.scanRecords = payload.scanRecords as ScanRecord[]
      if (Array.isArray(payload.scanIgnores)) {
        data.scanIgnores = (payload.scanIgnores as unknown[]).filter((item): item is string => typeof item === 'string')
      }
      if (payload.updateConfig && typeof payload.updateConfig === 'object') {
        data.updateConfig = normalizeUpdateConfig(payload.updateConfig as Partial<UpdateConfig>)
      }
    }
    if (has('history') && Array.isArray(payload.history)) data.history = payload.history as OperationRecord[]

    persist()
    return {
      fileName: '',
      createdAt: String(parsed.createdAt ?? ''),
      appVersion: String(parsed.appVersion ?? ''),
      sections: Array.isArray(parsed.sections) ? parsed.sections : [],
      includeSecrets: parsed.includeSecrets !== false,
      size: 0,
      local: false
    }
  },

  /** 读取本机备份文件内容（供恢复使用） */
  readBackup(fileName: string): string {
    const safeName = path.basename(fileName)
    if (!safeName.endsWith('.json')) throw new Error('无效的备份文件名')
    return fs.readFileSync(path.join(this.backupDir(), safeName), 'utf8')
  },

  /** 把外部备份文件导入本机备份目录 */
  saveBackupFile(content: string): BackupInfo {
    const parsed = JSON.parse(content) as { format?: string; createdAt?: string }
    if (parsed.format !== 'wdm-backup') throw new Error('备份文件格式不正确，请选择本工具生成的备份')
    const dir = this.backupDir()
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    const createdAt = String(parsed.createdAt ?? new Date().toISOString())
    const baseName = `imported-${Date.now()}-${createdAt.replace(/[:.]/g, '-')}`
    const filePath = path.join(dir, `${baseName}.json`)
    fs.writeFileSync(filePath, content, 'utf8')
    const info = this.listBackups().find((item) => item.fileName === path.basename(filePath))
    return info ?? {
      fileName: path.basename(filePath),
      createdAt,
      appVersion: '',
      sections: [],
      includeSecrets: true,
      size: fs.statSync(filePath).size,
      local: true
    }
  },

  listContexts(): DockerContext[] {
    return load().contexts.slice()
  },
  saveContext(context: DockerContext): DockerContext[] {
    const data = load()
    const index = data.contexts.findIndex((item) => item.id === context.id)
    if (index >= 0) data.contexts[index] = context
    else data.contexts.push(context)
    persist()
    return this.listContexts()
  },
  removeContext(id: string): DockerContext[] {
    const data = load()
    data.contexts = data.contexts.filter((item) => item.id !== id)
    if (data.settings.activeContextId === id) data.settings.activeContextId = ''
    persist()
    return this.listContexts()
  },
  /** 返回当前生效的连接参数：激活上下文优先，否则用顶层 settings */
  getEffectiveConnection(): DockerConnection {
    const data = load()
    const context = data.contexts.find((item) => item.id === data.settings.activeContextId)
    const base = context ?? data.settings
    return {
      mode: base.mode,
      distro: base.distro,
      tcpHost: base.tcpHost,
      tcpPort: base.tcpPort,
      sshHost: base.sshHost ?? '',
      sshPort: base.sshPort ?? 22,
      sshUser: base.sshUser ?? 'root',
      privateKeyPath: base.privateKeyPath ?? ''
    }
  },

  listTasks(): ScheduledTask[] {
    return load().tasks.slice()
  },
  saveTask(task: ScheduledTask): ScheduledTask[] {
    const data = load()
    const index = data.tasks.findIndex((item) => item.id === task.id)
    if (index >= 0) data.tasks[index] = task
    else data.tasks.unshift(task)
    persist()
    return this.listTasks()
  },
  removeTask(id: string): ScheduledTask[] {
    const data = load()
    data.tasks = data.tasks.filter((item) => item.id !== id)
    persist()
    return this.listTasks()
  },
  updateTaskRun(id: string, ok: boolean): void {
    const data = load()
    const task = data.tasks.find((item) => item.id === id)
    if (task) {
      task.lastRunAt = new Date().toISOString()
      task.lastRunOk = ok
    }
    persist()
  }
}
