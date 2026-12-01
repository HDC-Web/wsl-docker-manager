import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Modal,
  Progress,
  Space,
  Switch,
  Tabs,
  Tag,
  Tooltip,
  Typography
} from 'antd'
import type { TableColumnsType } from 'antd'
import {
  CaretRightOutlined,
  CloudUploadOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EyeOutlined,
  FileOutlined,
  FolderOutlined,
  LinkOutlined,
  PauseOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  SearchOutlined,
  StopOutlined,
  UploadOutlined
} from '@ant-design/icons'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { analyzeWithAi, confirmDanger, errorMessage, formatBytes, formatTime, newJobId, unwrap } from '../lib'
import { useDockerRefresh } from '../useDockerRefresh'
import { tr } from '../i18n'
import type { ContainerAction, ContainerFileItem, ContainerStats, DockerContainer } from '../../shared/types'
import ContainerCreateModal from './ContainerCreateModal'
import ListTable from '../components/ListTable'

const { Text } = Typography

type DetailTab = 'logs' | 'terminal' | 'stats' | 'files' | 'inspect'

const ACTION_LABEL: Record<ContainerAction, string> = {
  start: '启动',
  stop: '停止',
  restart: '重启',
  pause: '暂停',
  unpause: '继续',
  remove: '删除'
}

function formatInspect(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

function stateColor(state: DockerContainer['state']): string {
  if (state === 'running') return 'green'
  if (state === 'paused') return 'orange'
  return 'default'
}

/** 日志展示：支持关键词过滤与高亮，限制渲染行数避免大日志卡死 */
function LogView({ content, filter }: { content: string; filter: string }): React.JSX.Element {
  const MAX_LINES = 2000
  const keyword = filter.trim()
  const allLines = content.split(/\r?\n/)
  const matched = keyword
    ? allLines.filter((line) => line.toLowerCase().includes(keyword.toLowerCase()))
    : allLines
  const sliced = matched.length > MAX_LINES ? matched.slice(-MAX_LINES) : matched
  const truncated = matched.length > MAX_LINES

  if (!content) {
    return <pre className="inspect-pre log-empty-hint" style={{ height: 360 }}>暂无日志输出，点击“开始采集”后将在此显示。</pre>
  }

  const renderLine = (line: string, index: number): React.ReactNode => {
    if (!keyword) return <div key={index}>{line || '\u00a0'}</div>
    const lower = line.toLowerCase()
    const target = keyword.toLowerCase()
    const parts: React.ReactNode[] = []
    let cursor = 0
    let found = lower.indexOf(target, cursor)
    while (found >= 0) {
      if (found > cursor) parts.push(line.slice(cursor, found))
      parts.push(<mark key={`${index}-${found}`} className="log-highlight">{line.slice(found, found + keyword.length)}</mark>)
      cursor = found + keyword.length
      found = lower.indexOf(target, cursor)
    }
    if (cursor < line.length) parts.push(line.slice(cursor))
    return <div key={index}>{parts.length ? parts : '\u00a0'}</div>
  }

  return (
    <pre className="inspect-pre" style={{ height: 360 }}>
      {truncated && <div className="log-truncated">…仅显示最近 {MAX_LINES} 行（共 {matched.length} 行匹配）</div>}
      {keyword && matched.length === 0 ? (
        <span className="muted">没有匹配“{keyword}”的日志行</span>
      ) : (
        sliced.map(renderLine)
      )}
    </pre>
  )
}

/** 从 "0.0.0.0:8080->80/tcp, :::443->443/tcp" 中解析出可访问的 host 端口 */
function parsePortUrls(ports: string): Array<{ label: string; url: string }> {
  const result: Array<{ label: string; url: string }> = []
  for (const part of ports.split(',')) {
    const text = part.trim()
    const matched = /^(?:([\d.]+|::1?|localhost):)?(\d+)->(\d+)\/(tcp|udp)/i.exec(text)
    if (!matched) continue
    const host = matched[1] && !/^(0\.0\.0\.0|::)$/.test(matched[1]) ? matched[1] : '127.0.0.1'
    const hostPort = matched[2]
    const containerPort = matched[3]
    const proto = matched[4]
    result.push({
      label: `${hostPort}→${containerPort}/${proto}`,
      url: `${proto.toLowerCase() === 'udp' ? 'udp' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${hostPort}`
    })
  }
  return result
}

export default function ContainersPage(): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [containers, setContainers] = useState<DockerContainer[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [slowLoad, setSlowLoad] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [showAll, setShowAll] = useState(true)
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([])
  const [createOpen, setCreateOpen] = useState(false)

  const [detailOpen, setDetailOpen] = useState(false)
  const [detail, setDetail] = useState<DockerContainer | null>(null)
  const [activeTab, setActiveTab] = useState<DetailTab>('logs')
  const [inspectText, setInspectText] = useState('')
  const [inspectLoading, setInspectLoading] = useState(false)

  const [logs, setLogs] = useState('')
  const [logFollow, setLogFollow] = useState(false)
  const [logRunning, setLogRunning] = useState(false)
  const [logFilter, setLogFilter] = useState('')

  const [stats, setStats] = useState<ContainerStats[]>([])
  const [statsLoading, setStatsLoading] = useState(false)

  // 容器文件管理
  const [files, setFiles] = useState<ContainerFileItem[]>([])
  const [fileDir, setFileDir] = useState('/')
  const [filesLoading, setFilesLoading] = useState(false)
  const [fileUploading, setFileUploading] = useState(false)

  // 提交为镜像
  const [commitOpen, setCommitOpen] = useState(false)
  const [commitRepo, setCommitRepo] = useState('')
  const [commitTag, setCommitTag] = useState('latest')
  const [commitMessage, setCommitMessage] = useState('')
  const [commitAuthor, setCommitAuthor] = useState('')
  const [committing, setCommitting] = useState(false)

  // 健康状态（按容器 ID 缓存）
  const [healthMap, setHealthMap] = useState<Record<string, string>>({})

  const logJobIdRef = useRef<string>('')
  const logUnsubRef = useRef<(() => void) | null>(null)
  const execJobIdRef = useRef<string>('')
  const execUnsubRef = useRef<(() => void) | null>(null)
  const terminalHostRef = useRef<HTMLDivElement | null>(null)
  const healthSignatureRef = useRef('')

  const loadContainers = useCallback(async (silent = false): Promise<void> => {
    // 后台事件刷新不切换 loading 状态，避免表格反复出现加载遮罩
    if (!silent) setLoading(true)
    setLoadError('')
    setSlowLoad(false)
    const slowTimer = setTimeout(() => setSlowLoad(true), 2500)
    try {
      const list = await unwrap(window.api.listContainers(showAll))
      setContainers(list ?? [])
    } catch (error) {
      const text = errorMessage(error)
      setLoadError(text)
      if (!silent) message.error(text)
    } finally {
      clearTimeout(slowTimer)
      setSlowLoad(false)
      setLoading(false)
    }
  }, [showAll, message])

  useEffect(() => {
    void loadContainers()
  }, [loadContainers])

  const refreshContainers = useCallback((): void => {
    void loadContainers(true)
  }, [loadContainers])

  useDockerRefresh(refreshContainers, ['containers'])

  // 容器列表加载后并发拉取健康状态（仅运行中的容器有意义）；
  // 仅当运行容器集合变化时才重新 inspect，避免每次刷新都执行多条命令。
  useEffect(() => {
    const running = containers.filter((item) => item.state === 'running')
    const signature = running.map((item) => item.id).sort().join(',')
    if (running.length === 0 || signature === healthSignatureRef.current) return
    healthSignatureRef.current = signature
    let cancelled = false
    void Promise.all(
      running.map(async (item) => {
        try {
          return [item.id, await unwrap(window.api.getContainerHealth(item.id))] as const
        } catch {
          return [item.id, 'unknown'] as const
        }
      })
    ).then((entries) => {
      if (!cancelled) setHealthMap(Object.fromEntries(entries))
    })
    return () => { cancelled = true }
  }, [containers])

  const loadFiles = useCallback(async (dir: string): Promise<void> => {
    if (!detail) return
    setFilesLoading(true)
    try {
      setFiles(await unwrap(window.api.listContainerFiles(detail.id, dir)))
      setFileDir(dir)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setFilesLoading(false)
    }
  }, [detail, message])

  useEffect(() => {
    if (detailOpen && activeTab === 'files' && detail) void loadFiles('/')
  }, [detailOpen, activeTab, detail, loadFiles])

  const downloadFile = async (item: ContainerFileItem): Promise<void> => {
    if (!detail) return
    try {
      const fileName = item.name.replace(/[\\/:*?"<>|]/g, '_')
      const localPath = await unwrap(window.api.chooseSaveFile(fileName))
      await unwrap(window.api.downloadContainerFile(detail.id, item.path, localPath))
      message.success(`已下载 ${item.name}`)
    } catch (error) {
      const text = errorMessage(error)
      if (!text.includes('已取消选择')) message.error(text)
    }
  }

  const uploadFile = async (): Promise<void> => {
    if (!detail) return
    try {
      const localPath = await unwrap(window.api.chooseOpenFile())
      setFileUploading(true)
      await unwrap(window.api.uploadContainerFile(detail.id, localPath, fileDir))
      message.success('文件已上传')
      await loadFiles(fileDir)
    } catch (error) {
      const text = errorMessage(error)
      if (!text.includes('已取消选择')) message.error(text)
    } finally {
      setFileUploading(false)
    }
  }

  const commitImage = async (): Promise<void> => {
    if (!detail) return
    setCommitting(true)
    try {
      const reference = await unwrap(window.api.commitContainer(
        detail.id, commitRepo, commitTag, commitMessage, commitAuthor
      ))
      message.success(`已提交为镜像 ${reference}`)
      setCommitOpen(false)
      setCommitRepo('')
      setCommitTag('latest')
      setCommitMessage('')
      setCommitAuthor('')
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setCommitting(false)
    }
  }

  const exportLogs = (): void => {
    if (!logs) return
    const blob = new Blob([logs], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `container-${detail?.name ?? 'logs'}-${Date.now()}.log`
    link.click()
    URL.revokeObjectURL(url)
    message.success('日志已导出')
  }

  const runAction = async (id: string, action: ContainerAction): Promise<void> => {
    try {
      await unwrap(window.api.containerAction(id, action))
      message.success(`已${ACTION_LABEL[action]}容器 ${id.slice(0, 12)}`)
      await loadContainers()
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const runBatch = async (ids: string[], action: ContainerAction): Promise<void> => {
    try {
      await unwrap(window.api.containerBatchAction(ids, action))
      message.success(`已${ACTION_LABEL[action]} ${ids.length} 个容器`)
      setSelectedRowKeys([])
      await loadContainers()
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const batchAction = (action: ContainerAction): void => {
    const ids = selectedRowKeys.map(String)
    if (ids.length === 0) return
    if (action === 'remove') {
      confirmDanger(
        '批量删除容器',
        `确定删除选中的 ${ids.length} 个容器？此操作不可恢复。`,
        async () => {
          await runBatch(ids, action)
        }
      )
      return
    }
    void runBatch(ids, action)
  }

  const removeContainer = (container: DockerContainer): void => {
    confirmDanger(
      '删除容器',
      `确定删除容器 ${container.name}（${container.id.slice(0, 12)}）？此操作不可恢复。`,
      async () => {
        try {
          await unwrap(window.api.containerAction(container.id, 'remove'))
          message.success(`容器 ${container.name} 已删除`)
          await loadContainers()
        } catch (error) {
          message.error(errorMessage(error))
        }
      }
    )
  }

  const stopLogs = useCallback(async (): Promise<void> => {
    const unsubscribe = logUnsubRef.current
    logUnsubRef.current = null
    if (unsubscribe) unsubscribe()
    const jobId = logJobIdRef.current
    logJobIdRef.current = ''
    setLogRunning(false)
    if (jobId) {
      try {
        await unwrap(window.api.stopJob(jobId))
      } catch (error) {
        message.error(errorMessage(error))
      }
    }
  }, [message])

  const startLogs = async (): Promise<void> => {
    if (!detail || logRunning) return
    const jobId = newJobId('logs')
    logJobIdRef.current = jobId
    const previous = logUnsubRef.current
    if (previous) previous()
    logUnsubRef.current = window.api.onEvent((event) => {
      if (event.type === 'log' && event.jobId === jobId) {
        setLogs((current) => current + event.data)
      }
    })
    setLogs('')
    setLogRunning(true)
    try {
      await unwrap(window.api.startLogs(jobId, detail.id, logFollow))
      if (logJobIdRef.current === jobId) message.success('日志采集已开始')
    } catch (error) {
      if (logJobIdRef.current === jobId) {
        message.error(errorMessage(error))
        await stopLogs()
      }
    }
  }

  const openDetail = async (container: DockerContainer): Promise<void> => {
    setDetail(container)
    setDetailOpen(true)
    setActiveTab('logs')
    setLogs('')
    setLogFilter('')
    setLogRunning(false)
    setInspectText('')
    setFileDir('/')
    setFiles([])
    setCommitRepo('')
    setInspectLoading(true)
    try {
      const raw = await unwrap(window.api.inspectContainer(container.id))
      setInspectText(formatInspect(raw))
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setInspectLoading(false)
    }
  }

  const closeDetail = (): void => {
    void stopLogs()
    setDetailOpen(false)
    setDetail(null)
    setActiveTab('logs')
  }

  // 组件卸载时清理日志订阅与任务（终端由下方 effect 自身的清理函数负责）
  useEffect(() => {
    return () => {
      const unsubscribe = logUnsubRef.current
      if (unsubscribe) unsubscribe()
      const jobId = logJobIdRef.current
      if (jobId) {
        void unwrap(window.api.stopJob(jobId)).catch((error: unknown) => message.error(errorMessage(error)))
      }
    }
  }, [message])

  // 终端只在“终端”标签页激活时创建；关闭标签页、Drawer 或组件卸载时完整清理
  useEffect(() => {
    if (!detailOpen || activeTab !== 'terminal' || !detail) return
    const host = terminalHostRef.current
    if (!host) return
    let cancelled = false

    const term = new Terminal({
      convertEol: true,
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'Cascadia Mono, Consolas, Courier New, monospace',
      theme: { background: '#141414', foreground: '#eaeaea' }
    })
    const fitAddon = new FitAddon()
    term.loadAddon(fitAddon)
    term.open(host)
    try {
      fitAddon.fit()
    } catch {
      // 容器尺寸尚未就绪时忽略，后续由 ResizeObserver 重新适配
    }
    term.writeln(tr('正在连接容器终端（非 TTY 管道模式）...'))

    const jobId = newJobId('exec')
    execJobIdRef.current = jobId
    const unsubscribe = window.api.onEvent((event) => {
      if (event.jobId !== jobId) return
      if (event.type === 'exec' && event.data) term.write(event.data)
      if (event.type === 'execExit') term.writeln(`\r\n${tr('[连接已关闭]')}`)
    })
    execUnsubRef.current = unsubscribe

    const dataSubscription = term.onData((data) => {
      void unwrap(window.api.execWrite(jobId, data)).catch((error: unknown) => message.error(errorMessage(error)))
    })
    const resizeSubscription = term.onResize(({ cols, rows }) => {
      void unwrap(window.api.execResize(jobId, cols, rows)).catch((error: unknown) => message.error(errorMessage(error)))
    })

    void unwrap(window.api.startExec(jobId, detail.id)).catch((error: unknown) => {
      if (cancelled) return
      message.error(errorMessage(error))
      term.writeln(`\r\n${tr('[连接失败]')} ${errorMessage(error)}`)
    })

    const observer = new ResizeObserver(() => {
      try {
        fitAddon.fit()
      } catch {
        // 容器不可见时忽略
      }
    })
    observer.observe(host)

    return () => {
      cancelled = true
      observer.disconnect()
      dataSubscription.dispose()
      resizeSubscription.dispose()
      const listener = execUnsubRef.current
      if (listener) listener()
      execUnsubRef.current = null
      const currentJobId = execJobIdRef.current
      execJobIdRef.current = ''
      if (currentJobId) {
        void unwrap(window.api.stopJob(currentJobId)).catch((error: unknown) => message.error(errorMessage(error)))
      }
      term.dispose()
    }
  }, [detailOpen, activeTab, detail, message])

  const loadStats = useCallback(async (): Promise<void> => {
    setStatsLoading(true)
    try {
      const list = await unwrap(window.api.getStats())
      if (!detail) {
        setStats([])
        return
      }
      setStats(
        list.filter(
          (item) => item.id === detail.id || item.id.startsWith(detail.id) || item.name === detail.name
        )
      )
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setStatsLoading(false)
    }
  }, [detail, message])

  useEffect(() => {
    if (detailOpen && activeTab === 'stats' && detail) void loadStats()
  }, [detailOpen, activeTab, detail, loadStats])

  const filteredContainers = useMemo(() => {
    const text = keyword.trim().toLowerCase()
    if (!text) return containers
    return containers.filter((container) =>
      `${container.name} ${container.image} ${container.id} ${container.status} ${container.ports}`
        .toLowerCase()
        .includes(text)
    )
  }, [containers, keyword])

  const columns: TableColumnsType<DockerContainer> = [
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      width: 160,
      ellipsis: true,
      render: (value: string) => <Text strong>{value}</Text>
    },
    {
      title: '镜像',
      dataIndex: 'image',
      key: 'image',
      ellipsis: true,
      render: (value: string) => <Text className="mono">{value}</Text>
    },
    {
      title: '状态',
      key: 'status',
      width: 150,
      render: (_, record) => (
        <Tag color={stateColor(record.state)}>{record.status || record.state}</Tag>
      )
    },
    {
      title: '端口',
      dataIndex: 'ports',
      key: 'ports',
      width: 200,
      ellipsis: true,
      render: (value: string) => {
        const links = parsePortUrls(value ?? '')
        if (links.length === 0) return <Text className="mono">{value || '-'}</Text>
        return (
          <Space size={4} wrap>
            {links.map((link) => (
              <Tooltip key={link.url} title={`在浏览器打开 ${link.url}`}>
                <Button
                  type="link"
                  size="small"
                  icon={<LinkOutlined />}
                  style={{ paddingInline: 2, fontSize: 12 }}
                  onClick={() => void unwrap(window.api.openExternal(link.url)).catch((error: unknown) => message.error(errorMessage(error)))}
                >
                  {link.label}
                </Button>
              </Tooltip>
            ))}
          </Space>
        )
      }
    },
    {
      title: '健康',
      key: 'health',
      width: 100,
      render: (_, record) => {
        const status = healthMap[record.id]
        if (!status || status === 'none' || status === 'unknown') return <Text type="secondary">-</Text>
        const color = status === 'healthy' ? 'success' : status === 'starting' ? 'processing' : 'error'
        return <Tag color={color}>{status}</Tag>
      }
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 170,
      render: (value: string) => formatTime(value)
    },
    {
      title: '大小',
      key: 'size',
      width: 110,
      render: (_, record) => record.size || formatBytes(0)
    },
    {
      title: '操作',
      key: 'actions',
      width: 400,
      fixed: 'right',
      render: (_, record) => (
        <Space size={2}>
          <Button type="link" size="small" icon={<EyeOutlined />} onClick={() => void openDetail(record)}>
            详情
          </Button>
          <Button
            type="link"
            size="small"
            icon={<CloudUploadOutlined />}
            onClick={() => {
              setDetail(record)
              setCommitRepo('')
              setCommitTag('latest')
              setCommitMessage('')
              setCommitAuthor('')
              setCommitOpen(true)
            }}
          >
            提交镜像
          </Button>
          {record.state === 'running' ? (
            <Button type="link" size="small" icon={<StopOutlined />} onClick={() => void runAction(record.id, 'stop')}>
              停止
            </Button>
          ) : record.state === 'paused' ? (
            <Button type="link" size="small" icon={<CaretRightOutlined />} onClick={() => void runAction(record.id, 'unpause')}>
              继续
            </Button>
          ) : (
            <Button type="link" size="small" icon={<CaretRightOutlined />} onClick={() => void runAction(record.id, 'start')}>
              启动
            </Button>
          )}
          {record.state !== 'paused' && (
            <Button type="link" size="small" icon={<ReloadOutlined />} onClick={() => void runAction(record.id, 'restart')}>
              重启
            </Button>
          )}
          {record.state === 'running' && (
            <Button type="link" size="small" icon={<PauseOutlined />} onClick={() => void runAction(record.id, 'pause')}>
              暂停
            </Button>
          )}
          <Button type="link" size="small" danger icon={<DeleteOutlined />} onClick={() => removeContainer(record)}>
            删除
          </Button>
        </Space>
      )
    }
  ]

  const tabItems = [
    {
      key: 'logs',
      label: '实时日志',
      children: (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Space wrap>
            <Switch checked={logFollow} onChange={setLogFollow} disabled={logRunning} />
            <Text>跟随日志输出</Text>
            <Button type="primary" disabled={logRunning} onClick={() => void startLogs()}>
              开始采集
            </Button>
            <Button disabled={!logRunning} onClick={() => void stopLogs()}>
              停止
            </Button>
            <Button disabled={!logs} onClick={() => setLogs('')}>
              清空
            </Button>
            <Button icon={<DownloadOutlined />} disabled={!logs} onClick={exportLogs}>
              导出
            </Button>
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="过滤关键词"
              value={logFilter}
              onChange={(event) => setLogFilter(event.target.value)}
              style={{ width: 180 }}
            />
            <Button
              icon={<RobotOutlined />}
              disabled={!logs || !detail}
              onClick={() => {
                if (!detail) return
                analyzeWithAi(
                  `容器日志 · ${detail.name}`,
                  `容器：${detail.name}\n镜像：${detail.image}\n状态：${detail.status}\n\n日志内容：\n${logs}`
                )
              }}
            >
              AI 分析
            </Button>
          </Space>
          <LogView content={logs} filter={logFilter} />
        </Space>
      )
    },
    {
      key: 'terminal',
      label: '终端',
      forceRender: true,
      children: (
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Text type="secondary">非 TTY 管道模式：可显示命令输出并接受输入，不支持交互式光标控制。</Text>
          <div
            ref={terminalHostRef}
            style={{ height: 400, background: '#141414', borderRadius: 6, overflow: 'hidden' }}
          />
        </Space>
      )
    },
    {
      key: 'stats',
      label: '资源统计',
      children: (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Button icon={<ReloadOutlined />} loading={statsLoading} onClick={() => void loadStats()}>
            刷新统计
          </Button>
          {stats.length === 0 ? (
            <Empty description="暂无资源统计数据" />
          ) : (
            stats.map((item) => (
              <Card key={item.id} size="small" title={`${item.name}（${item.id.slice(0, 12)}）`}>
                <Descriptions
                  bordered
                  column={1}
                  size="small"
                  items={[
                    {
                      key: 'cpu',
                      label: 'CPU',
                      children: (
                        <Space>
                          <Text>{item.cpuPercent.toFixed(2)}%</Text>
                          <Progress
                            percent={Math.min(100, Math.max(0, item.cpuPercent))}
                            size="small"
                            style={{ width: 140 }}
                            showInfo={false}
                          />
                        </Space>
                      )
                    },
                    {
                      key: 'memory',
                      label: '内存',
                      children: (
                        <Space direction="vertical" size={0}>
                          <Text>{formatBytes(item.memUsage)} / {formatBytes(item.memLimit)}</Text>
                          <Progress
                            percent={Math.min(100, Math.max(0, item.memPercent))}
                            size="small"
                            style={{ width: 200 }}
                          />
                        </Space>
                      )
                    },
                    {
                      key: 'network',
                      label: '网络 IO',
                      children: <Text>接收 {formatBytes(item.netRx)} / 发送 {formatBytes(item.netTx)}</Text>
                    },
                    {
                      key: 'block',
                      label: '块 IO',
                      children: <Text>读取 {formatBytes(item.blockRead)} / 写入 {formatBytes(item.blockWrite)}</Text>
                    }
                  ]}
                />
              </Card>
            ))
          )}
        </Space>
      )
    },
    {
      key: 'files',
      label: '文件管理',
      children: (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            message="文件管理通过 docker cp 与容器内 ls 实现，极简镜像（无 /bin/sh 或 ls）可能不支持目录浏览。"
            style={{ marginBottom: 0 }}
          />
          <Space wrap>
            <Button icon={<ReloadOutlined />} loading={filesLoading} onClick={() => void loadFiles(fileDir)}>
              刷新目录
            </Button>
            <Button icon={<FolderOutlined />} disabled={fileDir === '/'} onClick={() => {
              const parent = fileDir.replace(/\/$/, '').split('/').slice(0, -1).join('/') || '/'
              void loadFiles(parent)
            }}>
              上级目录
            </Button>
            <Button type="primary" icon={<UploadOutlined />} loading={fileUploading} onClick={() => void uploadFile()}>
              上传文件
            </Button>
            <Text type="secondary" className="mono">{fileDir}</Text>
          </Space>
          {filesLoading ? (
            <Text className="muted">加载中…</Text>
          ) : files.length === 0 ? (
            <Empty description="目录为空或无法读取" />
          ) : (
            <div className="container-file-list">
              {files.map((item) => (
                <div className="container-file-row" key={item.path}>
                  <span className="container-file-icon">
                    {item.isDir ? <FolderOutlined /> : <FileOutlined />}
                  </span>
                  <span
                    className="container-file-name"
                    onClick={() => { if (item.isDir) void loadFiles(item.path) }}
                    style={{ cursor: item.isDir ? 'pointer' : 'default' }}
                  >
                    {item.name}
                  </span>
                  <span className="container-file-meta">{item.permissions}</span>
                  <span className="container-file-meta">{formatBytes(item.sizeBytes)}</span>
                  {!item.isDir && (
                    <Button
                      type="link"
                      size="small"
                      icon={<DownloadOutlined />}
                      onClick={() => void downloadFile(item)}
                    >
                      下载
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </Space>
      )
    },
    {
      key: 'inspect',
      label: '详情',
      children: inspectLoading ? (
        <Text className="muted">加载中...</Text>
      ) : (
        <pre className="inspect-pre">{inspectText}</pre>
      )
    }
  ]

  return (
    <div className="page page-fill">
      <div className="page-header">
        <h2 className="page-title">容器管理</h2>
        <div className="toolbar">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="搜索名称 / 镜像 / ID / 状态 / 端口"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            style={{ width: 260 }}
          />
          <Space size={4}>
            <Switch checked={showAll} onChange={setShowAll} />
            <Text>显示所有容器</Text>
          </Space>
          <Tooltip title="刷新列表">
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void loadContainers()}>
              刷新
            </Button>
          </Tooltip>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            创建容器
          </Button>
        </div>
      </div>

      <div className="toolbar" style={{ marginBottom: 12 }}>
        <Text type="secondary">已选择 {selectedRowKeys.length} 项：</Text>
        <Button size="small" disabled={!selectedRowKeys.length} onClick={() => batchAction('start')}>
          启动
        </Button>
        <Button size="small" disabled={!selectedRowKeys.length} onClick={() => batchAction('stop')}>
          停止
        </Button>
        <Button size="small" disabled={!selectedRowKeys.length} onClick={() => batchAction('restart')}>
          重启
        </Button>
        <Button size="small" disabled={!selectedRowKeys.length} onClick={() => batchAction('pause')}>
          暂停
        </Button>
        <Button size="small" disabled={!selectedRowKeys.length} onClick={() => batchAction('unpause')}>
          继续
        </Button>
        <Button size="small" danger disabled={!selectedRowKeys.length} onClick={() => batchAction('remove')}>
          批量删除
        </Button>
      </div>

      <ListTable<DockerContainer>
        rowKey="id"
        columns={columns}
        dataSource={filteredContainers}
        loading={{
          spinning: loading,
          tip: slowLoad
            ? '正在读取 Docker 容器数据，请稍候…'
            : '正在加载容器列表…'
        }}
        locale={{
          emptyText: loading ? (
            <span>正在读取容器列表…</span>
          ) : loadError ? (
            <Alert
              type="error"
              showIcon
              message="容器列表加载失败"
              description={
                <Space direction="vertical" size={8}>
                  <span>{loadError}</span>
                  <Button size="small" onClick={() => void loadContainers()}>重新加载</Button>
                </Space>
              }
            />
          ) : keyword ? (
            <Space direction="vertical" size={8}>
              <span>没有匹配“{keyword}”的容器</span>
              <Button size="small" onClick={() => setKeyword('')}>清除搜索</Button>
            </Space>
          ) : (
            <Space direction="vertical" size={8}>
              <span>{showAll ? '暂无容器' : '暂无运行中的容器，可打开“显示所有容器”查看'}</span>
              <Button size="small" icon={<ReloadOutlined />} onClick={() => void loadContainers()}>
                重新加载
              </Button>
            </Space>
          )
        }}
        scroll={{ x: 1500 }}
        rowSelection={{
          selectedRowKeys,
          onChange: (keys) => setSelectedRowKeys(keys)
        }}
        pagination={{
          pageSize: 10,
          showSizeChanger: true,
          showTotal: (total) => `共 ${total} 个容器`
        }}
      />

      <ContainerCreateModal
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onCreated={() => void loadContainers()}
      />

      <Modal
        title="容器提交为镜像"
        open={commitOpen}
        onOk={() => void commitImage()}
        onCancel={() => setCommitOpen(false)}
        okText="提交"
        cancelText="取消"
        confirmLoading={committing}
        destroyOnClose
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            message={`将容器 ${detail?.name ?? ''}（${detail?.id.slice(0, 12) ?? ''}）的当前文件系统变更提交为新镜像。`}
          />
          <div>
            <Text>目标仓库名</Text>
            <Input
              value={commitRepo}
              placeholder="例如 myapp/web 或 localhost:5000/myapp"
              onChange={(event) => setCommitRepo(event.target.value)}
            />
          </div>
          <div>
            <Text>标签</Text>
            <Input value={commitTag} onChange={(event) => setCommitTag(event.target.value)} />
          </div>
          <div>
            <Text>提交说明（可选）</Text>
            <Input.TextArea rows={2} value={commitMessage} onChange={(event) => setCommitMessage(event.target.value)} />
          </div>
          <div>
            <Text>作者（可选）</Text>
            <Input value={commitAuthor} onChange={(event) => setCommitAuthor(event.target.value)} />
          </div>
        </Space>
      </Modal>

      <Drawer
        title={detail ? `容器详情 - ${detail.name}` : '容器详情'}
        open={detailOpen}
        width={780}
        onClose={closeDetail}
        destroyOnClose
      >
        <Tabs activeKey={activeTab} onChange={(key) => setActiveTab(key as DetailTab)} items={tabItems} />
      </Drawer>
    </div>
  )
}
