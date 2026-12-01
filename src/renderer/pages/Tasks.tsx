import { useCallback, useEffect, useState } from 'react'
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography
} from 'antd'
import type { TableColumnsType } from 'antd'
import { DeleteOutlined, EditOutlined, PlayCircleOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { confirmDanger, errorMessage, formatTime, newJobId, unwrap } from '../lib'
import type { ScheduledTask, ScheduledTaskAction } from '../../shared/types'

const { Text, Paragraph } = Typography

const ACTION_LABEL: Record<ScheduledTaskAction, string> = {
  cleanup: '磁盘清理',
  scan: '漏洞扫描',
  containerAction: '容器操作',
  notice: '系统通知'
}

interface TaskForm {
  name: string
  enabled: boolean
  intervalMinutes: number
  action: ScheduledTaskAction
  payload: string
}

export default function TasksPage(): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [tasks, setTasks] = useState<ScheduledTask[]>([])
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState<ScheduledTask | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [form] = Form.useForm<TaskForm>()

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      setTasks(await unwrap(window.api.listTasks()))
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => {
    void load()
  }, [load])

  const openModal = (task?: ScheduledTask): void => {
    setEditing(task ?? null)
    form.setFieldsValue(task ? {
      name: task.name,
      enabled: task.enabled,
      intervalMinutes: task.intervalMinutes,
      action: task.action,
      payload: task.payload
    } : {
      name: '',
      enabled: true,
      intervalMinutes: 60,
      action: 'cleanup',
      payload: ''
    })
    setModalOpen(true)
  }

  const save = async (): Promise<void> => {
    try {
      const values = await form.validateFields()
      const task: ScheduledTask = {
        id: editing?.id ?? newJobId('task'),
        name: values.name.trim(),
        enabled: values.enabled,
        intervalMinutes: Math.max(1, Number(values.intervalMinutes) || 60),
        action: values.action,
        payload: values.payload ?? '',
        lastRunAt: editing?.lastRunAt ?? '',
        lastRunOk: editing?.lastRunOk ?? false,
        createdAt: editing?.createdAt ?? new Date().toISOString()
      }
      await unwrap(window.api.saveTask(task))
      message.success('任务已保存')
      setModalOpen(false)
      await load()
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const removeTask = (task: ScheduledTask): void => {
    confirmDanger('删除定时任务', `确定删除任务「${task.name}」？`, async () => {
      try {
        await unwrap(window.api.removeTask(task.id))
        message.success('任务已删除')
        await load()
      } catch (error) {
        message.error(errorMessage(error))
      }
    })
  }

  const runNow = async (task: ScheduledTask): Promise<void> => {
    try {
      message.info('任务已提交执行，结果将通过系统通知显示')
      await unwrap(window.api.runTaskNow(task.id))
      await load()
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const columns: TableColumnsType<ScheduledTask> = [
    { title: '任务名称', dataIndex: 'name', key: 'name', width: 180, render: (value: string) => <Text strong>{value}</Text> },
    { title: '动作', dataIndex: 'action', key: 'action', width: 120, render: (value: ScheduledTaskAction) => <Tag color="blue">{ACTION_LABEL[value] ?? value}</Tag> },
    { title: '间隔', dataIndex: 'intervalMinutes', key: 'intervalMinutes', width: 100, render: (value: number) => `每 ${value} 分钟` },
    { title: '参数', dataIndex: 'payload', key: 'payload', ellipsis: true, render: (value: string) => <Text className="mono">{value || '-'}</Text> },
    {
      title: '启用', dataIndex: 'enabled', key: 'enabled', width: 80,
      render: (value: boolean, record) => (
        <Switch
          size="small"
          checked={value}
          onChange={async (checked) => {
            try {
              await unwrap(window.api.saveTask({ ...record, enabled: checked }))
              await load()
            } catch (error) { message.error(errorMessage(error)) }
          }}
        />
      )
    },
    {
      title: '上次执行', dataIndex: 'lastRunAt', key: 'lastRunAt', width: 170,
      render: (value: string, record) => value ? (
        <Tag color={record.lastRunOk ? 'success' : 'error'}>{formatTime(value)}</Tag>
      ) : <Text type="secondary">从未执行</Text>
    },
    {
      title: '操作', key: 'actions', width: 180, fixed: 'right',
      render: (_, record) => (
        <Space size={2}>
          <Button type="link" size="small" icon={<PlayCircleOutlined />} onClick={() => void runNow(record)}>执行</Button>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openModal(record)}>编辑</Button>
          <Button type="link" size="small" danger icon={<DeleteOutlined />} onClick={() => removeTask(record)}>删除</Button>
        </Space>
      )
    }
  ]

  return (
    <div className="page">
      <div className="page-header">
        <h2 className="page-title">定时任务</h2>
        <div className="toolbar">
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新</Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openModal()}>新建任务</Button>
        </div>
      </div>

      <Alert
        type="info"
        showIcon
        message="运行说明"
        description="任务由应用主进程按间隔调度，仅在应用运行时执行；执行结果通过 Windows 系统通知显示。间隔最小 1 分钟。"
        style={{ marginBottom: 16 }}
      />

      <Card size="small" title={`任务列表（${tasks.length}）`}>
        <Table<ScheduledTask>
          rowKey="id"
          size="small"
          columns={columns}
          dataSource={tasks}
          loading={loading}
          pagination={false}
          scroll={{ x: 1000 }}
          locale={{ emptyText: <Text type="secondary">暂无定时任务，点击右上角新建</Text> }}
        />
      </Card>

      <Modal
        title={editing ? '编辑定时任务' : '新建定时任务'}
        open={modalOpen}
        onOk={() => void save()}
        onCancel={() => setModalOpen(false)}
        okText="保存"
        cancelText="取消"
        destroyOnClose
      >
        <Form<TaskForm> form={form} layout="vertical">
          <Form.Item name="name" label="任务名称" rules={[{ required: true, message: '请输入任务名称' }]}>
            <Input placeholder="例如：每天清理悬空镜像" />
          </Form.Item>
          <Form.Item name="action" label="动作类型" rules={[{ required: true }]}>
            <Select options={(Object.keys(ACTION_LABEL) as ScheduledTaskAction[]).map((key) => ({ label: ACTION_LABEL[key], value: key }))} />
          </Form.Item>
          <Form.Item
            name="intervalMinutes"
            label="执行间隔（分钟）"
            rules={[{ required: true, message: '请输入间隔' }]}
            extra="每间隔指定分钟数执行一次"
          >
            <InputNumber min={1} max={10080} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="payload"
            label="动作参数"
            extra={
              <Paragraph type="secondary" style={{ fontSize: 12, margin: 0 }}>
                磁盘清理：清理目标逗号分隔（images,containers,networks,volumes,buildCache），留空清理全部；
                漏洞扫描：镜像名；容器操作：格式「容器ID|start」；系统通知：通知正文。
              </Paragraph>
            }
          >
            <Input.TextArea rows={3} placeholder="根据动作类型填写" />
          </Form.Item>
          <Form.Item name="enabled" label="启用任务" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
