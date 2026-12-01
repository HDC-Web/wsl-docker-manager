import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Radio,
  Select,
  Slider,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography
} from 'antd'
import {
  ApiOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  DesktopOutlined,
  DownloadOutlined,
  ImportOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  SaveOutlined,
  SlidersOutlined,
  UploadOutlined
} from '@ant-design/icons'
import type {
  AiConfigView,
  AiProviderInput,
  AiProviderView,
  AppSettings,
  AutoBackupConfig,
  BackupInfo,
  BackupSection,
  DockerMode,
  LanguageMode,
  ThemeMode,
  UpdateConfig,
  UpdateInfo
} from '../../shared/types'
import { errorMessage, newJobId, unwrap } from '../lib'
import { setLang, tr } from '../i18n'
import ContextsTab from '../components/ContextsTab'

const { Text, Paragraph } = Typography

interface AiPreset {
  id: string
  name: string
  baseUrl: string
}

const AI_PRESETS: AiPreset[] = [
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1' },
  { id: 'qwen', name: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { id: 'kimi', name: 'Kimi (Moonshot)', baseUrl: 'https://api.moonshot.cn/v1' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  { id: 'ollama', name: '本地 Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
  { id: 'custom', name: '自定义（OpenAI 兼容）', baseUrl: '' }
]

/** 设置页内部使用的服务商表单值，apiKey 为空表示保留原值 */
type ProviderDraft = AiProviderView & { apiKey: string }

interface SettingsPageProps {
  onConnectionChanged: () => void
  onThemeChanged?: (theme: ThemeMode) => void
}

type SettingsTab = 'connection' | 'general' | 'keepAlive' | 'desktop' | 'contexts' | 'enterprise' | 'backup' | 'update' | 'aiProviders' | 'aiParams'

const BACKUP_SECTIONS: Array<{ key: BackupSection; label: string; hint: string }> = [
  { key: 'settings', label: '基础配置', hint: '连接参数、主题语言、保活与桌面集成' },
  { key: 'contexts', label: '连接上下文', hint: '多 WSL / TCP / SSH 环境配置' },
  { key: 'tasks', label: '定时任务', hint: '清理、扫描、容器操作计划' },
  { key: 'aiConfig', label: 'AI 配置', hint: '服务商、模型参数与提示词' },
  { key: 'aiSessions', label: 'AI 会话', hint: '按模块隔离的对话记录' },
  { key: 'buildProjects', label: '镜像制作', hint: '项目、build-arg 与构建记录' },
  { key: 'scanConfig', label: '漏洞扫描', hint: 'Trivy 配置、扫描记录与忽略清单' },
  { key: 'history', label: '操作历史', hint: '全部操作审计记录（数据量较大）' }
]

export default function SettingsPage({ onConnectionChanged, onThemeChanged }: SettingsPageProps): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [form] = Form.useForm<AppSettings>()
  const [activeTab, setActiveTab] = useState<SettingsTab>('connection')
  useEffect(() => {
    const onOpenTab = (event: Event): void => {
      const tab = (event as CustomEvent<string>).detail
      const allowed: SettingsTab[] = ['connection', 'general', 'keepAlive', 'desktop', 'contexts', 'enterprise', 'backup', 'update', 'aiProviders', 'aiParams']
      if (allowed.includes(tab as SettingsTab)) setActiveTab(tab as SettingsTab)
    }
    window.addEventListener('settings-open-tab', onOpenTab)
    return () => window.removeEventListener('settings-open-tab', onOpenTab)
  }, [])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)

  const [aiLoading, setAiLoading] = useState(false)
  const [aiSaving, setAiSaving] = useState(false)
  const [aiConfig, setAiConfig] = useState<AiConfigView | null>(null)
  const [drafts, setDrafts] = useState<ProviderDraft[]>([])
  const [activeModel, setActiveModel] = useState('')
  const [temperature, setTemperature] = useState(0.3)
  const [maxTokens, setMaxTokens] = useState(2048)
  const [systemPrompt, setSystemPrompt] = useState('')
  const [fetchingId, setFetchingId] = useState('')
  const [testingId, setTestingId] = useState('')
  const [offlineAssets, setOfflineAssets] = useState<{ path: string; trivy: boolean; readme: boolean } | null>(null)
  const [backupSections, setBackupSections] = useState<BackupSection[]>(
    BACKUP_SECTIONS.filter((item) => item.key !== 'history').map((item) => item.key)
  )
  const [backupIncludeSecrets, setBackupIncludeSecrets] = useState(true)
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [backupBusy, setBackupBusy] = useState(false)
  const [restoreSections, setRestoreSections] = useState<BackupSection[]>([])
  const [autoBackup, setAutoBackup] = useState<AutoBackupConfig | null>(null)
  const [autoBackupSaving, setAutoBackupSaving] = useState(false)
  const [updateConfig, setUpdateConfig] = useState<UpdateConfig | null>(null)
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null)
  const [updateBusy, setUpdateBusy] = useState(false)
  const [updateSaving, setUpdateSaving] = useState(false)

  const loadBackups = useCallback(async (): Promise<void> => {
    try {
      setBackups(await unwrap(window.api.listBackups()))
    } catch {
      setBackups([])
    }
  }, [])

  useEffect(() => {
    void unwrap(window.api.getOfflineAssets()).then(setOfflineAssets).catch(() => undefined)
    void loadBackups()
    void unwrap(window.api.getAutoBackupConfig()).then(setAutoBackup).catch(() => undefined)
    void unwrap(window.api.getUpdateConfig()).then(setUpdateConfig).catch(() => undefined)
  }, [loadBackups])

  const saveAutoBackup = async (next: AutoBackupConfig): Promise<void> => {
    setAutoBackup(next)
    setAutoBackupSaving(true)
    try {
      const saved = await unwrap(window.api.saveAutoBackupConfig(next))
      setAutoBackup(saved)
      message.success(tr('自动备份设置已保存'))
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setAutoBackupSaving(false)
    }
  }

  const checkUpdate = async (): Promise<void> => {
    setUpdateBusy(true)
    setUpdateInfo(null)
    try {
      const info = await unwrap(window.api.checkUpdate())
      setUpdateInfo(info)
      if (!info.available) message.success(tr('已是最新版本'))
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setUpdateBusy(false)
    }
  }

  const refreshInterval = Form.useWatch('refreshInterval', form)
  const mode = Form.useWatch('mode', form)

  const loadSettings = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const [settings, autoLaunch] = await Promise.all([
        unwrap(window.api.getSettings()),
        unwrap(window.api.getAutoLaunch())
      ])
      form.setFieldsValue({ ...settings, autoLaunch })
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [form, message])

  useEffect(() => {
    void loadSettings()
  }, [loadSettings])

  const loadAiConfig = useCallback(async (): Promise<void> => {
    setAiLoading(true)
    try {
      const config = await unwrap(window.api.getAiConfig())
      setAiConfig(config)
      setDrafts(config.providers.map((provider) => ({ ...provider, apiKey: '' })))
      setActiveModel(config.activeModel)
      setTemperature(config.temperature)
      setMaxTokens(config.maxTokens)
      setSystemPrompt(config.systemPrompt)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setAiLoading(false)
    }
  }, [message])

  useEffect(() => {
    void loadAiConfig()
  }, [loadAiConfig])

  const handleSave = async (): Promise<void> => {
    let values: AppSettings
    try {
      values = await form.validateFields()
    } catch {
      return
    }
    setSaving(true)
    try {
      await unwrap(window.api.saveSettings(values))
      const actual = await unwrap(window.api.getAutoLaunch())
      form.setFieldValue('autoLaunch', actual)
      message.success('设置已保存')
      onConnectionChanged()
      onThemeChanged?.(values.theme)
      const lang = await unwrap(window.api.getLanguage())
      setLang(lang)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const exportConfig = async (): Promise<void> => {
    try {
      const defaultName = `wsl-docker-manager-config-${new Date().toISOString().slice(0, 10)}.json`
      const saved = await unwrap(window.api.saveConfigFile(defaultName))
      message.success(saved ? `配置已导出到 ${saved}` : '配置已导出')
    } catch (error) {
      if (!/未选择|取消/.test(errorMessage(error))) message.error(errorMessage(error))
    }
  }

  const importConfig = async (): Promise<void> => {
    try {
      const content = await unwrap(window.api.chooseConfigFile())
      await unwrap(window.api.importConfig(content))
      message.success('配置已导入，建议重启应用以完全生效')
      await loadSettings()
      await loadAiConfig()
      onConnectionChanged()
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const createBackup = async (): Promise<void> => {
    if (backupSections.length === 0) {
      message.warning('请至少选择一项备份内容')
      return
    }
    setBackupBusy(true)
    try {
      const info = await unwrap(window.api.createBackup(backupSections, backupIncludeSecrets))
      message.success(`备份已创建：${info.fileName}`)
      await loadBackups()
      setRestoreSections(backupSections)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setBackupBusy(false)
    }
  }

  const removeBackup = async (fileName: string): Promise<void> => {
    try {
      await unwrap(window.api.deleteBackup(fileName))
      message.success('备份已删除')
      await loadBackups()
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const restoreFromLocal = async (backup: BackupInfo): Promise<void> => {
    const sections = restoreSections.length > 0
      ? restoreSections.filter((item) => backup.sections.includes(item))
      : backup.sections
    if (sections.length === 0) {
      message.warning('该备份没有可恢复的内容')
      return
    }
    setBackupBusy(true)
    try {
      await unwrap(window.api.restoreBackup(backup.fileName, sections))
      message.success(`已从 ${backup.fileName} 恢复 ${sections.length} 项内容，建议重启应用以完全生效`)
      await loadSettings()
      await loadAiConfig()
      onConnectionChanged()
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setBackupBusy(false)
    }
  }

  const restoreFromFile = async (): Promise<void> => {
    try {
      const content = await unwrap(window.api.readBackupFile())
      const info = await unwrap(window.api.importBackupFile(content))
      message.success('外部备份已导入本机备份目录')
      await loadBackups()
      setRestoreSections(info.sections)
      void info
    } catch (error) {
      if (!/未选择|取消/.test(errorMessage(error))) message.error(errorMessage(error))
    }
  }

  const handleTest = async (): Promise<void> => {
    setTesting(true)
    try {
      const info = await unwrap(window.api.testConnection())
      message.success(`连接正常，引擎版本 ${info.version}（${info.endpoint}）`)
    } catch (error) {
      message.error(`连接失败：${errorMessage(error)}`)
    } finally {
      setTesting(false)
    }
  }

  const updateDraft = (id: string, patch: Partial<ProviderDraft>): void => {
    setDrafts((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }

  const addProvider = (presetId: string): void => {
    const preset = AI_PRESETS.find((item) => item.id === presetId)
    if (!preset) return
    const draft: ProviderDraft = {
      id: newJobId('provider'),
      preset: preset.id,
      name: preset.name,
      baseUrl: preset.baseUrl,
      apiKey: '',
      enabled: true,
      availableModels: [],
      selectedModels: [],
      modelsFetchedAt: '',
      apiKeyMasked: '',
      hasApiKey: false
    }
    setDrafts((current) => [draft, ...current])
  }

  const removeProvider = (id: string): void => {
    setDrafts((current) => current.filter((item) => item.id !== id))
    if (activeModel.startsWith(`${id}::`)) setActiveModel('')
  }

  /** 拉取模型列表：先保存当前配置（含密钥），再调用 /models */
  const fetchModels = async (provider: ProviderDraft): Promise<void> => {
    if (!provider.baseUrl.trim()) {
      message.warning('请先填写 API 地址')
      return
    }
    setFetchingId(provider.id)
    try {
      await persistAi(true)
      const models = await unwrap(window.api.fetchAiModels(provider.id))
      setDrafts((current) => current.map((item) => (
        item.id === provider.id
          ? { ...item, availableModels: models, selectedModels: models, modelsFetchedAt: new Date().toISOString() }
          : item
      )))
      message.success(`已获取 ${models.length} 个模型，请勾选需要接入的模型`)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setFetchingId('')
    }
  }

  const testProvider = async (provider: ProviderDraft): Promise<void> => {
    const model = provider.selectedModels[0] || provider.availableModels[0] || ''
    if (!model) {
      message.warning('请先获取或填写模型名称')
      return
    }
    setTestingId(provider.id)
    try {
      await persistAi(true)
      const result = await unwrap(window.api.testAiConfig(provider.id, model))
      message.success(`连接正常：${result.model}（${result.reply}）`)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setTestingId('')
    }
  }

  /** 把当前草稿写入主进程；silent 用于拉取/测试前的临时保存 */
  const persistAi = async (silent = false): Promise<void> => {
    const providers: AiProviderInput[] = drafts.map((item) => ({
      id: item.id,
      preset: item.preset,
      name: item.name.trim() || '未命名服务商',
      baseUrl: item.baseUrl.trim(),
      apiKey: item.apiKey,
      enabled: item.enabled,
      availableModels: item.availableModels,
      selectedModels: item.selectedModels,
      modelsFetchedAt: item.modelsFetchedAt
    }))
    const result = await unwrap(window.api.saveAiConfig({
      providers,
      activeModel,
      temperature,
      maxTokens,
      systemPrompt
    }))
    if (!silent) {
      await loadAiConfig()
      message.success('AI 配置已保存')
    } else {
      setAiConfig(result)
    }
  }

  const handleSaveAi = async (): Promise<void> => {
    setAiSaving(true)
    try {
      await persistAi(false)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setAiSaving(false)
    }
  }

  /** 所有已启用服务商中勾选的模型 */
  const modelOptions = useMemo(() => {
    const options: Array<{ value: string; label: string }> = []
    for (const provider of drafts) {
      if (!provider.enabled) continue
      for (const model of provider.selectedModels) {
        options.push({
          value: `${provider.id}::${model}`,
          label: `${provider.name} / ${model}`
        })
      }
    }
    return options
  }, [drafts])

  const tabItems = [
    {
      key: 'connection',
      label: <span><ApiOutlined /> Docker 连接</span>,
      forceRender: true,
      children: (
        <Card size="small">
          <Alert
            type="info"
            showIcon
            message="接入方式"
            description={
              <Space direction="vertical" size={2} style={{ width: '100%' }}>
                <Paragraph style={{ margin: 0 }}>
                  {tr('WSL 模式通过 wsl.exe -d 发行版 -e docker 调用；TCP 模式通过 docker -H tcp://host:port 连接引擎；SSH 模式通过 docker -H ssh://user@host:port 连接远端。')}
                </Paragraph>
                <Paragraph style={{ margin: 0 }}>{tr('修改接入配置后，建议点击右上角“测试连接”确认可用。')}</Paragraph>
              </Space>
            }
            style={{ marginBottom: 20 }}
          />
          <Form.Item name="mode" label="接入模式">
            <Radio.Group
              options={[
                { label: 'WSL', value: 'wsl' as DockerMode },
                { label: 'TCP', value: 'tcp' as DockerMode },
                { label: 'SSH', value: 'ssh' as DockerMode }
              ]}
            />
          </Form.Item>
          <Form.Item name="distro" label="WSL 发行版名称" extra="WSL 模式下使用的发行版，例如 Ubuntu-22.04">
            <Input placeholder="例如 Ubuntu-22.04" />
          </Form.Item>
          <Form.Item name="tcpHost" label="TCP 主机" extra="TCP 模式下 Docker 引擎所在主机">
            <Input placeholder="例如 localhost" />
          </Form.Item>
          <Form.Item name="tcpPort" label="TCP 端口">
            <InputNumber min={1} max={65535} style={{ width: 160 }} />
          </Form.Item>
          {mode === 'ssh' && (
            <>
              <Form.Item name="sshHost" label="SSH 主机"><Input placeholder="192.168.1.100" /></Form.Item>
              <Form.Item name="sshPort" label="SSH 端口"><InputNumber min={1} max={65535} style={{ width: 160 }} /></Form.Item>
              <Form.Item name="sshUser" label="SSH 用户名"><Input placeholder="root" /></Form.Item>
              <Form.Item name="privateKeyPath" label={tr('私钥路径（可选）')} extra={tr('填写后会自动复制到 WSL 并写入 ~/.ssh/config 别名；留空则使用默认密钥或 ssh-agent。')}>
                <Input placeholder="C:\\Users\\me\\.ssh\\id_ed25519" />
              </Form.Item>
            </>
          )}
        </Card>
      )
    },
    {
      key: 'general',
      label: <span><SlidersOutlined /> 界面与刷新</span>,
      forceRender: true,
      children: (
        <Card size="small">
          <Alert
            type="info"
            showIcon
            message="刷新与主题"
            description="主题切换在保存后立即生效；刷新间隔用于列表自动更新频率。"
            style={{ marginBottom: 20 }}
          />
          <Form.Item
            name="refreshInterval"
            label="刷新间隔"
            extra={`当前：${refreshInterval ?? 5} 秒（1 ~ 30 秒）`}
          >
            <Slider min={1} max={30} />
          </Form.Item>
          <Form.Item name="autoRefresh" label="自动刷新" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item name="theme" label="主题" extra="保存后立即生效">
            <Radio.Group
              options={[
                { label: '浅色', value: 'light' as ThemeMode },
                { label: '深色', value: 'dark' as ThemeMode },
                { label: '跟随系统', value: 'system' as ThemeMode }
              ]}
            />
          </Form.Item>
          <Form.Item name="language" label="界面语言" extra="保存后立即生效；跟随系统时根据 Windows 显示语言自动选择">
            <Radio.Group
              options={[
                { label: '简体中文', value: 'zh' as LanguageMode },
                { label: 'English', value: 'en' as LanguageMode },
                { label: '跟随系统', value: 'system' as LanguageMode }
              ]}
            />
          </Form.Item>
        </Card>
      )
    },
    {
      key: 'keepAlive',
      label: <span><ClockCircleOutlined /> WSL 保活</span>,
      forceRender: true,
      children: (
        <Card size="small">
          <Alert
            type="info"
            showIcon
            message="减少冷启动等待"
            description="保活会定期执行 docker info，让 WSL 与 Docker 保持热状态；常驻会话可进一步避免重复启动 WSL。"
            style={{ marginBottom: 20 }}
          />
          <Form.Item
            name="keepAliveInterval"
            label="WSL 保活间隔"
            extra="按间隔执行一次 docker info；0 表示关闭，仅 WSL 接入模式生效。"
          >
            <Select
              style={{ width: 160 }}
              options={[
                { label: '关闭', value: 0 },
                { label: '1 分钟', value: 1 },
                { label: '5 分钟', value: 5 },
                { label: '10 分钟', value: 10 },
                { label: '30 分钟', value: 30 }
              ]}
            />
          </Form.Item>
          <Form.Item
            name="keepWslSession"
            label="WSL 常驻会话"
            valuePropName="checked"
            extra="开启后保持一个 WSL 会话直到应用退出；手动执行 wsl --shutdown 后会自动重连。仅 WSL 接入模式生效。"
          >
            <Switch disabled={mode !== 'wsl'} />
          </Form.Item>
        </Card>
      )
    },
    {
      key: 'desktop',
      label: <span><DesktopOutlined /> 桌面集成</span>,
      forceRender: true,
      children: (
        <Card size="small">
          <Alert
            type="info"
            showIcon
            message="系统托盘"
            description="应用图标位于 Windows 任务栏右下角通知区域。左键单击显示/隐藏窗口，右键菜单可切换自启、最小化与 WSL 常驻会话选项，或彻底退出程序。"
            style={{ marginBottom: 20 }}
          />
          <Form.Item
            name="autoLaunch"
            label="开机自动启动"
            valuePropName="checked"
            extra="Windows 登录后自动运行；以系统实际状态为准，保存后立即生效。"
          >
            <Switch />
          </Form.Item>
          <Form.Item
            name="closeToTray"
            label="关闭窗口时最小化到托盘"
            valuePropName="checked"
            extra="点击右上角关闭按钮时隐藏到任务栏右下角图标，不退出程序。"
          >
            <Switch />
          </Form.Item>
          <Form.Item
            name="startMinimized"
            label="启动时最小化到托盘"
            valuePropName="checked"
            extra="启动后静默运行在托盘，点击右下角图标打开窗口。"
          >
            <Switch />
          </Form.Item>
        </Card>
      )
    },
    {
      key: 'contexts',
      label: <span><ApiOutlined /> 连接上下文</span>,
      forceRender: true,
      children: <ContextsTab onActivated={onConnectionChanged} />
    },
    {
      key: 'enterprise',
      label: <span><ImportOutlined /> 企业部署</span>,
      forceRender: true,
      children: (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Card size="small" title="配置导入 / 导出">
            <Alert type="info" showIcon style={{ marginBottom: 12 }}
              message={tr('批量部署配置')}
              description={tr('导出包含连接、上下文、定时任务、AI 配置等全部设置；导入后可在一台机器上完成配置，再批量分发到其他机器。导出文件包含明文 API Key，请妥善保管。')}
            />
            <Space wrap>
              <Button icon={<DownloadOutlined />} onClick={() => void exportConfig()}>{tr('导出配置')}</Button>
              <Button icon={<ImportOutlined />} onClick={() => void importConfig()}>{tr('导入配置')}</Button>
            </Space>
          </Card>
          <Card size="small" title={tr('静默安装')}>
            <Paragraph style={{ marginBottom: 6 }}>{tr('企业批量部署可在命令行执行安装包，跳过所有交互页面：')}</Paragraph>
            <Paragraph style={{ marginBottom: 6 }}><Text code>WSL-Docker-Manager-Setup.exe /S</Text></Paragraph>
            <Paragraph style={{ marginBottom: 6 }}>{tr('如需预置配置，使用 /CONFIG 指向导出的 JSON 文件，安装后首次启动会自动导入：')}</Paragraph>
            <Paragraph><Text code>WSL-Docker-Manager-Setup.exe /S /CONFIG=&quot;C:\\deploy\\config.json&quot;</Text></Paragraph>
          </Card>
          <Card size="small" title={tr('离线资源')}>
            {offlineAssets ? (
              <Space direction="vertical" size={4}>
                <Text type="secondary">{offlineAssets.path}</Text>
                <Tag color={offlineAssets.trivy ? 'success' : 'default'}>{offlineAssets.trivy ? tr('内置 Trivy 二进制') : tr('未检测到内置 Trivy')}</Tag>
                <Tag color={offlineAssets.readme ? 'success' : 'default'}>{offlineAssets.readme ? tr('离线部署说明') : tr('缺少说明文件')}</Tag>
                <Paragraph style={{ margin: '6px 0 0' }}>
                  {tr('若内网无法下载 Trivy，可将离线包内的 trivy 复制到 WSL 的 ~/.local/bin/trivy，然后在漏洞扫描设置中填写该路径。')}
                </Paragraph>
              </Space>
            ) : <Text type="secondary">{tr('未检测到离线资源目录')}</Text>}
          </Card>
        </Space>
      )
    },
    {
      key: 'backup',
      label: <span><SaveOutlined /> {tr('备份与恢复')}</span>,
      forceRender: true,
      children: (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            message={tr('应用数据备份')}
            description={tr('备份文件保存在本机应用数据目录，可在本页恢复或在其他机器导入。备份包含 API Key 等敏感信息，请妥善保管；选择“排除密钥”后可安全分享，恢复时会保留目标机器已有的密钥。')}
          />
          <Card size="small" title={tr('定时自动备份')} extra={<Button size="small" loading={autoBackupSaving} onClick={() => void saveAutoBackup({ ...(autoBackup ?? { enabled: false, intervalHours: 24, keepCount: 7, sections: backupSections, includeSecrets: false, lastRunAt: '' }), sections: backupSections })}>{tr('保存设置')}</Button>}>
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              <Space wrap>
                <Switch
                  checked={autoBackup?.enabled ?? false}
                  onChange={(enabled) => setAutoBackup((current) => ({
                    enabled,
                    intervalHours: current?.intervalHours ?? 24,
                    keepCount: current?.keepCount ?? 7,
                    sections: current?.sections ?? backupSections,
                    includeSecrets: current?.includeSecrets ?? false,
                    lastRunAt: current?.lastRunAt ?? ''
                  }))}
                />
                <Text>{tr('启用自动备份（应用运行时按间隔执行）')}</Text>
              </Space>
              <Space wrap>
                <Text>{tr('间隔（小时）')}</Text>
                <InputNumber min={1} max={720} value={autoBackup?.intervalHours ?? 24} onChange={(value) => setAutoBackup((current) => ({
                  enabled: current?.enabled ?? false, intervalHours: value ?? 24, keepCount: current?.keepCount ?? 7,
                  sections: current?.sections ?? backupSections, includeSecrets: current?.includeSecrets ?? false, lastRunAt: current?.lastRunAt ?? ''
                }))} />
                <Text>{tr('保留最近份数')}</Text>
                <InputNumber min={1} max={100} value={autoBackup?.keepCount ?? 7} onChange={(value) => setAutoBackup((current) => ({
                  enabled: current?.enabled ?? false, intervalHours: current?.intervalHours ?? 24, keepCount: value ?? 7,
                  sections: current?.sections ?? backupSections, includeSecrets: current?.includeSecrets ?? false, lastRunAt: current?.lastRunAt ?? ''
                }))} />
                <Switch checked={autoBackup?.includeSecrets ?? false} onChange={(includeSecrets) => setAutoBackup((current) => ({
                  enabled: current?.enabled ?? false, intervalHours: current?.intervalHours ?? 24, keepCount: current?.keepCount ?? 7,
                  sections: current?.sections ?? backupSections, includeSecrets, lastRunAt: current?.lastRunAt ?? ''
                }))} />
                <Text>{tr('包含密钥')}</Text>
              </Space>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {tr('使用上方勾选的备份内容；仅清理过期自动备份，不影响手动备份与导入备份。')}
              </Text>
              {autoBackup?.lastRunAt && (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {tr('上次执行：')}{new Date(autoBackup.lastRunAt).toLocaleString()}
                </Text>
              )}
              <Button icon={<ClockCircleOutlined />} loading={backupBusy} onClick={() => void (async () => {
                setBackupBusy(true)
                try {
                  await unwrap(window.api.runAutoBackupNow())
                  message.success(tr('自动备份已完成'))
                  void loadBackups()
                } catch (error) {
                  message.error(errorMessage(error))
                } finally {
                  setBackupBusy(false)
                }
              })()}>{tr('立即执行一次')}</Button>
            </Space>
          </Card>
          <Card size="small" title={tr('创建备份')} extra={<Button size="small" icon={<ReloadOutlined />} onClick={() => void loadBackups()}>{tr('刷新列表')}</Button>}>
            <Paragraph type="secondary" style={{ marginTop: 0 }}>{tr('选择需要备份的内容：')}</Paragraph>
            <Checkbox
              checked={backupSections.length === BACKUP_SECTIONS.length}
              indeterminate={backupSections.length > 0 && backupSections.length < BACKUP_SECTIONS.length}
              onChange={(event) => setBackupSections(event.target.checked ? BACKUP_SECTIONS.map((item) => item.key) : [])}
            >
              {tr('全选')}
            </Checkbox>
            <div style={{ marginTop: 8, marginBottom: 12 }}>
              <Checkbox.Group
                value={backupSections}
                onChange={(values) => setBackupSections(values as BackupSection[])}
                style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                {BACKUP_SECTIONS.map((item) => (
                  <Checkbox key={item.key} value={item.key}>
                    <span>{tr(item.label)}</span>
                    <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>{tr(item.hint)}</Text>
                  </Checkbox>
                ))}
              </Checkbox.Group>
            </div>
            <Space direction="vertical" size={8}>
              <Space>
                <Switch checked={backupIncludeSecrets} onChange={setBackupIncludeSecrets} />
                <Text>{tr('备份中包含 API Key（密钥）')}</Text>
              </Space>
              <Button type="primary" icon={<SaveOutlined />} loading={backupBusy} onClick={() => void createBackup()}>
                {tr('立即备份')}
              </Button>
            </Space>
          </Card>
          <Card size="small" title={tr('备份记录')} extra={<Button size="small" icon={<UploadOutlined />} onClick={() => void restoreFromFile()}>{tr('导入外部备份')}</Button>}>
            <Paragraph type="secondary" style={{ marginTop: 0 }}>
              {tr('恢复时默认还原备份内的全部内容；如需只还原部分内容，先在下方勾选，再点击对应备份的“恢复”。')}
            </Paragraph>
            <div style={{ marginBottom: 12 }}>
              <Text style={{ fontSize: 12 }}>{tr('恢复内容（留空表示全部）：')}</Text>
              <Checkbox.Group
                value={restoreSections}
                onChange={(values) => setRestoreSections(values as BackupSection[])}
                style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}
              >
                {BACKUP_SECTIONS.map((item) => (
                  <Checkbox key={item.key} value={item.key}>{tr(item.label)}</Checkbox>
                ))}
              </Checkbox.Group>
            </div>
            <Table<BackupInfo>
              size="small"
              rowKey="fileName"
              dataSource={backups}
              pagination={{ pageSize: 8, showSizeChanger: true }}
              locale={{ emptyText: tr('暂无备份记录') }}
              columns={[
                { title: tr('备份文件'), dataIndex: 'fileName', ellipsis: true },
                {
                  title: tr('创建时间'), dataIndex: 'createdAt', width: 170,
                  render: (value: string) => new Date(value).toLocaleString()
                },
                {
                  title: tr('内容'), dataIndex: 'sections', ellipsis: true,
                  render: (value: BackupSection[]) => value.map((key) => tr(BACKUP_SECTIONS.find((item) => item.key === key)?.label ?? key)).join('、')
                },
                {
                  title: tr('密钥'), dataIndex: 'includeSecrets', width: 80,
                  render: (value: boolean) => <Tag color={value ? 'warning' : 'success'}>{value ? tr('包含') : tr('已排除')}</Tag>
                },
                {
                  title: tr('大小'), dataIndex: 'size', width: 90,
                  render: (value: number) => `${(value / 1024).toFixed(1)} KB`
                },
                {
                  title: tr('操作'), key: 'actions', width: 130,
                  render: (_, record) => (
                    <Space size={2}>
                      <Button type="link" size="small" loading={backupBusy} onClick={() => void restoreFromLocal(record)}>{tr('恢复')}</Button>
                      <Popconfirm title={tr('确认删除该备份？')} onConfirm={() => void removeBackup(record.fileName)}>
                        <Button type="link" size="small" danger icon={<DeleteOutlined />} />
                      </Popconfirm>
                    </Space>
                  )
                }
              ]}
            />
          </Card>
        </Space>
      )
    },
    {
      key: 'update',
      label: <span><DownloadOutlined /> {tr('自动更新')}</span>,
      forceRender: true,
      children: (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            message={tr('GitHub Releases 更新检查')}
            description={tr('填写仓库（owner/repo）后，可手动检查或启动时静默检查；发现新版本时显示下载入口。检查仅读取公开 Release 信息，不会自动安装。')}
          />
          <Card size="small" title={tr('更新设置')}>
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <Space wrap>
                <Switch checked={updateConfig?.enabled ?? false} onChange={(enabled) => setUpdateConfig((current) => ({
                  enabled, repo: current?.repo ?? '', checkOnStartup: current?.checkOnStartup ?? true,
                  lastCheckAt: current?.lastCheckAt ?? '', lastVersion: current?.lastVersion ?? ''
                }))} />
                <Text>{tr('启用更新检查')}</Text>
                <Switch checked={updateConfig?.checkOnStartup ?? true} onChange={(checkOnStartup) => setUpdateConfig((current) => ({
                  enabled: current?.enabled ?? false, repo: current?.repo ?? '', checkOnStartup,
                  lastCheckAt: current?.lastCheckAt ?? '', lastVersion: current?.lastVersion ?? ''
                }))} />
                <Text>{tr('启动时检查')}</Text>
              </Space>
              <Space.Compact style={{ width: '100%' }}>
                <Input
                  value={updateConfig?.repo ?? ''}
                  placeholder={tr('例如 owner/repo 或 GitHub Releases API 地址')}
                  onChange={(event) => setUpdateConfig((current) => ({
                    enabled: current?.enabled ?? false, repo: event.target.value, checkOnStartup: current?.checkOnStartup ?? true,
                    lastCheckAt: current?.lastCheckAt ?? '', lastVersion: current?.lastVersion ?? ''
                  }))}
                />
                <Button loading={updateSaving} onClick={() => void (async () => {
                  if (!updateConfig) return
                  setUpdateSaving(true)
                  try {
                    setUpdateConfig(await unwrap(window.api.saveUpdateConfig(updateConfig)))
                    message.success(tr('更新设置已保存'))
                  } catch (error) {
                    message.error(errorMessage(error))
                  } finally {
                    setUpdateSaving(false)
                  }
                })()}>{tr('保存')}</Button>
                <Button type="primary" loading={updateBusy} onClick={() => void checkUpdate()}>{tr('立即检查')}</Button>
              </Space.Compact>
              {updateConfig?.lastCheckAt && (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {tr('上次检查：')}{new Date(updateConfig.lastCheckAt).toLocaleString()} · {tr('最新版本：')}{updateConfig.lastVersion || '-'}
                </Text>
              )}
            </Space>
          </Card>
          {updateInfo && (
            <Card size="small" title={tr('检查结果')}>
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Space wrap>
                  <Tag color={updateInfo.available ? 'processing' : 'success'}>
                    {updateInfo.available ? tr('发现新版本') : tr('已是最新版本')}
                  </Tag>
                  <Text>{tr('当前版本：')}{updateInfo.currentVersion}</Text>
                  <Text>{tr('最新版本：')}{updateInfo.latestVersion}</Text>
                  {updateInfo.publishedAt && <Text type="secondary">{tr('发布时间：')}{new Date(updateInfo.publishedAt).toLocaleDateString()}</Text>}
                </Space>
                {updateInfo.notes && (
                  <Paragraph type="secondary" style={{ whiteSpace: 'pre-wrap', maxHeight: 220, overflow: 'auto' }}>
                    {updateInfo.notes}
                  </Paragraph>
                )}
                <Space wrap>
                  {updateInfo.downloadUrl && (
                    <Button icon={<DownloadOutlined />} onClick={() => void unwrap(window.api.openExternal(updateInfo.downloadUrl)).catch((error) => message.error(errorMessage(error)))}>
                      {tr('下载安装包')}
                    </Button>
                  )}
                  {updateInfo.pageUrl && (
                    <Button onClick={() => void unwrap(window.api.openExternal(updateInfo.pageUrl)).catch((error) => message.error(errorMessage(error)))}>
                      {tr('打开 Release 页面')}
                    </Button>
                  )}
                </Space>
              </Space>
            </Card>
          )}
        </Space>
      )
    },
    {
      key: 'aiProviders',
      label: <span><RobotOutlined /> AI 服务商</span>,
      forceRender: true,
      children: (
        <Card loading={aiLoading} size="small" title="模型服务商">
          <Alert
            type="info"
            showIcon
            message="多厂家模型配置"
            description="可添加多个服务商（含同一厂家的多个账号），配置后点击“获取模型列表”自动拉取可用模型，勾选需要接入的模型。密钥仅保存在本机，重新填写时留空表示保留原值。"
            style={{ marginBottom: 16 }}
          />
          <Space wrap style={{ marginBottom: 16 }}>
            <Text type="secondary">添加服务商：</Text>
            <Select
              style={{ width: 200 }}
              placeholder="选择预设"
              value={undefined}
              options={AI_PRESETS.map((item) => ({ label: item.name, value: item.id }))}
              onChange={(value) => { if (value) addProvider(value) }}
            />
            <Button icon={<PlusOutlined />} onClick={() => addProvider('custom')}>自定义</Button>
          </Space>

          {drafts.length === 0 && (
            <Alert type="warning" showIcon message="尚未添加服务商" description="请先从上方选择一个预设添加，或点击“自定义”。" />
          )}

          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            {drafts.map((provider, index) => (
              <Card
                key={provider.id}
                size="small"
                title={
                  <Space wrap>
                    <Switch
                      size="small"
                      checked={provider.enabled}
                      onChange={(checked) => updateDraft(provider.id, { enabled: checked })}
                    />
                    <Input
                      size="small"
                      value={provider.name}
                      onChange={(event) => updateDraft(provider.id, { name: event.target.value })}
                      style={{ width: 180 }}
                      placeholder="服务商名称"
                    />
                    <Tag color={provider.enabled ? 'blue' : 'default'}>
                      {AI_PRESETS.find((item) => item.id === provider.preset)?.name ?? '自定义'}
                    </Tag>
                    {provider.hasApiKey && <Tag color="success">已配置密钥：{provider.apiKeyMasked}</Tag>}
                  </Space>
                }
                extra={
                  <Button
                    type="text"
                    size="small"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={() => removeProvider(provider.id)}
                  >
                    删除
                  </Button>
                }
              >
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  <Input
                    addonBefore="API 地址"
                    value={provider.baseUrl}
                    placeholder={AI_PRESETS.find((item) => item.id === provider.preset)?.baseUrl || 'https://api.example.com/v1'}
                    onChange={(event) => updateDraft(provider.id, { baseUrl: event.target.value })}
                  />
                  <Input.Password
                    addonBefore="API 密钥"
                    value={provider.apiKey}
                    placeholder={provider.hasApiKey ? `已保存 ${provider.apiKeyMasked}，留空保留` : 'sk-…（Ollama 可留空）'}
                    autoComplete="off"
                    onChange={(event) => updateDraft(provider.id, { apiKey: event.target.value })}
                  />

                  <Space wrap>
                    <Button
                      size="small"
                      icon={<DownloadOutlined />}
                      loading={fetchingId === provider.id}
                      onClick={() => void fetchModels(provider)}
                    >
                      获取模型列表
                    </Button>
                    <Button
                      size="small"
                      icon={<ReloadOutlined />}
                      loading={testingId === provider.id}
                      onClick={() => void testProvider(provider)}
                    >
                      测试连接
                    </Button>
                    {provider.modelsFetchedAt && (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        上次获取：{new Date(provider.modelsFetchedAt).toLocaleString('zh-CN', { hour12: false })}
                      </Text>
                    )}
                  </Space>

                  <div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      接入模型（勾选后可在 AI 助手中选择；{provider.selectedModels.length}/{provider.availableModels.length}）
                    </Text>
                    {provider.availableModels.length > 0 ? (
                      <Checkbox.Group
                        style={{ display: 'block', marginTop: 8 }}
                        value={provider.selectedModels}
                        options={provider.availableModels.map((model) => ({ label: model, value: model }))}
                        onChange={(values) => updateDraft(provider.id, {
                          selectedModels: values.map(String)
                        })}
                      />
                    ) : (
                      <Paragraph type="secondary" style={{ margin: '6px 0 0', fontSize: 12 }}>
                        点击“获取模型列表”自动拉取；若接口不支持，可手动添加模型名：
                      </Paragraph>
                    )}
                    <Space.Compact style={{ marginTop: 8, width: '100%' }}>
                      <Input
                        size="small"
                        id={`manual-model-${index}`}
                        placeholder="手动填写模型名，例如 deepseek-chat"
                        onPressEnter={(event) => {
                          const target = event.currentTarget
                          const value = target.value.trim()
                          if (!value) return
                          const available = Array.from(new Set([...provider.availableModels, value]))
                          const selected = Array.from(new Set([...provider.selectedModels, value]))
                          updateDraft(provider.id, { availableModels: available, selectedModels: selected })
                          target.value = ''
                        }}
                      />
                      <Button
                        size="small"
                        onClick={() => {
                          const input = document.getElementById(`manual-model-${index}`) as HTMLInputElement | null
                          const value = input?.value.trim()
                          if (!value) return
                          const available = Array.from(new Set([...provider.availableModels, value]))
                          const selected = Array.from(new Set([...provider.selectedModels, value]))
                          updateDraft(provider.id, { availableModels: available, selectedModels: selected })
                          if (input) input.value = ''
                        }}
                      >
                        添加
                      </Button>
                    </Space.Compact>
                  </div>
                </Space>
              </Card>
            ))}
          </Space>
        </Card>
      )
    },
    {
      key: 'aiParams',
      label: <span><RobotOutlined /> AI 参数</span>,
      forceRender: true,
      children: (
        <Card size="small" title="默认模型与生成参数">
          <div className="settings-field">
            <Text strong>默认模型</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>
              AI 助手与右下角悬浮面板默认使用此模型，可在对话界面临时切换
            </Text>
            <Select
              value={activeModel || undefined}
              placeholder={modelOptions.length ? '请选择默认模型' : '请先在“AI 服务商”添加服务商并勾选模型'}
              options={modelOptions}
              onChange={setActiveModel}
              allowClear
              style={{ maxWidth: 420 }}
            />
          </div>
          <div className="settings-field">
            <Text strong>创造性（temperature）</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>数值越低回答越稳定，建议 0 ~ 0.5</Text>
            <InputNumber
              min={0}
              max={2}
              step={0.1}
              value={temperature}
              onChange={(value) => setTemperature(value ?? 0.3)}
              style={{ width: 160 }}
            />
          </div>
          <div className="settings-field">
            <Text strong>单次回复上限（tokens）</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>上限越高回复越长，也可能增加等待时间与费用</Text>
            <InputNumber
              min={128}
              max={32000}
              step={128}
              value={maxTokens}
              onChange={(value) => setMaxTokens(value ?? 2048)}
              style={{ width: 160 }}
            />
          </div>
          <div className="settings-field">
            <Text strong>自定义系统提示词</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>可选。留空时使用内置的 Docker / WSL 运维助手提示词</Text>
            <Input.TextArea
              rows={4}
              value={systemPrompt}
              placeholder="例如：请用简洁的中文回答，并优先给出命令示例"
              onChange={(event) => setSystemPrompt(event.target.value)}
            />
          </div>
          {aiConfig && (
            <Alert
              type="warning"
              showIcon
              message="对话内容将发送至所选模型服务商"
              description="请勿在问题中粘贴密钥、密码等敏感信息；本地 Ollama 模式下数据不会离开本机。"
            />
          )}
        </Card>
      )
    }
  ]

  const isAiTab = activeTab === 'aiProviders' || activeTab === 'aiParams'
  const isContextTab = activeTab === 'contexts'
  const isBackupTab = activeTab === 'backup'

  return (
    <div className="page">
      <div className="page-header">
        <h2 className="page-title">设置</h2>
        <div className="toolbar">
          {isContextTab || isBackupTab ? null : isAiTab ? (
            <Button type="primary" loading={aiSaving} onClick={() => void handleSaveAi()}>保存 AI 配置</Button>
          ) : (
            <>
              <Button loading={testing} onClick={() => void handleTest()}>测试连接</Button>
              <Button type="primary" loading={saving} onClick={() => void handleSave()}>保存设置</Button>
            </>
          )}
        </div>
      </div>
      <Form<AppSettings>
        form={form}
        layout="vertical"
        className="settings-form"
        initialValues={{
          mode: 'wsl',
          distro: '',
          tcpHost: 'localhost',
          tcpPort: 2375,
          refreshInterval: 5,
          autoRefresh: true,
          keepAliveInterval: 5,
          keepWslSession: false,
          theme: 'light',
          autoLaunch: false,
          closeToTray: true,
          startMinimized: false
        }}
      >
        <Tabs
          className="settings-tabs"
          activeKey={activeTab}
          onChange={(key) => setActiveTab(key as SettingsTab)}
          items={tabItems}
        />
      </Form>
    </div>
  )
}
