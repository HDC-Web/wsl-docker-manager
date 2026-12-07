import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Dropdown,
  Empty,
  Input,
  List,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
  Tooltip,
  Typography
} from 'antd'
import {
  AlertOutlined,
  BugOutlined,
  AudioOutlined,
  CheckOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  HistoryOutlined,
  PlusOutlined,
  SafetyCertificateOutlined,
  RobotOutlined,
  SendOutlined,
  SettingOutlined,
  StopOutlined,
  UserOutlined
} from '@ant-design/icons'
import type {
  AiAnalysisContext,
  AiChatMessage,
  AiChatSession,
  AiModelOption,
  AiTokenUsage,
  AiToolCall,
  AiToolPolicy
} from '../../shared/types'
import { AI_MODULES, aiModuleForPage } from '../../shared/aiModules'
import { errorMessage, formatTime, newJobId, unwrap } from '../lib'
import MarkdownContent from './MarkdownContent'
import AiToolCard from './AiToolCard'
import { useVoiceInput } from '../useVoiceInput'

const { Text, Paragraph } = Typography
const { TextArea } = Input

interface AiChatPanelProps {
  /** 外部（日志页、扫描页）带入的分析上下文 */
  pendingContext?: AiAnalysisContext | null
  onContextConsumed?: () => void
  onNavigateSettings?: () => void
  /** 紧凑模式（悬浮面板）：隐藏会话侧栏，改用顶部下拉 */
  compact?: boolean
  /** 当前页面 key，用于 + 模块选择器的默认勾选 */
  currentPage?: string
}

type DisplayMessage = AiChatMessage & { streaming?: boolean }
type SessionGroup = { key: string; label: string; items: AiChatSession[] }

/** 记录上一个活跃模块：跨模块打开面板时强制新起会话，同模块重开则恢复最近会话 */
let lastSessionModule = ''

function titleFrom(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > 24 ? `${clean.slice(0, 24)}…` : clean || '新会话'
}

function stripStream(messages: DisplayMessage[]): AiChatMessage[] {
  return messages.map(({ role, content, time, usage, toolCalls }) => ({
    role,
    content,
    time,
    ...(usage ? { usage } : {}),
    ...(toolCalls?.length ? { toolCalls } : {})
  }))
}

/** 本地日期键 YYYY-MM-DD */
function dayKey(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return 'invalid'
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** 日期分组标题：今天 / 昨天 / 星期 / 完整日期 */
function groupLabel(key: string): string {
  const today = dayKey(new Date())
  if (key === today) return '今天'
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  if (key === dayKey(yesterday)) return '昨天'
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  const [y, m, d] = key.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  const weekday = weekdays[date.getDay()]
  const isThisYear = y === new Date().getFullYear()
  return isThisYear ? `${m}月${d}日 ${weekday}` : `${y}年${m}月${d}日`
}

/** 会话按更新日期归类，组内按时间倒序 */
function groupSessions(sessions: AiChatSession[]): SessionGroup[] {
  const buckets = new Map<string, AiChatSession[]>()
  for (const session of sessions) {
    const key = dayKey(session.updatedAt)
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key)!.push(session)
  }
  return Array.from(buckets.entries())
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([key, items]) => ({
      key,
      label: groupLabel(key),
      items: items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    }))
}

export default function AiChatPanel({
  pendingContext,
  onContextConsumed,
  onNavigateSettings,
  compact = false,
  currentPage
}: AiChatPanelProps): React.JSX.Element {
  const { message } = AntApp.useApp()
  const moduleId = aiModuleForPage(currentPage)
  const [sessions, setSessions] = useState<AiChatSession[]>([])
  const [currentId, setCurrentId] = useState<string>('')
  const [modulesOpen, setModulesOpen] = useState(false)
  const [selectedModules, setSelectedModules] = useState<string[]>(() =>
    currentPage && AI_MODULES.some((item) => item.key === currentPage) ? [currentPage] : []
  )
  const [messages, setMessages] = useState<DisplayMessage[]>([])
  const [copiedId, setCopiedId] = useState('')
  const [input, setInput] = useState('')
  const [context, setContext] = useState<AiAnalysisContext | null>(null)
  const [sending, setSending] = useState(false)
  const [loading, setLoading] = useState(true)
  const [modelOptions, setModelOptions] = useState<AiModelOption[]>([])
  const [selectedModel, setSelectedModel] = useState('')
  const [policyOpen, setPolicyOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [policy, setPolicy] = useState<AiToolPolicy | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  // 离线语音输入：识别结果追加到输入框，仅独立页响应全局快捷键
  const voice = useVoiceInput({
    onResult: (text) => {
      setInput((current) => (current ? `${current} ${text}` : text))
      window.setTimeout(() => inputRef.current?.focus(), 0)
    },
    listenHotkey: !compact
  })

  const currentIdRef = useRef('')
  const sessionTitleRef = useRef('')
  const sessionsRef = useRef<AiChatSession[]>([])
  const streamRef = useRef<{ jobId: string; index: number } | null>(null)
  const contentRef = useRef('')
  const toolCallsRef = useRef<AiToolCall[]>([])
  const usageRef = useRef<AiTokenUsage | undefined>(undefined)
  const selectedModelRef = useRef('')
  const selectedModulesRef = useRef(selectedModules)
  const modulesTouchedRef = useRef(false)
  const startFreshRef = useRef(false)

  // 模块变化（包括跨模块重新打开面板）时，停止旧流并开启当前模块的新会话
  useEffect(() => {
    if (lastSessionModule === moduleId) return
    lastSessionModule = moduleId
    startFreshRef.current = true
    const stream = streamRef.current
    if (stream) void window.api.stopAiChat(stream.jobId)
    streamRef.current = null
    contentRef.current = ''
    toolCallsRef.current = []
    usageRef.current = undefined
    currentIdRef.current = ''
    setCurrentId('')
    setSessions([])
    sessionsRef.current = []
    sessionTitleRef.current = ''
    setMessages([])
    setContext(null)
    setInput('')
    setSending(false)
    modulesTouchedRef.current = false
    const next = AI_MODULES.some((item) => item.key === moduleId) ? [moduleId] : []
    setSelectedModules(next)
    selectedModulesRef.current = next
  }, [moduleId])

  useEffect(() => { currentIdRef.current = currentId }, [currentId])
  useEffect(() => { selectedModelRef.current = selectedModel }, [selectedModel])
  useEffect(() => { selectedModulesRef.current = selectedModules }, [selectedModules])

  // 悬浮面板切换页面时重新打开，默认模块跟随当前页面；用户手动改过则保留其选择
  useEffect(() => {
    if (modulesTouchedRef.current) return
    const next = currentPage && AI_MODULES.some((item) => item.key === currentPage) ? [currentPage] : []
    setSelectedModules(next)
    selectedModulesRef.current = next
  }, [currentPage])
  useEffect(() => {
    sessionsRef.current = sessions
    sessionTitleRef.current = sessions.find((item) => item.id === currentIdRef.current)?.title ?? ''
  }, [sessions, currentId])

  const loadState = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const [data, config] = await Promise.all([
        unwrap(window.api.listAiSessions(moduleId)),
        unwrap(window.api.getAiConfig())
      ])
      setSessions(data)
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
      setModelOptions(options)
      const valid = options.some((item) => item.value === config.activeModel)
      setSelectedModel(valid ? config.activeModel : options[0]?.value ?? '')
      if (startFreshRef.current) {
        // 跨模块打开时保持新会话，不自动恢复该模块的历史会话
        startFreshRef.current = false
      } else if (data.length && !data.some((item) => item.id === currentIdRef.current)) {
        currentIdRef.current = data[0].id
        setCurrentId(data[0].id)
        setMessages(data[0].messages)
      }
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [message, moduleId])

  useEffect(() => {
    void loadState()
  }, [loadState])

  // 外部带入分析上下文时，开启新会话并填入引导问题
  useEffect(() => {
    if (!pendingContext) return
    setContext(pendingContext)
    currentIdRef.current = ''
    setCurrentId('')
    setMessages([])
    setInput('请分析以上内容，说明可能的原因，并给出具体的处理建议。')
    onContextConsumed?.()
    window.setTimeout(() => inputRef.current?.focus(), 50)
  }, [pendingContext, onContextConsumed])

  const persistSession = useCallback((next: DisplayMessage[], userText: string): void => {
    const time = new Date().toISOString()
    const clean = stripStream(next)
    const id = currentIdRef.current
    if (id) {
      const previous = sessionsRef.current.find((item) => item.id === id)
      const updated: AiChatSession = {
        id,
        title: sessionTitleRef.current || titleFrom(userText),
        messages: clean,
        createdAt: previous?.createdAt ?? time,
        updatedAt: time,
        moduleId
      }
      setSessions((current) => current.map((item) => (item.id === id ? updated : item)))
      void unwrap(window.api.saveAiSession(updated)).catch((error: unknown) =>
        message.error(errorMessage(error))
      )
    } else {
      const session: AiChatSession = {
        id: newJobId('ai'),
        title: titleFrom(userText),
        messages: clean,
        createdAt: time,
        updatedAt: time,
        moduleId
      }
      currentIdRef.current = session.id
      setCurrentId(session.id)
      setSessions((current) => [session, ...current])
      void unwrap(window.api.saveAiSession(session)).catch((error: unknown) =>
        message.error(errorMessage(error))
      )
    }
  }, [message, moduleId])

  // 用当前消息快照同步助手消息（内容 + 命令 + token）
  const syncAssistant = useCallback((next: DisplayMessage[], index: number): DisplayMessage[] => {
    if (!next[index]) return next
    next[index] = {
      ...next[index],
      content: contentRef.current,
      ...(toolCallsRef.current.length ? { toolCalls: [...toolCallsRef.current] } : {}),
      ...(usageRef.current ? { usage: usageRef.current } : {})
    }
    return next
  }, [])

  // 流式事件按 jobId 过滤，独立页与悬浮面板互不干扰
  useEffect(() => {
    return window.api.onEvent((event) => {
      const stream = streamRef.current
      if (!stream || event.jobId !== stream.jobId) return

      if (event.type === 'aiUsage') {
        try {
          usageRef.current = JSON.parse(event.data) as AiTokenUsage
          setMessages((current) => syncAssistant([...current], stream.index))
        } catch {
          // 忽略格式异常的用量事件
        }
        return
      }

      if (event.type === 'aiTool') {
        let payload: Record<string, unknown>
        try {
          payload = JSON.parse(event.data) as Record<string, unknown>
        } catch {
          payload = {}
        }
        const toolId = String(payload.toolId ?? '')
        if (event.tool === 'start') {
          toolCallsRef.current.push({
            id: toolId,
            command: String(payload.command ?? 'docker'),
            reason: String(payload.reason ?? ''),
            status: 'running',
            output: '',
            startedAt: new Date().toISOString(),
            plan: Array.isArray(payload.plan) ? payload.plan.map((step) => String(step)) : undefined,
            allowed: payload.allowed === true,
            risk: payload.risk === 'medium' ? 'medium' : 'low'
          })
        } else if (event.tool === 'output') {
          const call = toolCallsRef.current.find((item) => item.id === toolId)
          if (call) {
            call.output += event.data
            if (call.output.length > 20000) {
              call.output = `${call.output.slice(0, 10000)}\n…（输出过长已截断）\n${call.output.slice(-9000)}`
            }
          }
        } else if (event.tool === 'end') {
          const call = toolCallsRef.current.find((item) => item.id === toolId)
          if (call) {
            call.status = payload.stopped ? 'stopped' : payload.ok ? 'done' : 'failed'
            call.output = String(payload.output ?? call.output)
            call.finishedAt = new Date().toISOString()
          }
        }
        setMessages((current) => syncAssistant([...current], stream.index))
        return
      }

      if (event.type !== 'ai') return
      if (event.done) {
        streamRef.current = null
        setSending(false)
        setMessages((current) => {
          const next = syncAssistant([...current], stream.index)
          if (next[stream.index]) next[stream.index].streaming = false
          persistSession(next, next.find((item) => item.role === 'user')?.content ?? '')
          return next
        })
        return
      }
      contentRef.current += event.data
      setMessages((current) => syncAssistant([...current], stream.index))
    })
  }, [persistSession, syncAssistant])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages])

  const startNew = (): void => {
    if (sending) {
      message.warning('请先停止当前回答')
      return
    }
    currentIdRef.current = ''
    setCurrentId('')
    setMessages([])
    setContext(null)
    setInput('')
    window.setTimeout(() => inputRef.current?.focus(), 50)
  }

  const openSession = (session: AiChatSession): void => {
    if (sending) {
      message.warning('请先停止当前回答')
      return
    }
    currentIdRef.current = session.id
    setCurrentId(session.id)
    setMessages(session.messages)
    setContext(null)
    setInput('')
  }

  const removeSession = async (id: string): Promise<void> => {
    try {
      await unwrap(window.api.removeAiSession(id))
      setSessions((current) => current.filter((item) => item.id !== id))
      if (currentIdRef.current === id) {
        currentIdRef.current = ''
        setCurrentId('')
        setMessages([])
      }
      message.success('会话已删除')
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const clearAll = async (): Promise<void> => {
    try {
      await unwrap(window.api.clearAiSessions(moduleId))
      setSessions([])
      currentIdRef.current = ''
      setCurrentId('')
      setMessages([])
      message.success('当前模块会话已清空')
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const stop = async (): Promise<void> => {
    const stream = streamRef.current
    if (!stream) return
    streamRef.current = null
    setSending(false)
    try {
      await unwrap(window.api.stopAiChat(stream.jobId))
    } catch (error) {
      message.error(errorMessage(error))
    }
    const full = contentRef.current
    const stoppedTools = toolCallsRef.current.map((tool) =>
      tool.status === 'running' ? { ...tool, status: 'stopped' as const } : tool
    )
    toolCallsRef.current = stoppedTools
    setMessages((current) => {
      const next = [...current]
      if (next[stream.index]) {
        next[stream.index] = {
          ...next[stream.index],
          content: full ? `${full}\n\n[已停止生成]` : '[已停止生成]',
          ...(stoppedTools.length ? { toolCalls: stoppedTools } : {}),
          ...(usageRef.current ? { usage: usageRef.current } : {}),
          streaming: false
        }
      }
      persistSession(next, next.find((item) => item.role === 'user')?.content ?? '')
      return next
    })
  }

  const stopTool = async (toolId: string): Promise<void> => {
    const stream = streamRef.current
    if (!stream) return
    try {
      await unwrap(window.api.stopAiTool(stream.jobId, toolId))
    } catch (error) {
      message.error(errorMessage(error))
    }
    // 后端会同时结束本轮对话，这里主动收尾避免界面卡住
    if (streamRef.current?.jobId === stream.jobId) {
      streamRef.current = null
      setSending(false)
      const tools = toolCallsRef.current.map((tool) =>
        tool.id === toolId && tool.status === 'running'
          ? { ...tool, status: 'stopped' as const, finishedAt: new Date().toISOString() }
          : tool.status === 'running'
            ? { ...tool, status: 'stopped' as const }
            : tool
      )
      toolCallsRef.current = tools
      setMessages((current) => {
        const next = [...current]
        if (next[stream.index]) {
          next[stream.index] = {
            ...next[stream.index],
            content: contentRef.current || '[已停止生成]',
            toolCalls: tools,
            ...(usageRef.current ? { usage: usageRef.current } : {}),
            streaming: false
          }
        }
        persistSession(next, next.find((item) => item.role === 'user')?.content ?? '')
        return next
      })
    }
  }

  const copyMessage = async (content: string, id: string): Promise<void> => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(content)
      } else {
        const area = document.createElement('textarea')
        area.value = content
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        document.body.removeChild(area)
      }
      setCopiedId(id)
      window.setTimeout(() => setCopiedId(''), 1500)
    } catch {
      message.error('复制失败')
    }
  }

  const send = async (): Promise<void> => {
    const question = input.trim()
    if (!question || sending) return
    if (!selectedModelRef.current) {
      message.warning('请先在设置中配置服务商并勾选模型，或在此选择模型')
      return
    }
    const time = new Date().toISOString()
    const history: AiChatMessage[] = [...messages, { role: 'user', content: question, time }]
    setMessages([...history, { role: 'assistant', content: '', time, streaming: true }])
    setInput('')
    setSending(true)
    contentRef.current = ''
    toolCallsRef.current = []
    usageRef.current = undefined
    const jobId = newJobId('ai')
    const index = history.length
    streamRef.current = { jobId, index }

    const usedContext = context
    setContext(null)
    try {
      const result = await unwrap(
        window.api.aiChat(
          jobId,
          history,
          usedContext ?? undefined,
          selectedModelRef.current,
          selectedModulesRef.current
        )
      )
      if (result?.usage) usageRef.current = result.usage
    } catch (error) {
      if (streamRef.current?.jobId !== jobId) return
      streamRef.current = null
      setSending(false)
      const text = `请求失败：${errorMessage(error)}`
      contentRef.current = text
      setMessages((current) => {
        const next = [...current]
        next[index] = {
          role: 'assistant',
          content: text,
          time: new Date().toISOString(),
          streaming: false
        }
        persistSession(next, question)
        return next
      })
    }
  }

  const toggleModule = (key: string): void => {
    modulesTouchedRef.current = true
    setSelectedModules((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key]
    )
  }

  // 输入区左侧「+」：勾选平台模块作为对话上下文，默认带上当前页面模块
  const moduleDropdown = (
    <Dropdown
      open={modulesOpen}
      onOpenChange={setModulesOpen}
      trigger={['click']}
      placement="topLeft"
      dropdownRender={() => (
        <div className="ai-module-menu">
          <div className="ai-module-menu-title">选择对话模块（可多选）</div>
          <div className="ai-module-menu-list">
            {AI_MODULES.map((module) => {
              const active = selectedModules.includes(module.key)
              return (
                <button
                  key={module.key}
                  type="button"
                  className={active ? 'ai-module-option active' : 'ai-module-option'}
                  onClick={() => toggleModule(module.key)}
                >
                  <span className="ai-module-check">{active ? '✓' : ''}</span>
                  <span className="ai-module-text">
                    <span className="ai-module-label">{module.label}</span>
                    <span className="ai-module-desc">{module.description}</span>
                  </span>
                </button>
              )
            })}
          </div>
          {selectedModules.length > 0 && (
            <div className="ai-module-menu-footer">
              <Button type="link" size="small" onClick={() => {
                modulesTouchedRef.current = true
                setSelectedModules([])
              }}>
                清空选择
              </Button>
            </div>
          )}
        </div>
      )}
    >
      <Tooltip title="选择对话模块">
        <button
          type="button"
          className="ai-plus-button"
          aria-label="选择对话模块"
          onClick={() => setModulesOpen((value) => !value)}
        >
          <PlusOutlined />
        </button>
      </Tooltip>
    </Dropdown>
  )

  const moduleTags = selectedModules.map((key) => {
    const module = AI_MODULES.find((item) => item.key === key)
    if (!module) return null
    return (
      <Tag
        key={key}
        className="ai-module-tag"
        closable
        onClose={() => toggleModule(key)}
      >
        {module.label}
      </Tag>
    )
  }).filter(Boolean)

  const openPolicy = (): void => {
    setPolicyOpen(true)
    if (!policy) {
      void unwrap(window.api.getAiToolPolicy())
        .then(setPolicy)
        .catch((error) => message.error(errorMessage(error)))
    }
  }

  const historyCalls = messages.flatMap((item) => item.toolCalls ?? [])

  const groups = useMemo(() => groupSessions(sessions), [sessions])

  const renderSessionItem = (session: AiChatSession) => (
    <List.Item
      className={session.id === currentId ? 'ai-session active' : 'ai-session'}
      onClick={() => void openSession(session)}
      actions={[
        <Popconfirm key="del" title="删除该会话？" onConfirm={() => void removeSession(session.id)}>
          <Button
            type="text"
            size="small"
            danger
            icon={<DeleteOutlined />}
            onClick={(event) => event.stopPropagation()}
          />
        </Popconfirm>
      ]}
    >
      <List.Item.Meta
        avatar={<EditOutlined style={{ color: 'var(--app-muted)' }} />}
        title={<Text ellipsis style={{ maxWidth: 130 }}>{session.title}</Text>}
        description={formatTime(session.updatedAt)}
      />
    </List.Item>
  )

  const sessionList = (
    <Card size="small" className="ai-sessions" title="会话列表" loading={loading}>
      <Button
        type="primary"
        size="small"
        block
        icon={<PlusOutlined />}
        className="ai-new-session-btn"
        onClick={startNew}
      >
        新建会话
      </Button>
      {sessions.length === 0 ? (
        <Empty description="暂无会话" image={Empty.PRESENTED_IMAGE_SIMPLE} />
      ) : (
        <List size="small" className="ai-session-groups">
          {groups.map((group) => (
            <Fragment key={group.key}>
              <div className="ai-session-group-title">{group.label}</div>
              {group.items.map((session) => (
                <Fragment key={session.id}>{renderSessionItem(session)}</Fragment>
              ))}
            </Fragment>
          ))}
        </List>
      )}
      {sessions.length > 0 && (
        <Popconfirm title="清空所有会话？" onConfirm={() => void clearAll()}>
          <Button size="small" danger type="text" block icon={<DeleteOutlined />}>清空会话</Button>
        </Popconfirm>
      )}
    </Card>
  )

  return (
    <div className={compact ? 'ai-panel-compact' : 'ai-layout'}>
      {!compact && sessionList}

      <Card size="small" className="ai-chat" bodyStyle={{ padding: 0 }}>
        <div className="ai-chat-toolbar">
          <Space size={4}>
            <Button type="text" size="small" icon={<SafetyCertificateOutlined />} onClick={openPolicy}>
              工具权限
            </Button>
            <Button type="text" size="small" icon={<HistoryOutlined />} onClick={() => setHistoryOpen(true)}>
              调用记录{historyCalls.length ? ` ${historyCalls.length}` : ''}
            </Button>
          </Space>
        </div>
        <div className="ai-messages">
          {messages.length === 0 ? (
            <div className="ai-welcome">
              <RobotOutlined style={{ fontSize: 42, color: '#1677ff' }} />
              <Paragraph strong style={{ marginTop: 12 }}>WSL Docker 运维助手</Paragraph>
              <Text className="muted">可直接提问，或从构建日志、漏洞扫描页点击「AI 分析」带入内容</Text>
              <Space wrap style={{ marginTop: 20, justifyContent: 'center' }}>
                <Button size="small" icon={<BugOutlined />} onClick={() => setInput('容器启动后立即退出，应该如何排查？')}>
                  容器启动失败排查
                </Button>
                <Button size="small" icon={<AlertOutlined />} onClick={() => setInput('WSL 中 Docker 命令首次执行很慢，如何优化？')}>
                  WSL 连接慢
                </Button>
                <Button size="small" onClick={() => setInput('如何清理 Docker 无用镜像和构建缓存？')}>
                  磁盘清理
                </Button>
              </Space>
            </div>
          ) : (
            messages.map((item, index) => {
              const currentDay = dayKey(item.time)
              const previousDay = index > 0 ? dayKey(messages[index - 1].time) : ''
              const showDate = currentDay !== previousDay
              return (
                <Fragment key={`${index}-${item.time}`}>
                  {showDate && (
                    <div className="ai-msg-date">
                      <span>{groupLabel(currentDay)}</span>
                    </div>
                  )}
                  <div
                    className={item.role === 'user' ? 'ai-msg user' : 'ai-msg assistant'}
                  >
                    <div className="ai-avatar">
                      {item.role === 'user' ? <UserOutlined /> : <RobotOutlined />}
                    </div>
                    <div className="ai-bubble">
                      {item.toolCalls?.map((tool) => (
                        <AiToolCard key={tool.id} tool={tool} onStop={(id) => void stopTool(id)} />
                      ))}
                      {item.content ? (
                        item.role === 'assistant' ? (
                          <MarkdownContent content={item.content} />
                        ) : (
                          <Paragraph className="ai-content">{item.content}</Paragraph>
                        )
                      ) : item.streaming ? (
                        <Text className="muted">{item.toolCalls?.length ? '正在分析数据…' : '正在思考…'}</Text>
                      ) : null}
                      {item.streaming && item.content && <span className="ai-cursor" />}
                      {item.role === 'assistant' && item.content && !item.streaming && (
                        <div className="ai-msg-footer">
                          {item.usage && (
                            <Text className="ai-token-usage" title="提示 / 补全 / 合计 token">
                              Tokens {item.usage.promptTokens} / {item.usage.completionTokens} / {item.usage.totalTokens}
                            </Text>
                          )}
                          <Tooltip title="复制回答">
                            <button
                              type="button"
                              className="ai-copy-button"
                              aria-label="复制回答"
                              onClick={() => void copyMessage(item.content, `${index}-${item.time}`)}
                            >
                              {copiedId === `${index}-${item.time}` ? <CheckOutlined /> : <CopyOutlined />}
                              {copiedId === `${index}-${item.time}` ? ' 已复制' : ' 复制'}
                            </button>
                          </Tooltip>
                        </div>
                      )}
                    </div>
                  </div>
                </Fragment>
              )
            })
          )}
          <div ref={bottomRef} />
        </div>

        <div className="ai-composer">
          {context && (
            <div className="ai-context">
              <Tag color="blue" closable onClose={() => setContext(null)}>
                已带入：{context.title}（{context.content.length} 字）
              </Tag>
            </div>
          )}
          {(voice.recording || voice.transcribing || voice.error) && (
            <div className="ai-voice-status">
              {voice.recording && <Tag color="red">● 正在录音，点击麦克风结束</Tag>}
              {voice.transcribing && <Tag color="processing">正在识别语音…</Tag>}
              {voice.error && <Text type="danger">{voice.error}</Text>}
            </div>
          )}
          {modelOptions.length === 0 && !loading && (
            <Alert
              type="warning"
              showIcon
              banner
              message="尚未配置可用模型"
              description={
                onNavigateSettings
                  ? <Button size="small" type="link" onClick={onNavigateSettings}>前往设置添加服务商并获取模型</Button>
                  : '请在设置页添加服务商并获取模型列表'
              }
              style={{ marginBottom: 8 }}
            />
          )}
          <div className="ai-input-box">
            <TextArea
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onPressEnter={(event) => {
                if (!event.shiftKey) {
                  event.preventDefault()
                  void send()
                }
              }}
              placeholder="输入问题，Enter 发送，Shift+Enter 换行"
              autoSize={{ minRows: 2, maxRows: 6 }}
              disabled={sending}
              variant="borderless"
            />
            <div className="ai-input-toolbar">
              <div className="ai-input-tools-left">
                {moduleDropdown}
                {voice.status.available && (
                  <Tooltip title={
                    voice.transcribing
                      ? '正在识别语音…'
                      : voice.recording
                        ? `点击停止录音（或再按 ${voice.status.hotkey || '快捷键'}）`
                        : `语音输入（${voice.status.hotkey || '快捷键'}，离线识别）`
                  }>
                    <button
                      type="button"
                      className={voice.recording ? 'ai-mini-button ai-voice-button recording' : 'ai-mini-button ai-voice-button'}
                      aria-label="语音输入"
                      disabled={voice.transcribing || sending}
                      onClick={() => void voice.toggle()}
                    >
                      <AudioOutlined />
                    </button>
                  </Tooltip>
                )}
                {moduleTags}
                {compact && sessions.length > 0 && (
                  <Select
                    size="small"
                    variant="borderless"
                    className="ai-inline-session"
                    style={{ width: 132 }}
                    value={currentId || undefined}
                    placeholder="历史会话"
                    options={groups.map((group) => ({
                      label: group.label,
                      options: group.items.map((item) => ({ label: item.title, value: item.id }))
                    }))}
                    onChange={(value) => {
                      const target = sessions.find((item) => item.id === value)
                      if (target) openSession(target)
                    }}
                    disabled={sending}
                  />
                )}
                {compact && (
                  <Tooltip title="新建会话">
                    <button
                      type="button"
                      className="ai-mini-button"
                      aria-label="新建会话"
                      onClick={startNew}
                    >
                      <PlusOutlined />
                    </button>
                  </Tooltip>
                )}
                {onNavigateSettings && (
                  <Tooltip title="模型服务设置">
                    <button
                      type="button"
                      className="ai-mini-button"
                      aria-label="模型服务设置"
                      onClick={onNavigateSettings}
                    >
                      <SettingOutlined />
                    </button>
                  </Tooltip>
                )}
              </div>
              <div className="ai-input-tools-right">
                <Select
                  size="small"
                  variant="borderless"
                  className="ai-model-inline"
                  style={{ minWidth: 148, maxWidth: 220 }}
                  value={selectedModel || undefined}
                  placeholder={modelOptions.length ? '选择模型' : '暂无可用模型'}
                  options={modelOptions}
                  optionRender={(option) => (
                    <Space direction="vertical" size={0}>
                      <span>{String(option.data.providerName ?? '')}</span>
                      <Text type="secondary" style={{ fontSize: 11 }}>{String(option.data.model ?? '')}</Text>
                    </Space>
                  )}
                  onChange={(value) => { setSelectedModel(value); selectedModelRef.current = value }}
                  disabled={sending}
                  suffixIcon={<span className="ai-model-caret">⌄</span>}
                />
                {sending ? (
                  <Tooltip title="停止生成">
                    <button type="button" className="ai-send-button stop" aria-label="停止生成" onClick={() => void stop()}>
                      <StopOutlined />
                    </button>
                  </Tooltip>
                ) : (
                  <Tooltip title="发送">
                    <button
                      type="button"
                      className="ai-send-button"
                      aria-label="发送"
                      disabled={!input.trim() || !selectedModel}
                      onClick={() => void send()}
                    >
                      <SendOutlined />
                    </button>
                  </Tooltip>
                )}
              </div>
            </div>
          </div>
          <div className="ai-actions">
            <Text className="muted">内容将发送至所选模型服务，请勿包含敏感凭据</Text>
          </div>
        </div>
      </Card>

      <Modal
        title="工具权限"
        open={policyOpen}
        footer={null}
        onCancel={() => setPolicyOpen(false)}
        width={520}
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Alert
            type="success"
            showIcon
            message="仅允许只读 Docker 命令"
            description="模型请求执行命令前会经过白名单与变更动词双重校验，修改、删除、启停等操作一律拒绝。"
          />
          <Text strong>允许的命令</Text>
          <Space wrap size={4}>
            {(policy?.commands ?? []).map((command) => (
              <Tag key={command} color="blue" style={{ margin: 0 }}>{command}</Tag>
            ))}
          </Space>
          <Text type="secondary" className="mono" style={{ wordBreak: 'break-all' }}>
            拦截模式：{policy?.blockedPattern ?? '加载中…'}
          </Text>
        </Space>
      </Modal>

      <Modal
        title="本次会话工具调用记录"
        open={historyOpen}
        footer={null}
        onCancel={() => setHistoryOpen(false)}
        width={680}
      >
        {historyCalls.length === 0 ? (
          <Empty description="本次会话尚未执行命令" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          <List
            size="small"
            dataSource={historyCalls}
            renderItem={(tool) => (
              <List.Item>
                <List.Item.Meta
                  title={<Text code>{tool.command}</Text>}
                  description={
                    <Space direction="vertical" size={0}>
                      <Text type="secondary">{formatTime(tool.startedAt)} · {tool.reason}</Text>
                      <Text type={tool.status === 'done' ? 'success' : tool.status === 'failed' ? 'danger' : 'secondary'}>
                        {tool.status === 'done' ? '完成' : tool.status === 'failed' ? '失败' : tool.status === 'stopped' ? '已停止' : '执行中'}
                      </Text>
                      {tool.output && <pre className="ai-tool-output">{tool.output.slice(0, 1200)}</pre>}
                    </Space>
                  }
                />
              </List.Item>
            )}
          />
        )}
      </Modal>
    </div>
  )
}
