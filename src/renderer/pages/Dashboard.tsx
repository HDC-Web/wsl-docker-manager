import { useCallback, useEffect, useRef, useState } from 'react'
import type * as React from 'react'
import {
  App as AntApp,
  Alert,
  Button,
  Card,
  Progress,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Typography
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts'
import { ReloadOutlined } from '@ant-design/icons'
import type {
  AppSettings,
  ContainerStats,
  DiskUsageItem,
  OperationRecord,
  SystemInfo,
  WslStats
} from '../../shared/types'
import { errorMessage, formatBytes, formatTime, unwrap } from '../lib'
import { useDockerRefresh } from '../useDockerRefresh'

const { Text } = Typography

const LINE_COLORS = ['#1677ff', '#52c41a', '#fa8c16', '#eb2f96', '#722ed1', '#13c2c2']

interface ChartPoint {
  time: string
  [key: string]: string | number
}

function percent(used: number, total: number): number {
  return total > 0 ? Math.round((used / total) * 100) : 0
}

export default function Dashboard({
  onNavigate
}: {
  onNavigate: (key: string) => void
}): React.JSX.Element {
  const { message } = AntApp.useApp()
  const mountedRef = useRef(true)
  const inFlightRef = useRef(false)
  const loadedRef = useRef(false)

  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null)
  const [stats, setStats] = useState<ContainerStats[]>([])
  const [points, setPoints] = useState<ChartPoint[]>([])
  const [diskUsage, setDiskUsage] = useState<DiskUsageItem[]>([])
  const [wslStats, setWslStats] = useState<WslStats | null>(null)
  const [history, setHistory] = useState<OperationRecord[]>([])
  const [refreshing, setRefreshing] = useState(false)

  const fetchStats = useCallback(async (): Promise<void> => {
    if (inFlightRef.current) return
    inFlightRef.current = true
    try {
      const data = await unwrap(window.api.getStats())
      if (!mountedRef.current) return
      setStats(data)

      const top = [...data].sort((a, b) => b.cpuPercent - a.cpuPercent).slice(0, 6)
      const point: ChartPoint = { time: formatTime(Date.now()) }
      for (const item of top) {
        point[`cpu_${item.name}`] = Math.round(item.cpuPercent * 10) / 10
        point[`mem_${item.name}`] = Math.round(item.memPercent * 10) / 10
      }
      setPoints((prev) => [...prev, point].slice(-30))
    } catch (error) {
      if (mountedRef.current) message.error(errorMessage(error))
    } finally {
      inFlightRef.current = false
    }
  }, [message])

  const refreshAll = async (): Promise<void> => {
    setRefreshing(true)
    try {
      const [cfg, info, disk, records] = await Promise.all([
        unwrap(window.api.getSettings()),
        unwrap(window.api.getSystemInfo()),
        unwrap(window.api.getDiskUsage()),
        unwrap(window.api.listHistory())
      ])
      if (!mountedRef.current) return
      setSettings(cfg)
      setSystemInfo(info)
      loadedRef.current = true
      setDiskUsage(disk)
      setHistory(records.slice(0, 5))

      try {
        const wsl = await unwrap(window.api.getWslStats(cfg.distro))
        if (mountedRef.current) setWslStats(wsl)
      } catch {
        // 发行版未运行时无法采集，静默降级为空状态
        if (mountedRef.current) setWslStats(null)
      }

      await fetchStats()
    } catch (error) {
      if (mountedRef.current) message.error(errorMessage(error))
    } finally {
      if (mountedRef.current) setRefreshing(false)
    }
  }

  useEffect(() => {
    mountedRef.current = true
    void refreshAll()
    // 冷启动时 WSL 命令可能超时，失败则延迟自动重试一次
    const retryTimer = setTimeout(() => {
      if (mountedRef.current && !loadedRef.current) void refreshAll()
    }, 6000)
    return () => {
      clearTimeout(retryTimer)
      mountedRef.current = false
    }
  }, [])

  const intervalSec = settings && settings.refreshInterval > 0 ? settings.refreshInterval : 3

  useEffect(() => {
    const timer = setInterval(() => void fetchStats(), intervalSec * 1000)
    return () => clearInterval(timer)
  }, [intervalSec, fetchStats])

  useDockerRefresh(() => void fetchStats(), ['stats'])

  const topContainers = [...stats].sort((a, b) => b.cpuPercent - a.cpuPercent).slice(0, 6)

  const renderTrend = (kind: 'cpu' | 'mem'): React.JSX.Element => {
    if (points.length === 0) {
      return (
        <div
          className="muted"
          style={{ height: 260, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          暂无实时数据，正在采集…
        </div>
      )
    }
    return (
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={points} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="time" tick={{ fontSize: 11 }} />
          <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
          <Tooltip formatter={(value) => `${Number(value).toFixed(1)}%`} />
          <Legend />
          {topContainers.map((item, index) => (
            <Line
              key={item.id}
              type="monotone"
              dataKey={`${kind}_${item.name}`}
              name={item.name}
              stroke={LINE_COLORS[index % LINE_COLORS.length]}
              dot={false}
              isAnimationActive={false}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    )
  }

  const containerColumns: ColumnsType<ContainerStats> = [
    {
      title: '容器名称',
      dataIndex: 'name',
      key: 'name',
      render: (value: string) => <span className="mono">{value}</span>
    },
    {
      title: 'CPU',
      dataIndex: 'cpuPercent',
      key: 'cpuPercent',
      sorter: (a, b) => a.cpuPercent - b.cpuPercent,
      render: (value: number) => `${value.toFixed(1)}%`
    },
    {
      title: '内存（用量 / 限额）',
      key: 'memory',
      sorter: (a, b) => a.memPercent - b.memPercent,
      render: (_value, record) => (
        <span className="mono">
          {formatBytes(record.memUsage)} / {formatBytes(record.memLimit)}
        </span>
      )
    },
    {
      title: '网络 IO',
      key: 'network',
      render: (_value, record) => (
        <span className="mono">
          ↓ {formatBytes(record.netRx)}　↑ {formatBytes(record.netTx)}
        </span>
      )
    },
    {
      title: '块 IO',
      key: 'block',
      render: (_value, record) => (
        <span className="mono">
          读 {formatBytes(record.blockRead)}　写 {formatBytes(record.blockWrite)}
        </span>
      )
    }
  ]

  const diskColumns: ColumnsType<DiskUsageItem> = [
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      render: (value: string) => <Text strong>{value || '-'}</Text>
    },
    {
      title: '总占用',
      dataIndex: 'size',
      key: 'size',
      sorter: (a, b) => a.size - b.size,
      render: (value: number) => <span className="mono">{formatBytes(value)}</span>
    },
    {
      title: '可回收量',
      dataIndex: 'reclaimable',
      key: 'reclaimable',
      sorter: (a, b) => a.reclaimable - b.reclaimable,
      render: (value: number) =>
        value > 0 ? (
          <Tag color="orange">{formatBytes(value)}</Tag>
        ) : (
          <span className="muted">0 B</span>
        )
    },
    {
      title: '对象数（活跃/总数）',
      key: 'count',
      render: (_value, record) => (
        <span className="muted">
          {record.active} / {record.total}
        </span>
      )
    }
  ]

  const historyColumns: ColumnsType<OperationRecord> = [
    {
      title: '时间',
      dataIndex: 'time',
      key: 'time',
      render: (value: string) => formatTime(value)
    },
    { title: '操作', dataIndex: 'action', key: 'action' },
    {
      title: '目标',
      dataIndex: 'target',
      key: 'target',
      render: (value: string) => <span className="mono">{value}</span>
    },
    {
      title: '结果',
      dataIndex: 'ok',
      key: 'ok',
      render: (value: boolean) =>
        value ? <Tag color="success">成功</Tag> : <Tag color="error">失败</Tag>
    }
  ]

  const diskChartData = diskUsage.map((item) => ({
    name: item.type,
    size: item.size,
    reclaimable: item.reclaimable
  }))

  const memUsedPercent = wslStats ? percent(wslStats.memUsedMb, wslStats.memTotalMb) : 0
  const diskUsedPercent = wslStats ? percent(wslStats.diskUsedMb, wslStats.diskTotalMb) : 0

  return (
    <div className="page">
      <div className="page-header">
        <h1 className="page-title">总览监控</h1>
        <div className="toolbar">
          <Tag color="processing">每 {intervalSec} 秒自动刷新</Tag>
          <Button icon={<ReloadOutlined />} loading={refreshing} onClick={() => void refreshAll()}>
            刷新
          </Button>
        </div>
      </div>

      <Spin spinning={!systemInfo} tip="加载中…">
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          <Card className="stat-card" size="small" style={{ flex: '1 1 170px' }}>
            <Statistic title="镜像数" value={systemInfo?.images ?? '-'} />
          </Card>
          <Card className="stat-card" size="small" style={{ flex: '1 1 170px' }}>
            <Statistic
              title="容器数（运行中 / 总数）"
              value={
                systemInfo ? `${systemInfo.containersRunning} / ${systemInfo.containers}` : '-'
              }
            />
          </Card>
          <Card className="stat-card" size="small" style={{ flex: '1 1 170px' }}>
            <Statistic title="数据卷数" value={systemInfo?.volumes ?? '-'} />
          </Card>
          <Card className="stat-card" size="small" style={{ flex: '1 1 170px' }}>
            <Statistic title="Docker 引擎版本" value={systemInfo?.serverVersion ?? '-'} />
          </Card>
          <Card className="stat-card" size="small" style={{ flex: '1 1 170px' }}>
            <Statistic
              title="CPU 核数"
              value={systemInfo?.cpus ?? '-'}
              suffix={systemInfo ? '核' : undefined}
            />
            <Text className="muted">内存 {systemInfo ? formatBytes(systemInfo.memory) : '-'}</Text>
          </Card>
        </div>

        <div className="chart-card" style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          <Card
            className="chart-card"
            size="small"
            title="容器 CPU 使用率（%）"
            style={{ flex: '1 1 420px', marginTop: 0 }}
          >
            {renderTrend('cpu')}
          </Card>
          <Card
            className="chart-card"
            size="small"
            title="容器内存使用率（%）"
            style={{ flex: '1 1 420px', marginTop: 0 }}
          >
            {renderTrend('mem')}
          </Card>
        </div>

        <Card
          className="chart-card"
          size="small"
          title="容器资源明细"
          extra={
            <Button size="small" onClick={() => void fetchStats()}>
              手动刷新
            </Button>
          }
        >
          <Table
            rowKey="id"
            columns={containerColumns}
            dataSource={stats}
            size="small"
            pagination={false}
            scroll={{ x: 720 }}
            locale={{ emptyText: '暂无运行中的容器' }}
          />
        </Card>

        <div className="chart-card" style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          <Card
            className="chart-card"
            size="small"
            title="磁盘占用"
            style={{ flex: '1 1 480px', marginTop: 0 }}
          >
            <Table
              rowKey="type"
              columns={diskColumns}
              dataSource={diskUsage}
              size="small"
              pagination={false}
              scroll={{ x: 480 }}
              locale={{ emptyText: '暂无磁盘占用数据' }}
            />
            {diskChartData.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={diskChartData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tickFormatter={(value) => formatBytes(Number(value))} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(value) => formatBytes(Number(value))} />
                    <Legend />
                    <Bar dataKey="size" name="总占用" fill="#1677ff" />
                    <Bar dataKey="reclaimable" name="可回收" fill="#fa8c16" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>

          <div style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <Card className="chart-card" size="small" title="WSL 概况" style={{ marginTop: 0 }}>
              <Space direction="vertical" style={{ width: '100%' }} size={12}>
                <div>
                  <Text className="muted">发行版</Text>
                  <div className="mono">{settings?.distro || '-'}</div>
                </div>
                {wslStats ? (
                  <>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <Text>内存使用率</Text>
                        <Text className="muted">
                          {wslStats.memUsedMb} / {wslStats.memTotalMb} MB（{memUsedPercent}%）
                        </Text>
                      </div>
                      <Progress percent={memUsedPercent} size="small" />
                    </div>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <Text>磁盘使用率</Text>
                        <Text className="muted">
                          {wslStats.diskUsedMb} / {wslStats.diskTotalMb} MB（{diskUsedPercent}%）
                        </Text>
                      </div>
                      <Progress percent={diskUsedPercent} size="small" />
                    </div>
                  </>
                ) : (
                  <Alert
                    type="warning"
                    showIcon
                    message="暂无 WSL 资源数据"
                    description="发行版可能尚未启动"
                  />
                )}
                <Button block onClick={() => onNavigate('wsl')}>
                  前往 WSL 联动
                </Button>
              </Space>
            </Card>

            <Card className="chart-card" size="small" title="最近操作" style={{ marginTop: 0 }}>
              <Table
                rowKey="id"
                columns={historyColumns}
                dataSource={history}
                size="small"
                pagination={false}
                locale={{ emptyText: '暂无操作记录' }}
              />
              <Button block style={{ marginTop: 12 }} onClick={() => onNavigate('history')}>
                查看全部历史
              </Button>
            </Card>
          </div>
        </div>
      </Spin>
    </div>
  )
}
