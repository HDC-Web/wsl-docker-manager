import { useEffect, useState } from 'react'
import { Alert, App as AntApp, Button, Form, Input, Modal, Select, Space, Switch, Typography } from 'antd'
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons'
import { errorMessage, unwrap } from '../lib'
import type { ContainerCreateOptions } from '../../shared/types'

const { Text } = Typography

interface ContainerFormValues {
  image: string
  name: string
  ports?: string[]
  volumes?: string[]
  env?: string[]
  network?: string
  restartPolicy?: string
  command?: string
  privileged?: boolean
}

interface StringListFieldProps {
  name: 'ports' | 'volumes' | 'env'
  label: string
  placeholder: string
}

function StringListField({ name, label, placeholder }: StringListFieldProps): React.JSX.Element {
  return (
    <Form.Item label={label}>
      <Form.List name={name}>
        {(fields, { add, remove }) => (
          <Space direction="vertical" size={4} style={{ width: '100%' }}>
            {fields.map((field) => (
              <Space key={field.key} align="start">
                <Form.Item {...field} noStyle>
                  <Input className="mono" placeholder={placeholder} style={{ width: 420 }} />
                </Form.Item>
                <Button
                  type="text"
                  danger
                  icon={<MinusCircleOutlined />}
                  onClick={() => remove(field.name)}
                />
              </Space>
            ))}
            <Button type="dashed" block icon={<PlusOutlined />} onClick={() => add('')}>
              添加{label}
            </Button>
          </Space>
        )}
      </Form.List>
    </Form.Item>
  )
}

interface ContainerCreateModalProps {
  open: boolean
  onCancel: () => void
  onCreated: () => void
}

export default function ContainerCreateModal({
  open,
  onCancel,
  onCreated
}: ContainerCreateModalProps): React.JSX.Element {
  const { message, modal } = AntApp.useApp()
  const [form] = Form.useForm<ContainerFormValues>()
  const [submitting, setSubmitting] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [testPort, setTestPort] = useState('8080')
  const [testResult, setTestResult] = useState('')

  useEffect(() => {
    if (!open) form.resetFields()
  }, [open, form])

  const testPortAvailability = async (): Promise<void> => {
    try {
      const results = await unwrap(window.api.checkPortOccupancy([testPort]))
      setTestResult(results[0]?.occupied ? `端口 ${testPort} 已被占用` : `端口 ${testPort} 可用`)
    } catch (error) {
      setTestResult(errorMessage(error))
    }
  }

  const submit = async (): Promise<void> => {
    setSubmitting(true)
    try {
      const values = await form.validateFields()
      const clean = (items?: string[]): string[] =>
        (items ?? [])
          .map((item) => (item ?? '').trim())
          .filter((item) => item.length > 0)

      const options: ContainerCreateOptions = {
        image: values.image.trim(),
        name: values.name.trim(),
        ports: clean(values.ports),
        volumes: clean(values.volumes),
        env: clean(values.env),
        network: values.network ?? '',
        restartPolicy: values.restartPolicy ?? 'no',
        command: (values.command ?? '').trim(),
        privileged: values.privileged ?? false
      }
      const checks = await unwrap(window.api.checkPortOccupancy(options.ports))
      const occupied = checks.filter((item) => item.occupied)
      if (occupied.length) {
        const confirmed = await new Promise<boolean>((resolve) => {
          modal.confirm({
            title: '检测到宿主端口冲突',
            content: (
              <div>
                <Typography.Paragraph>
                  以下端口已被占用，继续创建可能导致容器启动失败：
                </Typography.Paragraph>
                {occupied.map((item) => (
                  <div key={item.spec} className="mono">
                    {item.spec} → {item.host}:{item.port}
                  </div>
                ))}
                <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
                  建议更换宿主端口，或改用 127.0.0.1:宿主端口:容器端口 限定监听地址。
                </Typography.Paragraph>
              </div>
            ),
            okText: '仍然创建',
            cancelText: '返回修改',
            onOk: () => resolve(true),
            onCancel: () => resolve(false)
          })
        })
        if (!confirmed) return
      }

      await unwrap(window.api.createContainer(options))
      message.success(`容器 ${options.name} 创建成功`)
      form.resetFields()
      onCreated()
      onCancel()
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
    <Modal
      title={
        <Space size={8}>
          <span>创建容器</span>
          <Button type="link" size="small" onClick={() => setGuideOpen(true)}>
            端口转发向导
          </Button>
        </Space>
      }
      open={open}
      width={640}
      okText="创建"
      cancelText="取消"
      okButtonProps={{ loading: submitting }}
      onOk={() => void submit()}
      onCancel={onCancel}
      destroyOnClose
    >
      <Form<ContainerFormValues>
        form={form}
        layout="vertical"
        initialValues={{ restartPolicy: 'no', privileged: false }}
        disabled={submitting}
      >
        <Form.Item label="镜像" name="image" rules={[{ required: true, message: '请输入镜像名称' }]}>
          <Input className="mono" placeholder="例如 nginx:latest" />
        </Form.Item>
        <Form.Item label="容器名称" name="name" rules={[{ required: true, message: '请输入容器名称' }]}>
          <Input placeholder="例如 my-nginx" />
        </Form.Item>
        <StringListField name="ports" label="端口映射" placeholder="例如 8080:80" />
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="端口转发提示"
          description="格式：宿主端口:容器端口。若提示冲突，可改用 127.0.0.1:宿主端口:容器端口 只监听本机，或在设置中启用 TLS 转发。"
        />
        <StringListField name="volumes" label="数据卷" placeholder="例如 /host/path:/container/path" />
        <StringListField name="env" label="环境变量" placeholder="例如 KEY=value" />
        <Form.Item label="网络" name="network">
          <Select
            allowClear
            placeholder="留空使用默认网络"
            options={[
              { value: 'default', label: 'default' },
              { value: 'bridge', label: 'bridge' },
              { value: 'host', label: 'host' },
              { value: 'none', label: 'none' }
            ]}
          />
        </Form.Item>
        <Form.Item label="重启策略" name="restartPolicy">
          <Select
            options={[
              { value: 'no', label: 'no（不自动重启）' },
              { value: 'always', label: 'always' },
              { value: 'unless-stopped', label: 'unless-stopped' },
              { value: 'on-failure', label: 'on-failure' }
            ]}
          />
        </Form.Item>
        <Form.Item label="启动命令" name="command">
          <Input className="mono" placeholder="可选，例如 /bin/sh -c 'echo hello'" />
        </Form.Item>
        <Form.Item label="特权模式" name="privileged" valuePropName="checked">
          <Switch checkedChildren="开启" unCheckedChildren="关闭" />
        </Form.Item>
        <Text type="secondary">开启后容器将拥有更高权限，请谨慎使用。</Text>
      </Form>
    </Modal>

    <Modal
      title="端口转发向导"
      open={guideOpen}
      okText="关闭"
      cancelText="取消"
      onOk={() => setGuideOpen(false)}
      onCancel={() => setGuideOpen(false)}
    >
      <Space direction="vertical" style={{ width: '100%' }} size={12}>
        <Alert
          type="info"
          showIcon
          message="三种常见映射方式"
          description={
            <div>
              <div><Text code>8080:80</Text>：监听所有宿主地址，最方便但暴露面最大。</div>
              <div><Text code>127.0.0.1:8080:80</Text>：仅本机可访问，适合开发调试。</div>
              <div><Text code>0.0.0.0:8080:80</Text>：显式监听全部地址，适合局域网访问。</div>
            </div>
          }
        />
        <Space>
          <Input
            className="mono"
            style={{ width: 180 }}
            value={testPort}
            onChange={(event) => setTestPort(event.target.value)}
            placeholder="宿主端口"
          />
          <Button onClick={() => void testPortAvailability()}>检测占用</Button>
          {testResult && <Text type={testResult.includes('可用') ? 'success' : 'warning'}>{testResult}</Text>}
        </Space>
        <Text type="secondary">
          创建容器前会自动检测端口冲突；如果仍需继续，可在确认弹窗中选择“仍然创建”。
        </Text>
      </Space>
    </Modal>
    </>
  )
}
