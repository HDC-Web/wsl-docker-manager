import { useCallback, useEffect, useState } from 'react'
import { Alert, App as AntApp, Button, Card, Form, Input, InputNumber, Modal, Radio, Space, Switch, Table, Tag, Typography } from 'antd'
import type { TableColumnsType } from 'antd'
import { CheckCircleOutlined, DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { confirmDanger, errorMessage, newJobId, unwrap } from '../lib'
import type { DockerContext, DockerMode, AppSettings } from '../../shared/types'
import { tr } from '../i18n'

const { Text } = Typography

export default function ContextsTab({ onActivated }: { onActivated?: () => void }): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [contexts, setContexts] = useState<DockerContext[]>([])
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [loading, setLoading] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<DockerContext | null>(null)
  const [form] = Form.useForm<DockerContext>()

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const [list, cfg] = await Promise.all([
        unwrap(window.api.listContexts()),
        unwrap(window.api.getSettings())
      ])
      setContexts(list)
      setSettings(cfg)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => { void load() }, [load])

  const openModal = (context?: DockerContext): void => {
    setEditing(context ?? null)
    form.setFieldsValue(context ?? {
      id: '', name: '', mode: 'wsl' as DockerMode, distro: 'Ubuntu-24.04', tcpHost: '127.0.0.1', tcpPort: 2375,
      sshHost: '', sshPort: 22, sshUser: 'root', privateKeyPath: '', fleetEnabled: true
    })
    setModalOpen(true)
  }

  const save = async (): Promise<void> => {
    try {
      const values = await form.validateFields()
      const context: DockerContext = {
        id: editing?.id ?? newJobId('ctx'),
        name: values.name.trim(),
        mode: values.mode,
        distro: values.distro.trim() || 'Ubuntu-24.04',
        tcpHost: values.tcpHost.trim() || '127.0.0.1',
        tcpPort: Number(values.tcpPort) || 2375,
        sshHost: values.sshHost?.trim() ?? '',
        sshPort: Number(values.sshPort) || 22,
        sshUser: values.sshUser?.trim() || 'root',
        privateKeyPath: values.privateKeyPath?.trim() ?? '',
        fleetEnabled: values.fleetEnabled !== false
      }
      await unwrap(window.api.saveContext(context))
      message.success('上下文已保存')
      setModalOpen(false)
      await load()
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const activate = async (context: DockerContext): Promise<void> => {
    try {
      await unwrap(window.api.activateContext(context.id))
      message.success(`已切换到上下文「${context.name}」并重新连接`)
      await load()
      onActivated?.()
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const [testing, setTesting] = useState<string>('')
  const test = async (context: DockerContext): Promise<void> => {
    setTesting(context.id)
    try {
      const version = await unwrap(window.api.testContext(context.id))
      message.success(`${context.name}：Docker ${version}`)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setTesting('')
    }
  }

  const remove = (context: DockerContext): void => {
    confirmDanger('删除上下文', `确定删除上下文「${context.name}」？`, async () => {
      try {
        await unwrap(window.api.removeContext(context.id))
        message.success('上下文已删除')
        await load()
      } catch (error) {
        message.error(errorMessage(error))
      }
    })
  }

  const columns: TableColumnsType<DockerContext> = [
    { title: '名称', dataIndex: 'name', key: 'name', width: 160, render: (value: string) => <Text strong>{value}</Text> },
    {
      title: '接入方式', dataIndex: 'mode', key: 'mode', width: 100,
      render: (value: DockerMode) => <Tag color={value === 'wsl' ? 'blue' : value === 'ssh' ? 'purple' : 'green'}>{value === 'wsl' ? 'WSL' : value === 'ssh' ? 'SSH' : 'TCP'}</Tag>
    },
    {
      title: '目标', key: 'target', ellipsis: true,
      render: (_, record) => <Text className="mono">{record.mode === 'wsl' ? record.distro : record.mode === 'ssh' ? `${record.sshUser}@${record.sshHost}:${record.sshPort}` : `${record.tcpHost}:${record.tcpPort}`}</Text>
    },
    {
      title: '状态', key: 'status', width: 100,
      render: (_, record) => settings?.activeContextId === record.id ? <Tag color="success" icon={<CheckCircleOutlined />}>当前</Tag> : <Text type="secondary">-</Text>
    },
    {
      title: '操作', key: 'actions', width: 220, fixed: 'right',
      render: (_, record) => (
        <Space size={2}>
          <Button type="link" size="small" disabled={settings?.activeContextId === record.id} onClick={() => void activate(record)}>启用</Button>
          <Button type="link" size="small" loading={testing === record.id} onClick={() => void test(record)}>测试</Button>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openModal(record)}>编辑</Button>
          <Button type="link" size="small" danger icon={<DeleteOutlined />} onClick={() => remove(record)}>删除</Button>
        </Space>
      )
    }
  ]

  const currentMode = Form.useWatch('mode', form)

  return (
    <Card size="small" title="Docker 上下文" loading={loading} extra={
      <Space>
        <Button icon={<ReloadOutlined />} size="small" onClick={() => void load()}>刷新</Button>
        <Button type="primary" icon={<PlusOutlined />} size="small" onClick={() => openModal()}>新增上下文</Button>
      </Space>
    }>
      <Alert
        type="info"
        showIcon
        message={tr('多环境统一管理')}
        description={tr('可为不同 WSL 发行版、TCP 引擎或 SSH 主机分别建立上下文，一键切换或测试连接。勾选「纳入统一管理视图」后，可在「统一管理」页面聚合查看多个环境的容器与镜像。')}
        style={{ marginBottom: 16 }}
      />
      {contexts.length === 0 ? (
        <Alert type="warning" showIcon message="尚未配置上下文" description="点击右上角“新增上下文”添加多个 Docker 环境。" />
      ) : (
        <Table<DockerContext>
          rowKey="id"
          size="small"
          columns={columns}
          dataSource={contexts}
          pagination={false}
          scroll={{ x: 800 }}
        />
      )}

      <Modal
        title={editing ? '编辑上下文' : '新增上下文'}
        open={modalOpen}
        onOk={() => void save()}
        onCancel={() => setModalOpen(false)}
        okText="保存"
        cancelText="取消"
        destroyOnClose
      >
        <Form<DockerContext> form={form} layout="vertical">
          <Form.Item name="name" label="上下文名称" rules={[{ required: true, message: '请输入名称' }]}>
            <Input placeholder="例如 本地 Ubuntu / 测试服务器" />
          </Form.Item>
          <Form.Item name="mode" label="接入方式" rules={[{ required: true }]}>
            <Radio.Group
              options={[
                { label: 'WSL 发行版', value: 'wsl' },
                { label: 'TCP 远端', value: 'tcp' },
                { label: 'SSH 远端', value: 'ssh' }
              ]}
            />
          </Form.Item>
          {currentMode === 'tcp' ? (
            <Space size={12} style={{ width: '100%' }}>
              <Form.Item name="tcpHost" label="主机" rules={[{ required: true }]} style={{ flex: 1 }}>
                <Input placeholder="127.0.0.1" />
              </Form.Item>
              <Form.Item name="tcpPort" label="端口" rules={[{ required: true }]}>
                <InputNumber min={1} max={65535} />
              </Form.Item>
            </Space>
          ) : currentMode === 'ssh' ? (
            <>
              <Space size={12} style={{ width: '100%' }}>
                <Form.Item name="sshHost" label="SSH 主机" rules={[{ required: true }]} style={{ flex: 1 }}>
                  <Input placeholder="192.168.1.100" />
                </Form.Item>
                <Form.Item name="sshPort" label="SSH 端口">
                  <InputNumber min={1} max={65535} style={{ width: '100%' }} />
                </Form.Item>
              </Space>
              <Form.Item name="sshUser" label="用户名">
                <Input placeholder="root" />
              </Form.Item>
              <Form.Item name="privateKeyPath" label="私钥路径（可选）" extra={tr('留空使用 SSH 默认密钥；填写 Windows 或 WSL 路径均可')}>
                <Input placeholder="C:\\Users\\me\\.ssh\\id_ed25519" />
              </Form.Item>
              <Form.Item name="distro" label="本机 WSL 发行版（用于运行 docker CLI）" extra={tr('SSH 模式仍通过本机 WSL 内的 docker CLI 连接远端引擎')}>
                <Input placeholder="Ubuntu-24.04" />
              </Form.Item>
            </>
          ) : (
            <Form.Item name="distro" label="WSL 发行版名称" extra="可通过 wsl -l -v 查看">
              <Input placeholder="Ubuntu-24.04" />
            </Form.Item>
          )}
          <Form.Item name="fleetEnabled" label={tr('纳入统一管理视图')} valuePropName="checked" extra={tr('开启后可在「统一管理」页面聚合查看该环境的容器与镜像')}>
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  )
}
