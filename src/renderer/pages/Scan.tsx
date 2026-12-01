import { useCallback, useEffect, useRef, useState } from 'react'
import {
  App as AntApp,
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Tag,
  Tooltip,
  Typography
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { CheckCircleOutlined, EyeOutlined, ImportOutlined, ReloadOutlined, RobotOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import type {
  DockerImage,
  ScanConfig,
  ScanRecord,
  ScanReportFormat,
  ScanSeverity,
  ScanStatus,
  ScanVulnerability
} from '../../shared/types'
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis
} from 'recharts'
import { analyzeWithAi, confirmDanger, errorMessage, formatTime, newJobId, unwrap } from '../lib'
import ListTable from '../components/ListTable'
import JobLogDrawer from '../components/JobLogDrawer'

const { Text, Paragraph } = Typography

const severityMeta: Array<{ key: ScanSeverity; label: string; color: string }> = [
  { key: 'CRITICAL', label: '严重', color: '#cf1322' },
  { key: 'HIGH', label: '高危', color: '#fa541c' },
  { key: 'MEDIUM', label: '中危', color: '#faad14' },
  { key: 'LOW', label: '低危', color: '#52c41a' },
  { key: 'UNKNOWN', label: '未知', color: '#8c8c8c' }
]

function severityTag(severity: ScanSeverity): React.JSX.Element {
  const meta = severityMeta.find((item) => item.key === severity) ?? severityMeta[severityMeta.length - 1]
  return <Tag color={meta.color}>{meta.label}</Tag>
}

interface JobState {
  id: string
  kind: 'install' | 'scan'
  label: string
  notice: string
  done: boolean
}

export default function ScanPage(): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [images, setImages] = useState<DockerImage[]>([])
  const [records, setRecords] = useState<ScanRecord[]>([])
  const [selected, setSelected] = useState<ScanRecord | null>(null)
  const [status, setStatus] = useState<ScanStatus | null>(null)
  const [config, setConfig] = useState<ScanConfig>({ trivyPath: '' })
  const [pathInput, setPathInput] = useState('')
  const [loadingImages, setLoadingImages] = useState(false)
  const [checking, setChecking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [job, setJob] = useState<JobState | null>(null)
  const jobRef = useRef<JobState | null>(null)
  const [ignores, setIgnores] = useState<string[]>([])
  const [ignoreOpen, setIgnoreOpen] = useState(false)
  const [ignoreInput, setIgnoreInput] = useState('')
  const [trendImage, setTrendImage] = useState('')
  const [exporting, setExporting] = useState(false)
  const [offlineAssets, setOfflineAssets] = useState<{ path: string; trivy: boolean; readme: boolean } | null>(null)
  const [installingOffline, setInstallingOffline] = useState(false)

  const loadImages = useCallback(async (): Promise<void> => {
    setLoadingImages(true)
    try {
      setImages(await unwrap(window.api.listImages()))
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setLoadingImages(false)
    }
  }, [message])

  const reloadStatus = useCallback(async (): Promise<void> => {
    try {
      setStatus(await unwrap(window.api.getScanStatus()))
    } catch (error) {
      setStatus({ installed: false, version: '', path: '', message: errorMessage(error) })
    }
  }, [])

  const reloadRecords = useCallback(async (): Promise<void> => {
    try {
      const data = await unwrap(window.api.listScanRecords())
      setRecords(data)
      setSelected((current) => (current ? (data.find((item) => item.id === current.id) ?? data[0] ?? null) : data[0] ?? null))
    } catch (error) {
      message.error(errorMessage(error))
    }
  }, [message])

  useEffect(() => {
    void loadImages()
    void reloadStatus()
    void reloadRecords()
    void unwrap(window.api.getScanIgnores())
      .then(setIgnores)
      .catch(() => undefined)
    void unwrap(window.api.getScanConfig())
      .then((value) => {
        setConfig(value)
        setPathInput(value.trivyPath)
      })
      .catch(() => undefined)
    void unwrap(window.api.getOfflineAssets())
      .then(setOfflineAssets)
      .catch(() => undefined)
  }, [loadImages, reloadRecords, reloadStatus])

  useEffect(() => {
    return window.api.onEvent((event) => {
      const current = jobRef.current
      if (!current || event.jobId !== current.id) return
      // 日志由 JobLogDrawer 独立订阅并节流渲染，这里只处理完成状态和通知。
      if (event.type === 'notice' && event.data) {
        current.notice = event.data
        setJob({ ...current })
      }
      if (event.done) {
        current.done = true
        jobRef.current = null
        setJob({ ...current })
        setBusy(false)
        void reloadStatus()
        void reloadRecords()
        if (current.notice) message.info(current.notice)
      }
    })
  }, [message, reloadRecords, reloadStatus])

  const startJobState = (id: string, kind: JobState['kind'], label: string): void => {
    const next: JobState = { id, kind, label, notice: '', done: false }
    jobRef.current = next
    setJob(next)
    setBusy(true)
  }

  const installTrivy = async (): Promise<void> => {
    const id = newJobId('trivy-install')
    startJobState(id, 'install', '安装 Trivy')
    try {
      await unwrap(window.api.installTrivy(id))
    } catch (error) {
      jobRef.current = null
      setJob(null)
      setBusy(false)
      message.error(errorMessage(error))
    }
  }

  const installOfflineTrivy = async (): Promise<void> => {
    setInstallingOffline(true)
    try {
      const result = await unwrap(window.api.installOfflineTrivy())
      message.success(`离线 Trivy 已安装：${result.path} ${result.version}`.trim())
      const value = await unwrap(window.api.getScanConfig())
      setConfig(value)
      setPathInput(value.trivyPath)
      await reloadStatus()
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setInstallingOffline(false)
    }
  }

  const scanImage = async (image: DockerImage): Promise<void> => {
    const id = newJobId('scan')
    startJobState(id, 'scan', `扫描 ${image.repository}:${image.tag}`)
    try {
      await unwrap(window.api.scanImage(id, `${image.repository}:${image.tag}`, image.id))
    } catch (error) {
      jobRef.current = null
      setJob(null)
      setBusy(false)
      message.error(errorMessage(error))
    }
  }

  const savePath = async (): Promise<void> => {
    setSaving(true)
    try {
      const value = await unwrap(window.api.saveScanConfig({ trivyPath: pathInput.trim() }))
      setConfig(value)
      setPathInput(value.trivyPath)
      message.success('扫描引擎路径已保存')
      await reloadStatus()
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const clearRecords = (): void => {
    confirmDanger('清空扫描记录', '确认删除所有历史扫描结果？此操作不可恢复。', () => {
      void (async () => {
        try {
          await unwrap(window.api.clearScanRecords())
          setRecords([])
          setSelected(null)
          message.success('扫描记录已清空')
        } catch (error) {
          message.error(errorMessage(error))
        }
      })()
    })
  }

  const lastByImage = new Map<string, ScanRecord>()
  for (const record of records) {
    if (!lastByImage.has(record.imageId)) lastByImage.set(record.imageId, record)
  }

  const imageColumns: ColumnsType<DockerImage> = [
    {
      title: '镜像',
      dataIndex: 'repository',
      render: (_value, row) => (
        <Space direction="vertical" size={0}>
          <Text strong>{row.repository}:{row.tag}</Text>
          <Text type="secondary" className="mono" style={{ fontSize: 12 }}>{row.id}</Text>
        </Space>
      )
    },
    { title: '大小', dataIndex: 'size', width: 110 },
    {
      title: '最近扫描',
      key: 'lastScan',
      width: 170,
      render: (_value, row) => {
        const last = lastByImage.get(row.id)
        if (!last) return <Text type="secondary">未扫描</Text>
        return (
          <Space direction="vertical" size={0}>
            <Text style={{ fontSize: 12 }}>{formatTime(last.time)}</Text>
            <Text type={last.ok ? 'success' : 'danger'} style={{ fontSize: 12 }}>
              {last.ok ? `${severityMeta[0].label} ${last.counts.CRITICAL} · ${severityMeta[1].label} ${last.counts.HIGH}` : '扫描失败'}
            </Text>
          </Space>
        )
      }
    },
    {
      title: '操作',
      key: 'action',
      width: 200,
      render: (_value, row) => {
        const last = lastByImage.get(row.id)
        return (
          <Space size={4}>
            <Button
              size="small"
              type="primary"
              ghost
              icon={<SafetyCertificateOutlined />}
              disabled={busy || !status?.installed}
              onClick={() => void scanImage(row)}
            >
              扫描
            </Button>
            <Tooltip title={last ? `最近扫描：${formatTime(last.time)}` : '该镜像暂无扫描结果'}>
              <Button
                size="small"
                icon={<EyeOutlined />}
                disabled={!last}
                onClick={() => { if (last) setSelected(last) }}
              >
                结果
              </Button>
            </Tooltip>
          </Space>
        )
      }
    }
  ]

  const vulnerabilityColumns: ColumnsType<ScanVulnerability> = [
    {
      title: '等级',
      dataIndex: 'severity',
      width: 96,
      filters: severityMeta.map((item) => ({ text: item.label, value: item.key })),
      onFilter: (value, record) => record.severity === value,
      sorter: (a, b) => severityMeta.findIndex((item) => item.key === a.severity) - severityMeta.findIndex((item) => item.key === b.severity),
      render: (value: ScanSeverity) => severityTag(value)
    },
    {
      title: '漏洞编号',
      dataIndex: 'id',
      width: 170,
      render: (value: string, row) => row.url
        ? <a href={row.url} target="_blank" rel="noreferrer">{value}</a>
        : value
    },
    { title: '软件包', dataIndex: 'packageName', width: 130, ellipsis: true },
    { title: '当前版本', dataIndex: 'installedVersion', width: 130, ellipsis: true },
    {
      title: '修复版本',
      dataIndex: 'fixedVersion',
      width: 130,
      ellipsis: true,
      render: (value: string) => value || '-'
    },
    { title: '描述', dataIndex: 'title', ellipsis: true }
  ]

  const recordColumns: ColumnsType<ScanRecord> = [
    {
      title: '镜像',
      dataIndex: 'image',
      ellipsis: true,
      render: (value: string, row) => <Text strong>{value || row.imageId}</Text>
    },
    { title: '时间', dataIndex: 'time', width: 170, render: (value: string) => formatTime(value) },
    {
      title: '结果',
      key: 'result',
      width: 190,
      render: (_value, row) => row.ok
        ? <Space size={4}><Tag color="red">严重 {row.counts.CRITICAL}</Tag><Tag color="orange">高危 {row.counts.HIGH}</Tag></Space>
        : <Tag color="error">扫描失败</Tag>
    },
    { title: '耗时', dataIndex: 'durationMs', width: 100, render: (value: number) => `${(value / 1000).toFixed(1)}s` },
    {
      title: '操作',
      key: 'action',
      width: 90,
      render: (_value, row) => (
        <Button type="link" size="small" onClick={() => setSelected(row)}>查看</Button>
      )
    }
  ]

  const total = selected
    ? severityMeta.reduce((sum, item) => sum + selected.counts[item.key], 0)
    : 0

  const exportReport = async (format: ScanReportFormat): Promise<void> => {
    if (!selected) return
    const extension = format === 'sarif' ? 'sarif' : 'json'
    const label = format === 'json' ? 'JSON 报告' : format === 'sarif' ? 'SARIF 报告' : 'SPDX 软件物料清单'
    const defaultName = `${(selected.image || selected.imageId || 'scan').replace(/[^\w.-]+/g, '_')}.${format === 'spdx' ? 'spdx.json' : extension}`
    setExporting(true)
    try {
      const filePath = await unwrap(window.api.chooseSaveFile(defaultName, [
        { name: label, extensions: format === 'sarif' ? ['sarif'] : ['json'] }
      ]))
      await unwrap(window.api.exportScanReport(selected.id, format, filePath))
      message.success(`${label}已导出`)
    } catch (error) {
      if (errorMessage(error) !== '已取消选择') message.error(errorMessage(error))
    } finally {
      setExporting(false)
    }
  }

  const saveIgnores = async (): Promise<void> => {
    try {
      const saved = await unwrap(window.api.setScanIgnores(ignores))
      setIgnores(saved)
      setIgnoreOpen(false)
      message.success('忽略清单已保存，后续扫描将自动过滤这些漏洞')
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const imageOptions = Array.from(new Set(records.filter((item) => item.ok).map((item) => item.image || item.imageId)))
  const trendPoints = records
    .filter((item) => item.ok && (!trendImage || (item.image || item.imageId) === trendImage))
    .slice()
    .reverse()
    .map((item) => ({
      time: formatTime(item.time).slice(5),
      ...item.counts
    }))

  const analyzeVulnerabilities = (): void => {
    if (!selected) return
    const lines = [
      `镜像：${selected.image || selected.imageId}`,
      `扫描时间：${formatTime(selected.time)}`
    ]
    if (!selected.ok) {
      // 失败记录把错误原文放在最前，避免漏洞明细空壳干扰 AI 判断
      lines.push('', '【扫描失败】', `错误信息：${selected.error || '未知错误'}`)
    } else {
      lines.push(
        '',
        `漏洞统计：严重 ${selected.counts.CRITICAL} / 高危 ${selected.counts.HIGH} / 中危 ${selected.counts.MEDIUM} / 低危 ${selected.counts.LOW} / 未知 ${selected.counts.UNKNOWN}`,
        '',
        '漏洞明细：'
      )
      for (const item of selected.vulnerabilities.slice(0, 200)) {
        lines.push(
          `- [${item.severity}] ${item.id} ${item.packageName} ${item.installedVersion} -> ${item.fixedVersion || '暂无修复版本'}：${item.title}`
        )
      }
      if (selected.vulnerabilities.length > 200) lines.push(`…其余 ${selected.vulnerabilities.length - 200} 条已省略`)
    }
    analyzeWithAi(`漏洞扫描 · ${selected.image || '镜像'}`, lines.join('\n'))
  }

  return (
    <div className="page">
      <div className="page-header">
        <h2 className="page-title">镜像漏洞扫描</h2>
        <Space>
          <Button icon={<ReloadOutlined />} loading={loadingImages} onClick={() => void loadImages()}>
            刷新镜像
          </Button>
          <Button icon={<SafetyCertificateOutlined />} onClick={() => setIgnoreOpen(true)}>
            忽略清单{ignores.length > 0 ? ` (${ignores.length})` : ''}
          </Button>
          <Button danger disabled={records.length === 0 || busy} onClick={clearRecords}>清空记录</Button>
        </Space>
      </div>

      <Card
        size="small"
        title="扫描引擎 · Trivy"
        extra={
          <Button size="small" icon={<ReloadOutlined />} loading={checking} onClick={() => void reloadStatus()}>
            重新检测
          </Button>
        }
        style={{ marginBottom: 16 }}
      >
        <Space direction="vertical" style={{ width: '100%' }} size={10}>
          <Space wrap>
            {status?.installed
              ? <Tag icon={<CheckCircleOutlined />} color="success">已就绪</Tag>
              : <Tag color="error">未检测到</Tag>}
            <Text type="secondary">版本：{status?.version || '-'}</Text>
            <Text type="secondary">路径：{status?.path || config.trivyPath || 'trivy（PATH）'}</Text>
          </Space>
          {status && !status.installed && status.message && (
            <Alert
              type={config.trivyPath ? 'warning' : 'info'}
              showIcon
              message={status.message}
              description={
                config.trivyPath
                  ? undefined
                  : '点击下方“一键安装 Trivy 到 WSL”，或在上方填写已安装的可执行文件路径。'
              }
            />
          )}
          <Space.Compact style={{ width: '100%' }}>
            <Input
              value={pathInput}
              placeholder="留空使用 PATH 中的 trivy；可填写 WSL 路径或 Windows 路径"
              onChange={(event) => setPathInput(event.target.value)}
              onPressEnter={() => void savePath()}
            />
            <Button loading={saving} onClick={() => void savePath()}>保存路径</Button>
          </Space.Compact>
          <Space wrap>
            {!status?.installed && (
              <Button
                type="primary"
                icon={<SafetyCertificateOutlined />}
                loading={busy && job?.kind === 'install'}
                disabled={busy}
                onClick={() => void installTrivy()}
              >
                一键安装 Trivy 到 WSL
              </Button>
            )}
            {offlineAssets?.trivy && (
              <Button icon={<ImportOutlined />} loading={installingOffline} disabled={busy || installingOffline} onClick={() => void installOfflineTrivy()}>
                使用内置离线 Trivy
              </Button>
            )}
            <Text type="secondary">安装到当前 WSL 用户的 ~/.local/bin，无需管理员权限；首次扫描需下载漏洞库。</Text>
            {!offlineAssets?.trivy && (
              <Text type="secondary">离线部署：把 Linux 版 trivy 放到安装包 resources/offline/trivy 后重新打包，即可直接使用内置版本。</Text>
            )}
          </Space>
        </Space>
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={13}>
          <Card size="small" title="本地镜像">
            <ListTable<DockerImage>
              rowKey={(row) => `${row.id}-${row.tag}`}
              size="small"
              loading={loadingImages}
              dataSource={images}
              columns={imageColumns}
              pagination={{ pageSize: 8, showSizeChanger: false }}
              scroll={{ x: 620 }}
              locale={{ emptyText: '暂无本地镜像' }}
            />
          </Card>
        </Col>
        <Col xs={24} xl={11}>
          <Card
            size="small"
            title={selected ? `扫描结果 · ${selected.image || selected.imageId}` : '扫描结果'}
            extra={
              selected && (
                <Space size={8}>
                  <Button
                    size="small"
                    icon={<RobotOutlined />}
                    onClick={analyzeVulnerabilities}
                    disabled={!selected.ok && !selected.error}
                  >
                    AI 分析
                  </Button>
                  <Tooltip title="导出结构化 JSON 报告">
                    <Button size="small" loading={exporting} onClick={() => void exportReport('json')}>JSON</Button>
                  </Tooltip>
                  <Tooltip title="导出 SARIF 2.1.0 报告，可导入 CI 或代码扫描平台">
                    <Button size="small" loading={exporting} onClick={() => void exportReport('sarif')}>SARIF</Button>
                  </Tooltip>
                  <Tooltip title="导出 SPDX 软件物料清单（基于本次漏洞涉及的软件包）">
                    <Button size="small" loading={exporting} onClick={() => void exportReport('spdx')}>SPDX</Button>
                  </Tooltip>
                  <Text type="secondary" style={{ fontSize: 12 }}>{formatTime(selected.time)}</Text>
                </Space>
              )
            }
          >
            {!selected ? (
              <Empty description="请先在左侧选择一个镜像进行扫描" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : !selected.ok ? (
              <Alert type="error" showIcon message="扫描失败" description={selected.error} />
            ) : (
              <Space direction="vertical" style={{ width: '100%' }} size={12}>
                <Row gutter={[8, 8]}>
                  {severityMeta.map((item) => (
                    <Col span={8} key={item.key}>
                      <Card size="small" styles={{ body: { padding: '10px 12px' } }}>
                        <Statistic
                          title={item.label}
                          value={selected.counts[item.key]}
                          valueStyle={{ color: item.color, fontSize: 22 }}
                        />
                      </Card>
                    </Col>
                  ))}
                </Row>
                <Paragraph type="secondary" style={{ margin: 0, fontSize: 12 }}>
                  共发现 {total} 个漏洞，耗时 {(selected.durationMs / 1000).toFixed(1)} 秒。
                  {selected.vulnerabilities.length < total && ` 明细仅显示前 ${selected.vulnerabilities.length} 条。`}
                </Paragraph>
                <ListTable<ScanVulnerability>
                  rowKey={(row, index) => `${row.id}-${row.packageName}-${index ?? 0}`}
                  size="small"
                  dataSource={selected.vulnerabilities}
                  columns={vulnerabilityColumns}
                  pagination={{ pageSize: 10, showSizeChanger: false }}
                  scroll={{ x: 760, y: 360 }}
                  locale={{ emptyText: <Empty description="未发现已知漏洞" image={Empty.PRESENTED_IMAGE_SIMPLE} /> }}
                />
              </Space>
            )}
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="漏洞趋势"
        style={{ marginTop: 16 }}
        extra={
          <Select
            size="small"
            allowClear
            placeholder="全部镜像"
            style={{ width: 240 }}
            value={trendImage || undefined}
            onChange={(value) => setTrendImage(value ?? '')}
            options={imageOptions.map((item) => ({ label: item, value: item }))}
          />
        }
      >
        {trendPoints.length === 0 ? (
          <Empty description="暂无可对比的历史扫描记录" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={trendPoints} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="time" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <ChartTooltip />
              <Legend />
              {severityMeta.map((item) => (
                <Line key={item.key} type="monotone" dataKey={item.key} name={item.label} stroke={item.color} strokeWidth={2} dot={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        )}
      </Card>

      <Card size="small" title="扫描记录" style={{ marginTop: 16 }}>
        <ListTable<ScanRecord>
          rowKey="id"
          size="small"
          dataSource={records}
          columns={recordColumns}
          pagination={{ pageSize: 5, showSizeChanger: false }}
          scroll={{ x: 700 }}
          locale={{ emptyText: '暂无扫描记录' }}
          onRow={(row) => ({ onClick: () => setSelected(row) })}
        />
      </Card>

      <Modal
        title="漏洞忽略清单"
        open={ignoreOpen}
        onOk={() => void saveIgnores()}
        onCancel={() => setIgnoreOpen(false)}
        okText="保存"
        cancelText="取消"
        width={620}
      >
        <Paragraph type="secondary">
          填写需要忽略的漏洞编号（CVE / GHSA 等），每行一个或逗号分隔。保存后，后续扫描结果会自动过滤这些漏洞并重新统计。
        </Paragraph>
        <Input.TextArea
          rows={10}
          className="mono"
          value={ignoreInput || ignores.join('\n')}
          onChange={(event) => setIgnoreInput(event.target.value)}
          placeholder={'CVE-2024-12345\nGHSA-xxxx-xxxx-xxxx'}
        />
        <div style={{ marginTop: 12 }}>
          <Button size="small" danger onClick={() => { setIgnoreInput(''); setIgnores([]) }}>清空全部</Button>
        </div>
      </Modal>

      <JobLogDrawer
        open={job !== null}
        title={job?.label ?? '任务进度'}
        jobId={job?.id ?? null}
        done={job?.done ?? false}
        notice={job?.notice ?? ''}
        onClose={() => setJob(null)}
      />
    </div>
  )
}
