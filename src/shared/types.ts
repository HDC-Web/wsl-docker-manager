/** 主进程与渲染进程共享的类型定义 */

import type { WslFileEntry } from './wslFiles'

export type DockerMode = 'wsl' | 'tcp' | 'ssh'
/** 主题：浅色 / 深色 / 跟随系统 */
export type ThemeMode = 'light' | 'dark' | 'system'
/** 界面语言：简体中文 / English / 跟随系统 */
export type LanguageMode = 'zh' | 'en' | 'system'
export type ContainerAction = 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'remove'

/** 一个 Docker 上下文：可指向不同 WSL 发行版、远端 TCP 引擎或 SSH 主机 */
export interface DockerContext {
  id: string
  name: string
  mode: DockerMode
  distro: string
  tcpHost: string
  tcpPort: number
  /** SSH 远程主机地址 */
  sshHost: string
  /** SSH 端口，默认 22 */
  sshPort: number
  /** SSH 用户名 */
  sshUser: string
  /** SSH 私钥路径（Windows 路径或 WSL 路径；留空则使用默认 ~/.ssh/id_*） */
  privateKeyPath: string
}

/** 连接参数：上下文与顶层设置共用，供 exec 层构造命令 */
export interface DockerConnection {
  mode: DockerMode
  distro: string
  tcpHost: string
  tcpPort: number
  sshHost: string
  sshPort: number
  sshUser: string
  privateKeyPath: string
}

/** 定时任务：按间隔重复执行清理/扫描/通知等动作 */
export interface ScheduledTask {
  id: string
  name: string
  enabled: boolean
  /** 执行间隔（分钟） */
  intervalMinutes: number
  action: ScheduledTaskAction
  /** 动作参数，例如清理目标、扫描镜像、重启容器 ID */
  payload: string
  lastRunAt: string
  lastRunOk: boolean
  createdAt: string
}

export type ScheduledTaskAction = 'cleanup' | 'scan' | 'containerAction' | 'notice'

export interface AppSettings {
  mode: DockerMode
  distro: string
  tcpHost: string
  tcpPort: number
  sshHost: string
  sshPort: number
  sshUser: string
  privateKeyPath: string
  refreshInterval: number
  theme: ThemeMode
  autoRefresh: boolean
  /** WSL 保活间隔（分钟，0 表示关闭；仅 WSL 接入模式生效） */
  keepAliveInterval: number
  /** 保持一个常驻 WSL 会话，避免发行版空闲停止（仅 WSL 接入模式生效） */
  keepWslSession: boolean
  /** 开机自动启动（系统级设置，由 app.setLoginItemSettings 控制） */
  autoLaunch: boolean
  /** 关闭窗口时最小化到系统托盘而不是退出 */
  closeToTray: boolean
  /** 启动时最小化到系统托盘 */
  startMinimized: boolean
  /** 界面语言 */
  language: LanguageMode
  /** 当前激活的 Docker 上下文 ID；为空表示使用 mode/distro/tcp 直连设置 */
  activeContextId: string
  /** 离线语音输入全局快捷键（Electron accelerator），为空表示不启用 */
  voiceHotkey: string
}

export interface Result<T = unknown> {
  ok: boolean
  data?: T
  error?: string
}

export interface DockerImage {
  id: string
  repository: string
  tag: string
  createdAt: string
  size: string
  sizeBytes: number
  containers: number
}

export interface ImageDeleteTarget {
  reference: string
  force: boolean
}

export interface RemoveImagesResult {
  deleted: string[]
  failed: Array<{ reference: string; error: string }>
}

export interface DockerContainer {
  id: string
  name: string
  image: string
  status: string
  state: 'running' | 'exited' | 'paused' | 'created' | 'restarting' | 'dead' | 'unknown'
  ports: string
  createdAt: string
  size: string
  command: string
}

export interface ContainerStats {
  id: string
  name: string
  cpuPercent: number
  memUsage: number
  memLimit: number
  memPercent: number
  netRx: number
  netTx: number
  blockRead: number
  blockWrite: number
  timestamp: number
}

export interface DiskUsageItem {
  type: string
  total: number
  active: number
  size: number
  reclaimable: number
}

/** 容器内的文件条目（文件管理功能） */
export interface ContainerFileItem {
  name: string
  path: string
  isDir: boolean
  sizeBytes: number
  permissions: string
  modifiedAt: string
}

/** 磁盘清理中心的单项清理结果 */
export interface CleanupResult {
  name: string
  ok: boolean
  detail: string
}

export type CleanupTarget = 'images' | 'containers' | 'networks' | 'volumes' | 'buildCache'

/** 磁盘清理中心的可回收空间概览 */
export interface CleanupOverview {
  images: { count: number; bytes: number }
  containers: { count: number }
  networks: { count: number }
  volumes: { count: number; bytes: number }
  buildCache: { bytes: number }
}

export interface SystemInfo {
  serverVersion: string
  os: string
  arch: string
  cpus: number
  memory: number
  dockerRootDir: string
  images: number
  containers: number
  containersRunning: number
  volumes: number
}

export interface DockerNetwork {
  id: string
  name: string
  driver: string
  scope: string
  subnet: string
  containers: number
}

export interface DockerVolume {
  name: string
  driver: string
  mountpoint: string
  createdAt: string
  sizeBytes: number
}

export interface ComposeProject {
  name: string
  status: string
  configFiles: string
  workingDir: string
  services: number
}

export interface ComposeServiceInfo {
  name: string
  image: string
  profiles: string[]
  dependsOn: string[]
  environment: Record<string, string>
  ports: string[]
  status: string
}

export interface ComposeProjectDetail {
  name: string
  configFiles: string
  services: ComposeServiceInfo[]
  profiles: string[]
}

/** 从本地配置部署 Compose 项目的参数；路径可以是 Windows 路径或 WSL 路径 */
export interface ComposeDeployOptions {
  configFiles: string[]
  projectName?: string
  envFile?: string
  profiles?: string[]
  build?: boolean
  pull?: boolean
  forceRecreate?: boolean
}

export interface WslDistro {
  name: string
  state: 'Running' | 'Stopped' | string
  version: string
  isDefault: boolean
}

export interface WslStats {
  distro: string
  memTotalMb: number
  memUsedMb: number
  diskTotalMb: number
  diskUsedMb: number
  cpuLoad: number
}

export type ScanSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN'

/** 扫描引擎配置；trivyPath 留空表示使用 WSL PATH 中的 trivy */
export interface ScanConfig {
  trivyPath: string
}

export type ScanReportFormat = 'json' | 'sarif' | 'spdx'

export interface ScanStatus {
  installed: boolean
  version: string
  path: string
  message: string
}

export interface ScanVulnerability {
  id: string
  severity: ScanSeverity
  packageName: string
  installedVersion: string
  fixedVersion: string
  title: string
  url: string
  target: string
}

export interface ScanRecord {
  id: string
  image: string
  imageId: string
  time: string
  durationMs: number
  ok: boolean
  error: string
  counts: Record<ScanSeverity, number>
  vulnerabilities: ScanVulnerability[]
}

export interface OperationRecord {
  id: string
  time: string
  action: string
  target: string
  ok: boolean
  detail: string
}

/** 单个 AI 服务商配置。apiKey 仅保存在主进程本地存储，不随视图返回明文。 */
export interface AiProvider {
  /** 唯一标识 */
  id: string
  /** 服务商预设标识或 custom */
  preset: string
  /** 用户自定义显示名称 */
  name: string
  /** OpenAI 兼容接口根地址，例如 https://api.deepseek.com/v1 */
  baseUrl: string
  apiKey: string
  /** 是否启用（启用的服务商模型才会出现在选择器中） */
  enabled: boolean
  /** 从 /models 拉取到的全部可用模型 */
  availableModels: string[]
  /** 用户勾选接入的模型；为空时允许手动填写模型名 */
  selectedModels: string[]
  /** 最近一次拉取模型列表的时间 */
  modelsFetchedAt: string
}

/** AI 全局设置：多服务商 + 生成参数 + 当前选中模型 */
export interface AiConfig {
  providers: AiProvider[]
  /** 当前使用的模型，格式为 providerId::model */
  activeModel: string
  temperature: number
  maxTokens: number
  systemPrompt: string
}

/** 服务商视图：密钥以掩码呈现 */
export interface AiProviderView extends Omit<AiProvider, 'apiKey'> {
  apiKeyMasked: string
  hasApiKey: boolean
}

/** 返回给渲染层的配置视图 */
export interface AiConfigView {
  providers: AiProviderView[]
  activeModel: string
  temperature: number
  maxTokens: number
  systemPrompt: string
}

/** 服务商输入：apiKey 留空表示保留原值 */
export type AiProviderInput = Omit<AiProvider, 'apiKey' | 'availableModels' | 'modelsFetchedAt'> & {
  apiKey: string
  availableModels?: string[]
  modelsFetchedAt?: string
}

/** 供模型下拉使用的选项 */
export interface AiModelOption {
  /** 格式为 providerId::model */
  value: string
  label: string
  providerId: string
  providerName: string
  model: string
}

export interface AiChatMessage {
  role: 'user' | 'assistant'
  content: string
  time: string
  /** 该条回答的 token 用量（仅 assistant） */
  usage?: AiTokenUsage
  /** 该条回答期间执行的命令（仅 assistant） */
  toolCalls?: AiToolCall[]
}

/** 带入 AI 助手的分析上下文 */
export interface AiAnalysisContext {
  title: string
  content: string
}

export interface AiChatSession {
  id: string
  title: string
  messages: AiChatMessage[]
  createdAt: string
  updatedAt: string
  /** 会话归属的模块 key；旧数据缺省时视为 AI 助手模块 */
  moduleId?: string
}

export interface PortCheckResult {
  spec: string
  host: string
  port: number
  occupied: boolean
}

export interface ContainerCreateOptions {
  image: string
  name: string
  ports: string[]
  volumes: string[]
  env: string[]
  network: string
  restartPolicy: string
  command: string
  privileged: boolean
}

export interface AppEvent {
  type: 'progress' | 'log' | 'exec' | 'execExit' | 'notice' | 'ai' | 'aiTool' | 'aiUsage' | 'dockerEvent' | 'updateAvailable' | 'pty' | 'voiceHotkey'
  jobId: string
  data: string
  done?: boolean
  /** aiTool 事件：start（命令开始）/ output（实时输出）/ end（结束） */
  tool?: 'start' | 'output' | 'end'
  ok?: boolean
}

/** 单次 AI 调用的 token 用量 */
export interface AiTokenUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

/** AI 对话返回结果 */
export interface AiChatResult {
  content: string
  usage?: AiTokenUsage
}

/** AI 工具调用（执行命令）的记录，随会话保存 */
export interface AiToolCall {
  id: string
  command: string
  reason: string
  status: 'running' | 'done' | 'failed' | 'stopped'
  output: string
  startedAt: string
  finishedAt?: string
  /** 执行计划摘要，在执行前展示 */
  plan?: string[]
  /** 白名单校验结果 */
  allowed?: boolean
  /** 风险等级：当前只读命令均为 low */
  risk?: 'low' | 'medium'
}

export interface AiToolPolicy {
  commands: string[]
  blockedPattern: string
}

export type BuildMode = 'dockerfile' | 'script'
export type PostBuildAction = 'none' | 'run' | 'push'

export interface BuildArgItem {
  key: string
  value: string
}

export interface BuildProject {
  id: string
  name: string
  directory: string
  mode: BuildMode
  dockerfileName: string
  scriptPath: string
  scriptArgs: string
  imageTags: string[]
  buildArgs: BuildArgItem[]
  target: string
  platform: string
  noCache: boolean
  pull: boolean
  postAction: PostBuildAction
  postRunName: string
  postRunPorts: string[]
  postRunEnv: string[]
  postPushImage: string
  createdAt: string
  updatedAt: string
  lastBuildAt: string
  lastBuildOk: boolean
}

export interface BuildRecord {
  id: string
  projectId: string
  projectName: string
  time: string
  durationMs: number
  ok: boolean
  cancelled: boolean
  tags: string[]
  mode: BuildMode
  log: string
}

/** 备份可选内容分组 */
export type BackupSection =
  | 'settings'
  | 'contexts'
  | 'tasks'
  | 'aiConfig'
  | 'aiSessions'
  | 'buildProjects'
  | 'scanConfig'
  | 'history'

/** 自动备份配置：按小时间隔执行，保留最近 N 份自动备份 */
export interface AutoBackupConfig {
  enabled: boolean
  intervalHours: number
  keepCount: number
  sections: BackupSection[]
  includeSecrets: boolean
  lastRunAt: string
}

/** 自动更新配置。repo 固定为开源仓库，仍兼容 owner/repo 或 GitHub Releases URL */
export interface UpdateConfig {
  enabled: boolean
  repo: string
  checkOnStartup: boolean
  lastCheckAt: string
  lastVersion: string
  /** 最近一次自动检查结果，供设置页直接展示，无需再次人工触发 */
  lastResult: UpdateInfo | null
}

/** 首次启动 GitHub Star 校验状态 */
export interface StarGateConfig {
  verified: boolean
  username: string
  verifiedAt: string
}

/** 更新检查结果 */
export interface UpdateInfo {
  currentVersion: string
  latestVersion: string
  publishedAt: string
  notes: string
  downloadUrl: string
  pageUrl: string
  available: boolean
}

/** 备份文件元数据（存在备份 JSON 顶部，恢复时校验） */
export interface BackupInfo {
  fileName: string
  createdAt: string
  appVersion: string
  sections: BackupSection[]
  includeSecrets: boolean
  size: number
  /** 是否存在于本机备份目录 */
  local: boolean
}

export interface Api {
  getSettings(): Promise<Result<AppSettings>>
  saveSettings(settings: AppSettings): Promise<Result<AppSettings>>
  testConnection(): Promise<Result<{ version: string; endpoint: string }>>
  chooseSaveFile(defaultName: string, filters?: Array<{ name: string; extensions: string[] }>): Promise<Result<string>>
  chooseOpenFile(): Promise<Result<string>>

  listImages(): Promise<Result<DockerImage[]>>
  pullImage(jobId: string, reference: string): Promise<Result>
  removeImage(id: string, force: boolean): Promise<Result>
  removeImages(targets: ImageDeleteTarget[]): Promise<Result<RemoveImagesResult>>
  pruneImages(): Promise<Result<string>>
  inspectImage(id: string): Promise<Result<string>>
  saveImage(id: string, filePath: string): Promise<Result>
  loadImage(filePath: string): Promise<Result>
  pushImage(jobId: string, reference: string, username?: string, password?: string): Promise<Result>

  getScanConfig(): Promise<Result<ScanConfig>>
  saveScanConfig(config: ScanConfig): Promise<Result<ScanConfig>>
  getScanStatus(): Promise<Result<ScanStatus>>
  installTrivy(jobId: string): Promise<Result>
  installOfflineTrivy(): Promise<Result<{ path: string; version: string }>>
  scanImage(jobId: string, image: string, imageId: string): Promise<Result>
  listScanRecords(): Promise<Result<ScanRecord[]>>
  clearScanRecords(): Promise<Result>
  exportScanReport(recordId: string, format: ScanReportFormat, filePath: string): Promise<Result>
  getScanIgnores(): Promise<Result<string[]>>
  setScanIgnores(ids: string[]): Promise<Result<string[]>>

  listContainers(all: boolean): Promise<Result<DockerContainer[]>>
  createContainer(options: ContainerCreateOptions): Promise<Result<string>>
  checkPortOccupancy(ports: string[]): Promise<Result<PortCheckResult[]>>
  containerAction(id: string, action: ContainerAction): Promise<Result>
  containerBatchAction(ids: string[], action: ContainerAction): Promise<Result>
  inspectContainer(id: string): Promise<Result<string>>
  /** 容器文件管理：列出目录、上传、下载 */
  listContainerFiles(id: string, dir: string): Promise<Result<ContainerFileItem[]>>
  downloadContainerFile(id: string, remotePath: string, localPath: string): Promise<Result>
  uploadContainerFile(id: string, localPath: string, remoteDir: string): Promise<Result>
  /** 容器提交为镜像 */
  commitContainer(
    id: string,
    repository: string,
    tag: string,
    message: string,
    author: string
  ): Promise<Result<string>>
  /** 容器健康状态（来自 inspect 的 Health.Status） */
  getContainerHealth(id: string): Promise<Result<string>>
  /** 事件驱动同步：监听 docker events 并在资源变化时广播刷新 */
  startDockerEvents(jobId: string): Promise<Result>
  startLogs(jobId: string, id: string, follow: boolean): Promise<Result>
  startExec(jobId: string, id: string): Promise<Result>
  execWrite(jobId: string, data: string): Promise<Result>
  execResize(jobId: string, cols: number, rows: number): Promise<Result>
  stopJob(jobId: string): Promise<Result>

  getStats(): Promise<Result<ContainerStats[]>>
  getSystemInfo(): Promise<Result<SystemInfo>>
  getDiskUsage(): Promise<Result<DiskUsageItem[]>>
  pruneSystem(): Promise<Result<string>>
  /** 磁盘清理中心：聚合各类可回收空间，按选择执行清理 */
  getCleanupOverview(): Promise<Result<CleanupOverview>>
  runCleanup(targets: CleanupTarget[]): Promise<Result<CleanupResult[]>>
  /** 在系统默认浏览器中打开地址（端口映射直达） */
  openExternal(url: string): Promise<Result>

  listNetworks(): Promise<Result<DockerNetwork[]>>
  createNetwork(name: string, driver: string, subnet: string): Promise<Result>
  removeNetwork(id: string): Promise<Result>
  inspectNetwork(id: string): Promise<Result<string>>

  listVolumes(): Promise<Result<DockerVolume[]>>
  createVolume(name: string, driver: string): Promise<Result>
  removeVolume(name: string): Promise<Result>
  inspectVolume(name: string): Promise<Result<string>>
  pruneVolumes(): Promise<Result<string>>

  listCompose(): Promise<Result<ComposeProject[]>>
  composeAction(project: string, action: 'up' | 'down' | 'restart' | 'pull', configFiles: string, profiles?: string[]): Promise<Result<string>>
  composeConfig(configFiles: string): Promise<Result<ComposeProjectDetail>>
  readComposeEnv(configFiles: string): Promise<Result<string>>
  writeComposeEnv(configFiles: string, content: string): Promise<Result>
  chooseComposeFiles(): Promise<Result<string[]>>
  chooseComposeDirectory(): Promise<Result<string>>
  listComposeFilesInDirectory(directory: string): Promise<Result<string[]>>
  deployCompose(options: ComposeDeployOptions): Promise<Result<string>>

  listWsl(): Promise<Result<WslDistro[]>>
  setWslState(name: string, start: boolean): Promise<Result>
  getWslStats(name: string): Promise<Result<WslStats>>
  readWslConfig(): Promise<Result<string>>
  writeWslConfig(content: string): Promise<Result>
  chooseWslInstallDirectory(): Promise<Result<string>>
  backupWslDistro(name: string, filePath: string): Promise<Result>
  restoreWslDistro(name: string, installDir: string, tarPath: string): Promise<Result>
  getWslVhdPath(name: string): Promise<Result<string>>
  compactWslVhd(name: string): Promise<Result<string>>

  listHistory(): Promise<Result<OperationRecord[]>>
  clearHistory(): Promise<Result>

  chooseBuildDirectory(): Promise<Result<string>>
  chooseBuildScript(): Promise<Result<string>>
  listBuildProjects(): Promise<Result<BuildProject[]>>
  saveBuildProject(project: BuildProject): Promise<Result<BuildProject>>
  removeBuildProject(id: string): Promise<Result>
  readBuildFile(projectId: string, file: 'dockerfile' | 'dockerignore' | 'script'): Promise<Result<string>>
  writeBuildFile(
    projectId: string,
    file: 'dockerfile' | 'dockerignore' | 'script',
    content: string
  ): Promise<Result>
  startBuild(jobId: string, projectId: string, argOverrides?: BuildArgItem[]): Promise<Result>
  cancelBuild(jobId: string): Promise<Result>
  listBuildRecords(projectId: string): Promise<Result<BuildRecord[]>>
  clearBuildRecords(projectId: string): Promise<Result>

  getAiConfig(): Promise<Result<AiConfigView>>
  saveAiConfig(config: {
    providers: AiProviderInput[]
    activeModel: string
    temperature: number
    maxTokens: number
    systemPrompt: string
  }): Promise<Result<AiConfigView>>
  fetchAiModels(providerId: string): Promise<Result<string[]>>
  testAiConfig(providerId: string, model: string): Promise<Result<{ model: string; reply: string }>>
  aiChat(
    jobId: string,
    messages: AiChatMessage[],
    context?: AiAnalysisContext,
    modelRef?: string,
    modules?: string[]
  ): Promise<Result<AiChatResult>>
  stopAiChat(jobId: string): Promise<Result>
  stopAiTool(jobId: string, toolId: string): Promise<Result>
  getAiToolPolicy(): Promise<Result<AiToolPolicy>>
  listAiSessions(moduleId?: string): Promise<Result<AiChatSession[]>>
  saveAiSession(session: AiChatSession): Promise<Result<AiChatSession>>
  removeAiSession(id: string): Promise<Result>
  clearAiSessions(moduleId?: string): Promise<Result>

  getAutoLaunch(): Promise<Result<boolean>>
  setAutoLaunch(enabled: boolean): Promise<Result<boolean>>
  hideWindow(): Promise<Result>
  showWindow(): Promise<Result>
  quitApp(): Promise<Result>

  /** Docker 上下文管理 */
  listContexts(): Promise<Result<DockerContext[]>>
  saveContext(context: DockerContext): Promise<Result<DockerContext[]>>
  removeContext(id: string): Promise<Result<DockerContext[]>>
  activateContext(id: string): Promise<Result<AppSettings>>
  /** 测试指定上下文（不切换当前连接），返回版本信息 */
  testContext(id: string): Promise<Result<string>>
  getOfflineAssets(): Promise<Result<{ path: string; trivy: boolean; readme: boolean }>>

  /** WSL 文件管理 */
  listWslFiles(distro: string, dir: string): Promise<Result<WslFileEntry[]>>
  getWslHome(distro: string): Promise<Result<string>>
  uploadWslFiles(distro: string, sources: string[], destDir: string): Promise<Result<string[]>>
  downloadWslFiles(distro: string, sources: string[], destDir: string): Promise<Result<string[]>>
  deleteWslFiles(distro: string, paths: string[]): Promise<Result<number>>
  createWslDirectory(distro: string, parent: string, name: string): Promise<Result<string>>
  chooseLocalPath(mode: 'files' | 'directory'): Promise<Result<string[]>>
  /** WSL 终端（真实 PTY） */
  startWslShell(jobId: string, distro: string, cols: number, rows: number): Promise<Result>
  wslShellWrite(jobId: string, data: string): Promise<Result>
  wslShellResize(jobId: string, cols: number, rows: number): Promise<Result>
  stopWslShell(jobId: string): Promise<Result>
  /** 终端剪贴板（走主进程，避免浏览器 clipboard-read 权限限制） */
  clipboardWriteText(text: string): Promise<Result>
  clipboardReadText(): Promise<Result<string>>

  /** 离线语音输入（Whisper 本地模型，音频不出本机） */
  getVoiceStatus(): Promise<Result<{ available: boolean; ready: boolean }>>
  preloadVoiceModel(): Promise<Result>
  transcribeVoice(samples: number[], language?: string): Promise<Result<string>>
  getVoiceHotkey(): Promise<Result<string>>
  saveVoiceHotkey(accelerator: string): Promise<Result<string>>

  /** 备份与恢复 */
  createBackup(sections: BackupSection[], includeSecrets: boolean): Promise<Result<BackupInfo>>
  listBackups(): Promise<Result<BackupInfo[]>>
  deleteBackup(fileName: string): Promise<Result>
  restoreBackup(fileName: string, sections: BackupSection[]): Promise<Result>
  readBackupFile(): Promise<Result<string>>
  importBackupFile(content: string): Promise<Result<BackupInfo>>
  getAutoBackupConfig(): Promise<Result<AutoBackupConfig>>
  saveAutoBackupConfig(config: AutoBackupConfig): Promise<Result<AutoBackupConfig>>
  runAutoBackupNow(): Promise<Result<BackupInfo | null>>

  /** 自动更新（系统自动检查，GitHub Releases 校验） */
  getUpdateConfig(): Promise<Result<UpdateConfig>>
  saveUpdateConfig(config: UpdateConfig): Promise<Result<UpdateConfig>>
  checkUpdate(): Promise<Result<UpdateInfo>>

  /** 首次启动 GitHub Star 校验 */
  getStarGateStatus(): Promise<Result<StarGateConfig>>
  verifyGithubStar(username: string): Promise<Result<StarGateConfig>>

  /** 定时任务调度 */
  listTasks(): Promise<Result<ScheduledTask[]>>
  saveTask(task: ScheduledTask): Promise<Result<ScheduledTask[]>>
  removeTask(id: string): Promise<Result<ScheduledTask[]>>
  runTaskNow(id: string): Promise<Result>

  /** 当前语言（解析 system 后的实际语言） */
  getLanguage(): Promise<Result<'zh' | 'en'>>

  onEvent(listener: (event: AppEvent) => void): () => void
}
