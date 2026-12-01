import { useCallback, useEffect, useState } from 'react'
import {
  App as AntApp,
  Button,
  Drawer,
  Form,
  Input,
  Modal,
  Space,
  Tag,
  Typography
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { DockerVolume } from '../../shared/types'
import { confirmDanger, errorMessage, formatBytes, formatTime, unwrap } from '../lib'
import ListTable from '../components/ListTable'
import { useDockerRefresh } from '../useDockerRefresh'

const { Text, Paragraph } = Typography

interface VolumeFormValues {
  name?: string
  driver: string
}

function prettyJson(raw: string): string {
  if (!raw) return ''
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

export default function VolumesPage(): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [volumes, setVolumes] = useState<DockerVolume[]>([])
  const [loading, setLoading] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [pruning, setPruning] = useState(false)
  const [pruneOpen, setPruneOpen] = useState(false)
  const [pruneResult, setPruneResult] = useState('')
  const [detailOpen, setDetailOpen] = useState(false)
  const [detailTitle, setDetailTitle] = useState('')
  const [detailJson, setDetailJson] = useState('')
  const [form] = Form.useForm<VolumeFormValues>()

  const loadVolumes = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const data = await unwrap(window.api.listVolumes())
      setVolumes(data)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => {
    void loadVolumes()
  }, [loadVolumes])

  useDockerRefresh(() => void loadVolumes(), ['volumes'])

  const handleCreate = async (): Promise<void> => {
    let values: VolumeFormValues
    try {
      values = await form.validateFields()
    } catch {
      return
    }
    setCreating(true)
    try {
      const name = (values.name ?? '').trim()
      await unwrap(window.api.createVolume(name, values.driver))
      message.success(name ? `数据卷 ${name} 创建成功` : '匿名数据卷创建成功')
      setCreateOpen(false)
      form.resetFields()
      await loadVolumes()
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setCreating(false)
    }
  }

  const handlePrune = (): void => {
    confirmDanger('清理未使用数据卷', '确认清理所有未被容器使用的数据卷？此操作不可恢复。', async () => {
      setPruning(true)
      try {
        const result = await unwrap(window.api.pruneVolumes())
        setPruneResult(result || '未回收任何数据卷')
        setPruneOpen(true)
        message.success('未使用数据卷清理完成')
        await loadVolumes()
      } catch (error) {
        message.error(errorMessage(error))
      } finally {
        setPruning(false)
      }
    })
  }

  const handleDetail = async (volume: DockerVolume): Promise<void> => {
    setDetailTitle(volume.name)
    setDetailJson('')
    setDetailOpen(true)
    try {
      const raw = await unwrap(window.api.inspectVolume(volume.name))
      setDetailJson(prettyJson(raw))
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const handleRemove = (volume: DockerVolume): void => {
    confirmDanger('删除数据卷', `确认删除数据卷「${volume.name}」？其中数据将永久丢失。`, async () => {
      try {
        await unwrap(window.api.removeVolume(volume.name))
        message.success(`数据卷 ${volume.name} 已删除`)
        await loadVolumes()
      } catch (error) {
        message.error(errorMessage(error))
      }
    })
  }

  const columns: ColumnsType<DockerVolume> = [
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      render: (value: string) => <Text strong className="mono">{value}</Text>
    },
    {
      title: '驱动',
      dataIndex: 'driver',
      key: 'driver',
      render: (value: string) => <Tag>{value}</Tag>
    },
    {
      title: '挂载点',
      dataIndex: 'mountpoint',
      key: 'mountpoint',
      ellipsis: true,
      render: (value: string) => <Text className="mono" title={value}>{value}</Text>
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      render: (value: string) => formatTime(value)
    },
    {
      title: '大小',
      dataIndex: 'sizeBytes',
      key: 'sizeBytes',
      width: 100,
      render: (value: number) => formatBytes(value)
    },
    {
      title: '操作',
      key: 'action',
      width: 160,
      render: (_, record) => (
        <Space size="small">
          <Button type="link" size="small" onClick={() => void handleDetail(record)}>
            详情
          </Button>
          <Button type="link" size="small" danger onClick={() => handleRemove(record)}>
            删除
          </Button>
        </Space>
      )
    }
  ]

  return (
    <div className="page page-fill">
      <div className="page-header">
        <h2 className="page-title">数据卷</h2>
        <div className="toolbar">
          <Button onClick={() => void loadVolumes()}>刷新</Button>
          <Button danger loading={pruning} onClick={handlePrune}>
            清理未使用数据卷
          </Button>
          <Button type="primary" onClick={() => setCreateOpen(true)}>
            创建数据卷
          </Button>
        </div>
      </div>

      <ListTable<DockerVolume>
        rowKey="name"
        columns={columns}
        dataSource={volumes}
        loading={loading}
        pagination={{ pageSize: 10, showSizeChanger: false }}
      />

      <Modal
        title="创建数据卷"
        open={createOpen}
        onOk={() => void handleCreate()}
        onCancel={() => {
          setCreateOpen(false)
          form.resetFields()
        }}
        confirmLoading={creating}
        okText="创建"
        cancelText="取消"
        destroyOnClose
      >
        <Form<VolumeFormValues>
          form={form}
          layout="vertical"
          initialValues={{ driver: 'local' }}
          preserve={false}
        >
          <Form.Item name="name" label="名称（可选）" extra="留空将创建匿名数据卷">
            <Input placeholder="留空表示匿名数据卷" />
          </Form.Item>
          <Form.Item name="driver" label="驱动" rules={[{ required: true, message: '请输入驱动' }]}>
            <Input placeholder="local" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="数据卷清理结果"
        open={pruneOpen}
        onOk={() => setPruneOpen(false)}
        onCancel={() => setPruneOpen(false)}
        okText="关闭"
        cancelButtonProps={{ style: { display: 'none' } }}
      >
        <pre className="inspect-pre mono">{pruneResult}</pre>
      </Modal>

      <Drawer
        title={`数据卷详情：${detailTitle}`}
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        width={640}
      >
        {detailJson ? (
          <pre className="inspect-pre mono">{detailJson}</pre>
        ) : (
          <Paragraph className="muted">加载中或暂无详情数据…</Paragraph>
        )}
      </Drawer>
    </div>
  )
}
