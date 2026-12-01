import { useCallback, useEffect, useState } from 'react'
import { Alert, App as AntApp, Button, Card, Checkbox, Col, Row, Space, Statistic, Typography } from 'antd'
import { DeleteOutlined, ReloadOutlined } from '@ant-design/icons'
import { analyzeWithAi, confirmDanger, errorMessage, formatBytes, unwrap } from '../lib'
import type { CleanupOverview, CleanupTarget, CleanupResult } from '../../shared/types'

const { Text, Paragraph } = Typography

interface TargetOption {
  key: CleanupTarget
  label: string
  description: string
  count: number
  bytes: number
}

export default function CleanupPage(): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [overview, setOverview] = useState<CleanupOverview | null>(null)
  const [loading, setLoading] = useState(false)
  const [running, setRunning] = useState(false)
  const [selected, setSelected] = useState<CleanupTarget[]>([])
  const [results, setResults] = useState<CleanupResult[]>([])

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const data = await unwrap(window.api.getCleanupOverview())
      setOverview(data)
      setResults([])
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => {
    void load()
  }, [load])

  const options: TargetOption[] = overview
    ? [
        { key: 'images', label: '悬空镜像', description: '无标签且未被任何容器引用的镜像', count: overview.images.count, bytes: overview.images.bytes },
        { key: 'containers', label: '停止的容器', description: '处于 exited 状态的容器', count: overview.containers.count, bytes: 0 },
        { key: 'networks', label: '未使用网络', description: '未被任何容器连接的自定义网络', count: overview.networks.count, bytes: 0 },
        { key: 'volumes', label: '未使用数据卷', description: '未被任何容器挂载的数据卷', count: overview.volumes.count, bytes: overview.volumes.bytes },
        { key: 'buildCache', label: '构建缓存', description: '镜像构建过程产生的临时缓存', count: 0, bytes: overview.buildCache.bytes }
      ]
    : []

  const totalBytes = options
    .filter((item) => selected.includes(item.key))
    .reduce((sum, item) => sum + item.bytes, 0)

  const runCleanup = (): void => {
    if (selected.length === 0) {
      message.warning('请先选择要清理的资源类型')
      return
    }
    confirmDanger(
      '确认清理',
      `将清理选中的 ${selected.length} 类资源，预计可回收约 ${formatBytes(totalBytes)}。此操作不可恢复。`,
      async () => {
        setRunning(true)
        try {
          const data = await unwrap(window.api.runCleanup(selected))
          setResults(data)
          const ok = data.filter((item) => item.ok).length
          message.success(`清理完成：${ok}/${data.length} 类成功`)
          await load()
        } catch (error) {
          message.error(errorMessage(error))
        } finally {
          setRunning(false)
        }
      }
    )
  }

  return (
    <div className="page">
      <div className="page-header">
        <h2 className="page-title">磁盘清理中心</h2>
        <div className="toolbar">
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
        </div>
      </div>

      <Alert
        type="info"
        showIcon
        message="安全清理"
        description="仅清理 Docker 判定为未使用的资源，运行中的容器、正在使用的镜像与数据卷不会被清理。清理前请确认重要数据已备份。"
        style={{ marginBottom: 16 }}
      />

      {overview && (
        <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
          <Col xs={24} sm={12} md={8}>
            <Card size="small"><Statistic title="Docker 磁盘占用" value={formatBytes(overview.images.bytes + overview.volumes.bytes + overview.buildCache.bytes)} /></Card>
          </Col>
          <Col xs={24} sm={12} md={8}>
            <Card size="small"><Statistic title="可清理资源类型" value={selected.length} suffix={`/ ${options.length}`} /></Card>
          </Col>
          <Col xs={24} sm={12} md={8}>
            <Card size="small"><Statistic title="预计可回收" value={formatBytes(totalBytes)} valueStyle={{ color: '#52c41a' }} /></Card>
          </Col>
        </Row>
      )}

      <Card size="small" title="选择清理项" loading={loading} extra={
        <Space>
          <Text type="secondary">已选 {selected.length} 项</Text>
          <Button icon={<DeleteOutlined />} type="primary" danger loading={running} onClick={runCleanup}>
            执行清理
          </Button>
        </Space>
      }>
        <Checkbox.Group
          value={selected}
          onChange={(values) => setSelected(values.map(String) as CleanupTarget[])}
          style={{ width: '100%' }}
        >
          <Row gutter={[12, 12]}>
            {options.map((item) => (
              <Col xs={24} md={12} key={item.key}>
                <Card size="small" style={{ height: '100%' }}>
                  <Checkbox value={item.key}>
                    <Text strong>{item.label}</Text>
                  </Checkbox>
                  <Paragraph type="secondary" style={{ margin: '6px 0 0', fontSize: 12 }}>
                    {item.description}
                  </Paragraph>
                  <Space size={16} style={{ marginTop: 8 }}>
                    {item.count > 0 && <Text>数量：{item.count}</Text>}
                    {item.bytes > 0 && <Text>占用：{formatBytes(item.bytes)}</Text>}
                  </Space>
                </Card>
              </Col>
            ))}
          </Row>
        </Checkbox.Group>
      </Card>

      {results.length > 0 && (
        <Card size="small" title="清理结果" style={{ marginTop: 16 }} extra={
          <Button
            size="small"
            onClick={() => analyzeWithAi(
              '磁盘清理结果',
              results.map((item) => `${item.name}：${item.ok ? '成功' : '失败'} ${item.detail}`).join('\n')
            )}
          >
            AI 分析结果
          </Button>
        }>
          <Space direction="vertical" style={{ width: '100%' }}>
            {results.map((item) => (
              <Alert
                key={item.name}
                type={item.ok ? 'success' : 'error'}
                showIcon
                message={`${item.name} ${item.ok ? '清理成功' : '清理失败'}`}
                description={item.detail || undefined}
              />
            ))}
          </Space>
        </Card>
      )}
    </div>
  )
}
