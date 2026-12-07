import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert, App as AntApp, Button, Card, Checkbox, Input, Modal, Progress, Space, Table, Tag, Tooltip, Typography
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  ArrowUpOutlined, CloudDownloadOutlined, CloudUploadOutlined, DeleteOutlined,
  FolderAddOutlined, FolderOpenOutlined, HomeOutlined, ReloadOutlined
} from '@ant-design/icons'
import { errorMessage, newJobId, unwrap } from '../lib'
import { tr } from '../i18n'
import { joinWslPath, normalizeWslPath, type WslFileEntry } from '../../shared/wslFiles'

const { Text, Paragraph } = Typography

type TransferState = { running: boolean; percent: number; label: string }

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '-'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

function formatTime(iso: string): string {
  if (!iso) return '-'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString()
}

function iconFor(entry: WslFileEntry): React.ReactNode {
  if (entry.type === 'dir') return <FolderOpenOutlined style={{ color: '#faad14' }} />
  if (entry.type === 'link') return <Tag color="blue" style={{ margin: 0 }}>LINK</Tag>
  return <Text code style={{ fontSize: 12 }}>FILE</Text>
}

export default function WslFiles(): React.JSX.Element {
  const { message, modal } = AntApp.useApp()
  const [distro, setDistro] = useState('')
  const [homePath, setHomePath] = useState('/home')
  const [current, setCurrent] = useState('/home')
  const [pathInput, setPathInput] = useState('/home')
  const [entries, setEntries] = useState<WslFileEntry[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [homeLoading, setHomeLoading] = useState(true)
  const [transfer, setTransfer] = useState<TransferState>({ running: false, percent: 0, label: '' })
  const [newFolderOpen, setNewFolderOpen] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')

  const resolvedDistro = distro || 'Ubuntu-24.04'

  const loadHome = useCallback(async (): Promise<void> => {
    setHomeLoading(true)
    try {
      const settings = await unwrap(window.api.getSettings())
      const name = String(settings.distro ?? '').trim() || 'Ubuntu-24.04'
      setDistro(name)
      const home = await unwrap(window.api.getWslHome(name))
      setHomePath(home)
      setCurrent(home)
      setPathInput(home)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setHomeLoading(false)
    }
  }, [message])

  const loadEntries = useCallback(async (dir?: string): Promise<void> => {
    setLoading(true)
    try {
      const target = normalizeWslPath(dir ?? current)
      const list = await unwrap(window.api.listWslFiles(resolvedDistro, target))
      setEntries(list)
      setCurrent(target)
      setPathInput(target)
      setSelected([])
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [current, resolvedDistro, message])

  useEffect(() => {
    void loadHome()
  }, [loadHome])

  useEffect(() => {
    if (homeLoading) return
    void loadEntries(current)
    // 仅在初始 home 就绪后触发一次，后续导航由操作函数显式调用
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homeLoading])

  const navigate = (dir: string): void => {
    void loadEntries(dir)
  }

  const goUp = (): void => {
    const parent = current.replace(/\/$/, '').split('/').slice(0, -1).join('/') || '/'
    navigate(parent)
  }

  const handleUpload = async (): Promise<void> => {
    try {
      const sources = await unwrap(window.api.chooseLocalPath('files'))
      setTransfer({ running: true, percent: 30, label: tr('正在复制到 WSL…') })
      await unwrap(window.api.uploadWslFiles(resolvedDistro, sources, current))
      setTransfer({ running: true, percent: 100, label: tr('上传完成') })
      message.success(tr('已上传') + ` ${sources.length} ` + tr('项'))
      await loadEntries(current)
    } catch (error) {
      const text = errorMessage(error)
      if (!/未选择路径/.test(text)) message.error(text)
    } finally {
      setTransfer({ running: false, percent: 0, label: '' })
    }
  }

  const handleDownload = async (): Promise<void> => {
    if (selected.length === 0) {
      message.warning(tr('请先勾选要下载的文件'))
      return
    }
    try {
      const targets = await unwrap(window.api.chooseLocalPath('directory'))
      setTransfer({ running: true, percent: 30, label: tr('正在复制到 Windows…') })
      await unwrap(window.api.downloadWslFiles(resolvedDistro, selected, targets[0]))
      setTransfer({ running: true, percent: 100, label: tr('下载完成') })
      message.success(tr('已下载') + ` ${selected.length} ` + tr('项'))
      await loadEntries(current)
    } catch (error) {
      const text = errorMessage(error)
      if (!/未选择路径/.test(text)) message.error(text)
    } finally {
      setTransfer({ running: false, percent: 0, label: '' })
    }
  }

  const handleDelete = (): void => {
    if (selected.length === 0) {
      message.warning(tr('请先勾选要删除的文件'))
      return
    }
    modal.confirm({
      title: tr('确认删除'),
      content: tr('将删除选中的 {count} 项，此操作不可恢复。').replace('{count}', String(selected.length)),
      okText: tr('删除'),
      okButtonProps: { danger: true },
      cancelText: tr('取消'),
      onOk: async () => {
        try {
          const count = await unwrap(window.api.deleteWslFiles(resolvedDistro, selected))
          message.success(tr('已删除') + ` ${count} ` + tr('项'))
          await loadEntries(current)
        } catch (error) {
          message.error(errorMessage(error))
        }
      }
    })
  }

  const handleCreateFolder = async (): Promise<void> => {
    try {
      const created = await unwrap(window.api.createWslDirectory(resolvedDistro, current, newFolderName))
      setNewFolderOpen(false)
      setNewFolderName('')
      message.success(tr('已创建目录'))
      await loadEntries(created)
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const columns = useMemo<ColumnsType<WslFileEntry>>(() => [
    {
      title: tr('名称'),
      dataIndex: 'name',
      key: 'name',
      render: (name: string, entry) => (
        <Space size={6}>
          {iconFor(entry)}
          {entry.type === 'dir' ? (
            <Button type="link" size="small" style={{ padding: 0 }} onClick={() => navigate(entry.path)}>{name}</Button>
          ) : (
            <Text>{name}</Text>
          )}
        </Space>
      )
    },
    { title: tr('类型'), dataIndex: 'type', key: 'type', width: 90, render: (value: string) => (
      <Tag color={value === 'dir' ? 'gold' : value === 'link' ? 'blue' : 'default'}>
        {value === 'dir' ? tr('目录') : value === 'link' ? tr('链接') : tr('文件')}
      </Tag>
    ) },
    { title: tr('大小'), dataIndex: 'size', key: 'size', width: 110, render: (value: number) => formatSize(value) },
    { title: tr('修改时间'), dataIndex: 'mtime', key: 'mtime', width: 180, render: (value: string) => formatTime(value) },
    { title: tr('权限'), dataIndex: 'mode', key: 'mode', width: 120, render: (value: string) => <Text code style={{ fontSize: 11 }}>{value}</Text> }
  ], [tr])

  const breadcrumbs = useMemo(() => {
    const parts = current.split('/').filter(Boolean)
    return [{ name: '/', path: '/' }, ...parts.map((part, index) => ({
      name: part,
      path: `/${parts.slice(0, index + 1).join('/')}`
    }))]
  }, [current])

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Alert type="info" showIcon
        message={tr('直接管理 WSL 发行版中的文件')}
        description={tr('当前连接：{distro}。上传与下载通过 wslpath 做路径转换，二进制文件按原始字节复制，不经过文本编码。').replace('{distro}', resolvedDistro) + ' ' + tr('上传仅选择文件；目标目录需可写，建议切换到主目录（~）。')}
      />
      <Card size="small" title={tr('文件管理')} extra={<Button icon={<ReloadOutlined />} onClick={() => void loadEntries()}>{tr('刷新')}</Button>}>
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Space wrap>
            <Button icon={<HomeOutlined />} onClick={() => navigate(homePath)}>{tr('主目录')}</Button>
            <Button icon={<ArrowUpOutlined />} onClick={goUp}>{tr('上一级')}</Button>
            <Button icon={<FolderAddOutlined />} onClick={() => setNewFolderOpen(true)}>{tr('新建目录')}</Button>
            <Button type="primary" icon={<CloudUploadOutlined />} loading={transfer.running} onClick={() => void handleUpload()}>{tr('上传')}</Button>
            <Button icon={<CloudDownloadOutlined />} loading={transfer.running} disabled={selected.length === 0} onClick={() => void handleDownload()}>{tr('下载')}</Button>
            <Button danger icon={<DeleteOutlined />} disabled={selected.length === 0} onClick={handleDelete}>{tr('删除')}</Button>
          </Space>

          <Space.Compact style={{ width: '100%' }}>
            <Input
              value={pathInput}
              onChange={(event) => setPathInput(event.target.value)}
              onPressEnter={() => navigate(pathInput)}
              placeholder={tr('输入 WSL 绝对路径，例如 /home/dev')}
            />
            <Button onClick={() => navigate(pathInput)}>{tr('跳转')}</Button>
          </Space.Compact>

          <Space size={4} wrap style={{ color: 'var(--app-text-secondary)' }}>
            {breadcrumbs.map((crumb, index) => (
              <span key={crumb.path}>
                {index > 0 && <span style={{ margin: '0 4px' }}>/</span>}
                <Button type="link" size="small" style={{ padding: 0, height: 'auto' }} onClick={() => navigate(crumb.path)}>{crumb.name}</Button>
              </span>
            ))}
          </Space>

          {transfer.running && (
            <Progress percent={transfer.percent} size="small" status={transfer.percent >= 100 ? 'success' : 'active'} format={() => transfer.label} />
          )}

          <Table<WslFileEntry>
            rowKey="path"
            size="small"
            loading={loading}
            dataSource={entries}
            columns={columns}
            pagination={{ pageSize: 20, showSizeChanger: true, showTotal: (total) => tr('共 {count} 项').replace('{count}', String(total)) }}
            rowSelection={{
              selectedRowKeys: selected,
              onChange: (keys) => setSelected(keys.map(String))
            }}
            locale={{ emptyText: tr('目录为空或无法读取') }}
            scroll={{ x: 720 }}
          />

          <Paragraph type="secondary" style={{ margin: 0, fontSize: 12 }}>
            {tr('提示：点击目录名进入，勾选后可批量下载或删除。删除操作不可恢复，请谨慎选择。')}
          </Paragraph>
        </Space>
      </Card>

      <Modal title={tr('新建目录')} open={newFolderOpen} onCancel={() => setNewFolderOpen(false)}
        onOk={() => void handleCreateFolder()} okText={tr('创建')} cancelText={tr('取消')}>
        <Input value={newFolderName} onChange={(event) => setNewFolderName(event.target.value)}
          placeholder={tr('目录名称')} onPressEnter={() => void handleCreateFolder()} />
      </Modal>
    </Space>
  )
}
