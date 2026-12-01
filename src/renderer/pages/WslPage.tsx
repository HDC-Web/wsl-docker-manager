import { useCallback, useEffect, useRef, useState } from 'react'
import type * as React from 'react'
import {
  App as AntApp,
  Alert,
  Button,
  Card,
  Input,
  Modal,
  Progress,
  Space,
  Spin,
  Statistic,
  Tag,
  Typography
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { ReloadOutlined } from '@ant-design/icons'
import type { WslDistro, WslStats } from '../../shared/types'
import { confirmDanger, errorMessage, unwrap } from '../lib'
import ListTable from '../components/ListTable'

const { Text } = Typography

function percent(used: number, total: number): number {
  return total > 0 ? Math.round((used / total) * 100) : 0
}

function configValue(text: string, key: string): string {
  const matched = text.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+)$`, 'im'))
  return matched ? matched[1].trim() : ''
}

export default function WslPage(): React.JSX.Element {
  const { message } = AntApp.useApp()
  const mountedRef = useRef(true)

  const [distros, setDistros] = useState<WslDistro[]>([])
  const [loading, setLoading] = useState(false)
  const [busyName, setBusyName] = useState<string | null>(null)
  const [config, setConfig] = useState('')
  const [configLoading, setConfigLoading] = useState(false)
  const [savingConfig, setSavingConfig] = useState(false)
  const [structMemory, setStructMemory] = useState('')
  const [structCpus, setStructCpus] = useState('')
  const [structSwap, setStructSwap] = useState('')
  const [migrateOpen, setMigrateOpen] = useState(false)
  const [migrateSource, setMigrateSource] = useState('')
  const [migrateName, setMigrateName] = useState('')
  const [detailOpen, setDetailOpen] = useState(false)
  const [detailName, setDetailName] = useState('')
  const [detailStats, setDetailStats] = useState<WslStats | null>(null)

  const loadDistros = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const list = await unwrap(window.api.listWsl())
      if (mountedRef.current) setDistros(list)
    } catch (error) {
      if (mountedRef.current) message.error(errorMessage(error))
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [message])

  const loadConfig = useCallback(async (): Promise<void> => {
    setConfigLoading(true)
    try {
      const content = await unwrap(window.api.readWslConfig())
      if (mountedRef.current) {
        setConfig(content ?? '')
        setStructMemory(configValue(content ?? '', 'memory'))
        setStructCpus(configValue(content ?? '', 'processors'))
        setStructSwap(configValue(content ?? '', 'swap'))
      }
    } catch (error) {
      if (mountedRef.current) message.error(errorMessage(error))
    } finally {
      if (mountedRef.current) setConfigLoading(false)
    }
  }, [message])

  useEffect(() => {
    mountedRef.current = true
    void loadDistros()
    void loadConfig()
    return () => {
      mountedRef.current = false
    }
  }, [loadDistros, loadConfig])

  const runStateChange = async (distro: WslDistro, start: boolean): Promise<void> => {
    setBusyName(distro.name)
    try {
      await unwrap(window.api.setWslState(distro.name, start))
      if (!mountedRef.current) return
      message.success(`${distro.name} 已${start ? '启动' : '停止'}`)
      await loadDistros()
    } catch (error) {
      if (mountedRef.current) message.error(errorMessage(error))
    } finally {
      if (mountedRef.current) setBusyName(null)
    }
  }

  const handleState = (distro: WslDistro, start: boolean): void => {
    if (start) {
      void runStateChange(distro, true)
      return
    }
    confirmDanger(
      '停止 WSL 发行版',
      `确定要停止 ${distro.name} 吗？其中正在运行的程序将被终止。`,
      () => runStateChange(distro, false)
    )
  }

  const showDetail = (name: string): void => {
    setDetailName(name)
    setDetailStats(null)
    setDetailOpen(true)
    void (async () => {
      try {
        const data = await unwrap(window.api.getWslStats(name))
        if (mountedRef.current) setDetailStats(data)
      } catch (error) {
        if (mountedRef.current) message.error(errorMessage(error))
      }
    })()
  }

  const saveConfig = (): void => {
    confirmDanger(
      '保存 .wslconfig',
      '将覆盖用户目录下的 .wslconfig（自动备份为 .wslconfig.bak）。修改需执行 wsl --shutdown 后才会生效，确认继续？',
      async () => {
        setSavingConfig(true)
        try {
          await unwrap(window.api.writeWslConfig(config))
          if (mountedRef.current) message.success('.wslconfig 已保存，已创建 .bak 备份')
        } catch (error) {
          if (mountedRef.current) message.error(errorMessage(error))
        } finally {
          if (mountedRef.current) setSavingConfig(false)
        }
      }
    )
  }

  const applyStructConfig = (): void => {
    const kept: string[] = []
    let inWsl2 = false
    for (const line of config.split(/\r?\n/)) {
      if (/^\s*\[wsl2\]/i.test(line)) {
        inWsl2 = true
        continue
      }
      if (/^\s*\[/.test(line)) inWsl2 = false
      if (!inWsl2) kept.push(line)
    }
    while (kept.length && !kept[kept.length - 1].trim()) kept.pop()
    const section = [
      '[wsl2]',
      structMemory.trim() ? `memory=${structMemory.trim()}` : '',
      structCpus.trim() ? `processors=${structCpus.trim()}` : '',
      structSwap.trim() ? `swap=${structSwap.trim()}` : ''
    ].filter(Boolean)
    setConfig([...kept, '', ...section].join('\n').trim())
    message.success('已生成配置，请点击“保存”写入 .wslconfig')
  }

  const compactVhd = (distro: WslDistro): void => {
    confirmDanger(
      '压缩 WSL 虚拟磁盘',
      `将关闭所有 WSL 发行版并压缩 ${distro.name} 的 ext4.vhdx，期间请勿使用 WSL。确认继续？`,
      async () => {
        setBusyName(distro.name)
        try {
          const vhd = await unwrap(window.api.compactWslVhd(distro.name))
          if (mountedRef.current) message.success(`压缩完成：${vhd}`)
          await loadDistros()
        } catch (error) {
          if (mountedRef.current) message.error(errorMessage(error))
        } finally {
          if (mountedRef.current) setBusyName(null)
        }
      }
    )
  }

  const backupDistro = async (distro: WslDistro): Promise<void> => {
    setBusyName(distro.name)
    try {
      const filePath = await unwrap(window.api.chooseSaveFile(`${distro.name}.tar`))
      await unwrap(window.api.backupWslDistro(distro.name, filePath))
      if (mountedRef.current) message.success(`已备份到 ${filePath}`)
    } catch (error) {
      if (mountedRef.current) message.error(errorMessage(error))
    } finally {
      if (mountedRef.current) setBusyName(null)
    }
  }

  const openMigrate = (distro: WslDistro): void => {
    setMigrateSource(distro.name)
    setMigrateName(`${distro.name}-copy`)
    setMigrateOpen(true)
  }

  const runMigrate = async (): Promise<void> => {
    const target = migrateName.trim()
    if (!target) {
      message.warning('请输入新发行版名称')
      return
    }
    setBusyName(migrateSource)
    try {
      const tarPath = await unwrap(window.api.chooseOpenFile())
      const installDir = await unwrap(window.api.chooseWslInstallDirectory())
      await unwrap(window.api.restoreWslDistro(target, installDir, tarPath))
      setMigrateOpen(false)
      if (mountedRef.current) message.success(`已迁移为 ${target}`)
      await loadDistros()
    } catch (error) {
      if (mountedRef.current) message.error(errorMessage(error))
    } finally {
      if (mountedRef.current) setBusyName(null)
    }
  }

  const handleRefresh = (): void => {
    void loadDistros()
    void loadConfig()
    message.success('已刷新')
  }

  const columns: ColumnsType<WslDistro> = [
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      render: (value: string) => <span className="mono">{value}</span>
    },
    {
      title: '状态',
      dataIndex: 'state',
      key: 'state',
      render: (value: string) =>
        value === 'Running' ? (
          <Tag color="success">运行中</Tag>
        ) : (
          <Tag color="default">已停止</Tag>
        )
    },
    {
      title: 'WSL 版本',
      dataIndex: 'version',
      key: 'version',
      render: (value: string) => value || '-'
    },
    {
      title: '默认发行版',
      dataIndex: 'isDefault',
      key: 'isDefault',
      render: (value: boolean) => (value ? <Tag color="blue">默认</Tag> : <span className="muted">-</span>)
    },
    {
      title: '操作',
      key: 'action',
      render: (_value, record) => {
        const running = record.state === 'Running'
        return (
          <Space size={4} wrap>
            <Button
              size="small"
              type={running ? 'default' : 'primary'}
              loading={busyName === record.name}
              onClick={() => handleState(record, !running)}
            >
              {running ? '停止' : '启动'}
            </Button>
            <Button size="small" onClick={() => showDetail(record.name)}>
              资源详情
            </Button>
            <Button size="small" loading={busyName === record.name} onClick={() => compactVhd(record)}>
              压缩磁盘
            </Button>
            <Button size="small" loading={busyName === record.name} onClick={() => void backupDistro(record)}>
              备份
            </Button>
            <Button size="small" onClick={() => openMigrate(record)}>
              迁移
            </Button>
          </Space>
        )
      }
    }
  ]

  const detailMemPercent = detailStats ? percent(detailStats.memUsedMb, detailStats.memTotalMb) : 0
  const detailDiskPercent = detailStats ? percent(detailStats.diskUsedMb, detailStats.diskTotalMb) : 0

  return (
    <div className="page">
      <div className="page-header">
        <h1 className="page-title">WSL 联动</h1>
        <div className="toolbar">
          <Button icon={<ReloadOutlined />} loading={loading} onClick={handleRefresh}>
            刷新
          </Button>
        </div>
      </div>

      <Card
        size="small"
        title="WSL 发行版"
        extra={<Text className="muted">共 {distros.length} 个发行版</Text>}
      >
        <ListTable<WslDistro>
          rowKey="name"
          columns={columns}
          dataSource={distros}
          loading={loading}
          size="small"
          pagination={false}
          locale={{ emptyText: '未检测到 WSL 发行版' }}
        />
      </Card>

      <Card
        className="chart-card"
        size="small"
        title=".wslconfig 编辑器"
        extra={
          <Space>
            <Button size="small" loading={configLoading} onClick={() => void loadConfig()}>
              重新读取
            </Button>
            <Button size="small" type="primary" loading={savingConfig} onClick={saveConfig}>
              保存
            </Button>
          </Space>
        }
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Alert
            type="warning"
            showIcon
            message="修改 .wslconfig 后需执行 wsl --shutdown 才会生效"
          />
          <Text className="muted">
            文件路径：<span className="mono">%USERPROFILE%\.wslconfig</span>
          </Text>
          <Space wrap size={8}>
            <Input
              className="mono"
              style={{ width: 150 }}
              value={structMemory}
              onChange={(event) => setStructMemory(event.target.value)}
              placeholder="memory=8GB"
            />
            <Input
              className="mono"
              style={{ width: 130 }}
              value={structCpus}
              onChange={(event) => setStructCpus(event.target.value)}
              placeholder="processors=4"
            />
            <Input
              className="mono"
              style={{ width: 130 }}
              value={structSwap}
              onChange={(event) => setStructSwap(event.target.value)}
              placeholder="swap=2GB"
            />
            <Button size="small" onClick={applyStructConfig}>
              生成配置
            </Button>
          </Space>
          <Spin spinning={configLoading}>
            <Input.TextArea
              className="mono"
              value={config}
              onChange={(event) => setConfig(event.target.value)}
              rows={12}
              spellCheck={false}
              placeholder="[wsl2]\nmemory=8GB"
            />
          </Spin>
        </Space>
      </Card>

      <Modal
        title="迁移 WSL 发行版"
        open={migrateOpen}
        okText="下一步"
        cancelText="取消"
        onOk={() => void runMigrate()}
        onCancel={() => setMigrateOpen(false)}
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Text className="muted">源发行版：<span className="mono">{migrateSource}</span></Text>
          <Input
            value={migrateName}
            onChange={(event) => setMigrateName(event.target.value)}
            placeholder="新发行版名称"
          />
          <Text type="secondary">
            点击“下一步”后依次选择 tar 备份文件与安装目录；迁移使用 wsl --import，原发行版不会被删除。
          </Text>
        </Space>
      </Modal>

      <Modal
        title={`${detailName} 资源详情`}
        open={detailOpen}
        onCancel={() => setDetailOpen(false)}
        footer={[
          <Button key="close" onClick={() => setDetailOpen(false)}>
            关闭
          </Button>
        ]}
        destroyOnClose
      >
        <Spin spinning={!detailStats} tip="采集中…">
          <Space direction="vertical" style={{ width: '100%' }} size={20}>
            <div>
              <Text strong>内存</Text>
              <Progress percent={detailMemPercent} />
              <div className="muted mono">
                总量 {detailStats?.memTotalMb ?? 0} MB / 已用 {detailStats?.memUsedMb ?? 0} MB（
                {detailMemPercent}%）
              </div>
            </div>
            <div>
              <Text strong>磁盘</Text>
              <Progress percent={detailDiskPercent} />
              <div className="muted mono">
                总量 {detailStats?.diskTotalMb ?? 0} MB / 已用 {detailStats?.diskUsedMb ?? 0} MB（
                {detailDiskPercent}%）
              </div>
            </div>
            <Statistic title="CPU 负载" value={detailStats?.cpuLoad ?? 0} precision={2} />
          </Space>
        </Spin>
      </Modal>
    </div>
  )
}
