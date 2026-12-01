import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, App as AntApp, Button, Card, Empty, Input, Select, Space, Statistic, Table, Tag, Typography } from 'antd'
import type { TableColumnsType } from 'antd'
import { ReloadOutlined, ClusterOutlined } from '@ant-design/icons'
import { errorMessage, formatBytes, unwrap } from '../lib'
import { tr } from '../i18n'
import type { DockerContainer, DockerContext, DockerImage, FleetResource, WslDistro } from '../../shared/types'

const { Text } = Typography

type FleetTab = 'containers' | 'images' | 'wsl'

export default function FleetPage(): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [contexts, setContexts] = useState<DockerContext[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [tab, setTab] = useState<FleetTab>('containers')
  const [containers, setContainers] = useState<FleetResource<DockerContainer>[]>([])
  const [images, setImages] = useState<FleetResource<DockerImage>[]>([])
  const [distros, setDistros] = useState<WslDistro[]>([])
  const [loading, setLoading] = useState(false)
  const [keyword, setKeyword] = useState('')

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const ctx = await unwrap(window.api.listContexts())
      setContexts(ctx)
      const ids = selected.length > 0 ? selected : ctx.filter((item) => item.fleetEnabled).map((item) => item.id)
      const [cs, im, ws] = await Promise.all([
        unwrap(window.api.listFleetContainers(ids)),
        unwrap(window.api.listFleetImages(ids)),
        unwrap(window.api.listFleetWsl())
      ])
      setContainers(cs)
      setImages(im)
      setDistros(ws)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [message, selected])

  useEffect(() => { void load() }, [load])

  const filteredContainers = useMemo(() => containers.filter((row) => {
    if (!keyword.trim()) return true
    const k = keyword.trim().toLowerCase()
    return `${row.contextName} ${row.item.name} ${row.item.image}`.toLowerCase().includes(k)
  }), [containers, keyword])

  const filteredImages = useMemo(() => images.filter((row) => {
    if (!keyword.trim()) return true
    const k = keyword.trim().toLowerCase()
    return `${row.contextName} ${row.item.repository}:${row.item.tag}`.toLowerCase().includes(k)
  }), [images, keyword])

  const options = contexts.map((item) => ({ label: item.name, value: item.id }))

  const contextTag = (id: string, name: string): React.ReactNode => (
    <Tag color="blue" style={{ margin: 0 }}>{name}</Tag>
  )

  const containerColumns: TableColumnsType<FleetResource<DockerContainer>> = [
    { title: tr('环境'), dataIndex: 'contextName', key: 'contextName', width: 140, render: (name: string, row) => contextTag(row.contextId, name) },
    { title: tr('容器名'), key: 'name', width: 180, render: (_, row) => <Text strong>{row.item.name}</Text>, sorter: (a, b) => a.item.name.localeCompare(b.item.name) },
    { title: tr('镜像'), key: 'image', ellipsis: true, render: (_, row) => row.item.image },
    { title: tr('状态'), key: 'status', width: 130, render: (_, row) => <Tag color={row.item.state === 'running' ? 'success' : 'default'}>{row.item.status}</Tag> },
    { title: tr('端口'), key: 'ports', width: 180, ellipsis: true, render: (_, row) => row.item.ports },
    { title: tr('备注'), key: 'error', ellipsis: true, render: (_, row) => row.error ? <Text type="danger">{row.error}</Text> : '-' }
  ]

  const imageColumns: TableColumnsType<FleetResource<DockerImage>> = [
    { title: tr('环境'), dataIndex: 'contextName', key: 'contextName', width: 140, render: (name: string, row) => contextTag(row.contextId, name) },
    { title: tr('仓库'), key: 'repository', ellipsis: true, render: (_, row) => row.item.repository },
    { title: tr('标签'), key: 'tag', width: 120, render: (_, row) => row.item.tag },
    { title: tr('大小'), key: 'size', width: 110, render: (_, row) => formatBytes(row.item.sizeBytes) },
    { title: tr('容器数'), key: 'containers', width: 90, render: (_, row) => row.item.containers },
    { title: tr('备注'), key: 'error', ellipsis: true, render: (_, row) => row.error ? <Text type="danger">{row.error}</Text> : '-' }
  ]

  const wslColumns: TableColumnsType<WslDistro> = [
    { title: tr('发行版'), dataIndex: 'name', key: 'name', render: (value: string) => <Text strong>{value}</Text> },
    { title: tr('状态'), dataIndex: 'state', key: 'state', render: (value: string) => <Tag color={value === 'Running' ? 'success' : 'default'}>{value}</Tag> },
    { title: 'WSL', dataIndex: 'version', key: 'version', width: 90, render: (value: string) => `v${value}` },
    { title: tr('默认'), key: 'isDefault', width: 80, render: (_, row) => row.isDefault ? <Tag color="blue">{tr('是')}</Tag> : '-' }
  ]

  const errorCount = containers.filter((row) => row.error).length + images.filter((row) => row.error).length

  return (
    <div>
      <Card size="small" title={tr('统一管理')} extra={
        <Space>
          <Select
            mode="multiple"
            allowClear
            size="small"
            style={{ minWidth: 220 }}
            placeholder={tr('全部已启用环境')}
            value={selected}
            options={options}
            onChange={(value) => setSelected(value as string[])}
          />
          <Input.Search size="small" allowClear style={{ width: 180 }} placeholder={tr('搜索名称 / 镜像')} value={keyword} onChange={(e) => setKeyword(e.target.value)} />
          <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>{tr('刷新')}</Button>
        </Space>
      }>
        <Alert
          type="info"
          showIcon
          message={tr('跨发行版与远程环境统一管理')}
          description={tr('同时查看多个 WSL 发行版、TCP 引擎与 SSH 主机上的容器和镜像。在「设置 → 连接上下文」中勾选需要纳入的环境；某些环境不可达时会显示错误，不影响其他环境。')}
          style={{ marginBottom: 12 }}
        />
        <Space size={24} style={{ marginBottom: 12 }}>
          <Statistic title={tr('上下文')} value={contexts.length} prefix={<ClusterOutlined />} valueStyle={{ fontSize: 20 }} />
          <Statistic title={tr('容器总数')} value={filteredContainers.length} valueStyle={{ fontSize: 20 }} />
          <Statistic title={tr('镜像总数')} value={filteredImages.length} valueStyle={{ fontSize: 20 }} />
          <Statistic title={tr('WSL 发行版')} value={distros.length} valueStyle={{ fontSize: 20 }} />
          {errorCount > 0 && <Statistic title={tr('不可达')} value={errorCount} valueStyle={{ fontSize: 20, color: '#ff4d4f' }} />}
        </Space>
      </Card>

      <Card size="small" style={{ marginTop: 16 }} tabList={[
        { key: 'containers', label: tr('容器') },
        { key: 'images', label: tr('镜像') },
        { key: 'wsl', label: 'WSL' }
      ]} activeTabKey={tab} onTabChange={(key) => setTab(key as FleetTab)}>
        {tab === 'containers' && (
          <Table<FleetResource<DockerContainer>> rowKey={(row) => `${row.contextId}:${row.item.id}:${row.item.name}`} size="small" loading={loading} columns={containerColumns} dataSource={filteredContainers} pagination={{ pageSize: 20, showSizeChanger: true }} scroll={{ x: 900 }} locale={{ emptyText: <Empty description={tr('暂无容器')} /> }} />
        )}
        {tab === 'images' && (
          <Table<FleetResource<DockerImage>> rowKey={(row) => `${row.contextId}:${row.item.id}:${row.item.tag}`} size="small" loading={loading} columns={imageColumns} dataSource={filteredImages} pagination={{ pageSize: 20, showSizeChanger: true }} scroll={{ x: 800 }} locale={{ emptyText: <Empty description={tr('暂无镜像')} /> }} />
        )}
        {tab === 'wsl' && (
          <Table<WslDistro> rowKey="name" size="small" loading={loading} columns={wslColumns} dataSource={distros} pagination={false} locale={{ emptyText: <Empty description={tr('暂无 WSL 发行版')} /> }} />
        )}
      </Card>
    </div>
  )
}
