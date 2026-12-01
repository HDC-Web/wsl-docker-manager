import { useCallback, useEffect, useState } from 'react'
import {
  App as AntApp,
  Button,
  Drawer,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Tag,
  Typography
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { DockerNetwork } from '../../shared/types'
import { confirmDanger, errorMessage, unwrap } from '../lib'
import ListTable from '../components/ListTable'
import { useDockerRefresh } from '../useDockerRefresh'

const { Text, Paragraph } = Typography

interface NetworkFormValues {
  name: string
  driver: string
  subnet?: string
}

const DRIVER_OPTIONS = ['bridge', 'overlay', 'macvlan', 'host', 'null'].map((value) => ({
  value,
  label: value
}))

function prettyJson(raw: string): string {
  if (!raw) return ''
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

export default function NetworksPage(): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [networks, setNetworks] = useState<DockerNetwork[]>([])
  const [loading, setLoading] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [detailOpen, setDetailOpen] = useState(false)
  const [detailTitle, setDetailTitle] = useState('')
  const [detailJson, setDetailJson] = useState('')
  const [form] = Form.useForm<NetworkFormValues>()

  const loadNetworks = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const data = await unwrap(window.api.listNetworks())
      setNetworks(data)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => {
    void loadNetworks()
  }, [loadNetworks])

  useDockerRefresh(() => void loadNetworks(), ['networks'])

  const handleCreate = async (): Promise<void> => {
    let values: NetworkFormValues
    try {
      values = await form.validateFields()
    } catch {
      return
    }
    setCreating(true)
    try {
      await unwrap(window.api.createNetwork(values.name, values.driver, values.subnet ?? ''))
      message.success(`网络 ${values.name} 创建成功`)
      setCreateOpen(false)
      form.resetFields()
      await loadNetworks()
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setCreating(false)
    }
  }

  const handleDetail = async (network: DockerNetwork): Promise<void> => {
    setDetailTitle(network.name)
    setDetailJson('')
    setDetailOpen(true)
    try {
      const raw = await unwrap(window.api.inspectNetwork(network.id))
      setDetailJson(prettyJson(raw))
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const handleRemove = (network: DockerNetwork): void => {
    confirmDanger(
      '删除网络',
      `确认删除网络「${network.name}」？正在使用该网络的容器可能无法正常工作。`,
      async () => {
        try {
          await unwrap(window.api.removeNetwork(network.id))
          message.success(`网络 ${network.name} 已删除`)
          await loadNetworks()
        } catch (error) {
          message.error(errorMessage(error))
        }
      }
    )
  }

  const columns: ColumnsType<DockerNetwork> = [
    {
      title: 'ID',
      dataIndex: 'id',
      key: 'id',
      width: 130,
      render: (value: string) => <Text className="mono" copyable={{ text: value }}>{value.slice(0, 12)}</Text>
    },
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      render: (value: string) => <Text strong>{value}</Text>
    },
    {
      title: '驱动',
      dataIndex: 'driver',
      key: 'driver',
      render: (value: string) => <Tag>{value}</Tag>
    },
    {
      title: 'Scope',
      dataIndex: 'scope',
      key: 'scope'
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
        <h2 className="page-title">网络管理</h2>
        <div className="toolbar">
          <Button onClick={() => void loadNetworks()}>刷新</Button>
          <Button type="primary" onClick={() => setCreateOpen(true)}>
            创建网络
          </Button>
        </div>
      </div>

      <ListTable<DockerNetwork>
        rowKey="id"
        columns={columns}
        dataSource={networks}
        loading={loading}
        pagination={{ pageSize: 10, showSizeChanger: false }}
      />

      <Modal
        title="创建网络"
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
        <Form<NetworkFormValues>
          form={form}
          layout="vertical"
          initialValues={{ driver: 'bridge' }}
          preserve={false}
        >
          <Form.Item
            name="name"
            label="网络名称"
            rules={[{ required: true, message: '请输入网络名称' }]}
          >
            <Input placeholder="例如 my-network" />
          </Form.Item>
          <Form.Item name="driver" label="驱动" rules={[{ required: true, message: '请选择驱动' }]}>
            <Select options={DRIVER_OPTIONS} placeholder="选择驱动" />
          </Form.Item>
          <Form.Item name="subnet" label="子网（可选）">
            <Input placeholder="例如 172.20.0.0/16" />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title={`网络详情：${detailTitle}`}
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
