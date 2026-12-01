import { useCallback, useEffect, useState } from 'react'
import {
  App as AntApp,
  Button,
  Card,
  Checkbox,
  Empty,
  Input,
  Modal,
  Space,
  Spin,
  Tag,
  Typography
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { ComposeProject, ComposeProjectDetail, ComposeServiceInfo } from '../../shared/types'
import { confirmDanger, errorMessage, unwrap } from '../lib'
import ListTable from '../components/ListTable'
import { useDockerRefresh } from '../useDockerRefresh'

const { Text, Paragraph } = Typography

type ComposeActionName = 'up' | 'down' | 'restart' | 'pull'

interface ActionResult {
  title: string
  output: string
}

function statusTag(status: string): React.JSX.Element {
  const value = status.toLowerCase()
  const color = value.includes('up') || value.includes('running') ? 'success' : 'default'
  return <Tag color={color}>{status || '未知'}</Tag>
}

/** 配置文件、环境变量文件等输入支持逗号或换行分隔 */
function splitPathLines(value: string): string[] {
  return value.split(/[\n,]+/).map((item) => item.trim()).filter(Boolean)
}

/** 按 depends_on 把服务分层，用于自上而下展示依赖拓扑。 */
function layerServices(services: ComposeServiceInfo[]): ComposeServiceInfo[][] {
  const layers: ComposeServiceInfo[][] = []
  const placed = new Set<string>()
  const remaining = [...services]
  const names = new Set(services.map((item) => item.name))
  while (remaining.length > 0) {
    const layer = remaining.filter((item) => item.dependsOn.every((dep) => placed.has(dep) || !names.has(dep)))
    if (layer.length === 0) {
      layers.push(remaining.splice(0))
      break
    }
    layers.push(layer)
    for (const item of layer) {
      placed.add(item.name)
      remaining.splice(remaining.indexOf(item), 1)
    }
  }
  return layers
}

export default function ComposePage(): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [projects, setProjects] = useState<ComposeProject[]>([])
  const [loading, setLoading] = useState(false)
  const [runningKey, setRunningKey] = useState('')
  const [result, setResult] = useState<ActionResult | null>(null)

  const [detailProject, setDetailProject] = useState<ComposeProject | null>(null)
  const [detail, setDetail] = useState<ComposeProjectDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [topologyOpen, setTopologyOpen] = useState(false)
  const [selectedProfiles, setSelectedProfiles] = useState<string[]>([])

  const [envProject, setEnvProject] = useState<ComposeProject | null>(null)
  const [envText, setEnvText] = useState('')
  const [envLoading, setEnvLoading] = useState(false)
  const [envSaving, setEnvSaving] = useState(false)
  const [envOpen, setEnvOpen] = useState(false)

  // 从本地配置文件部署项目
  const [deployOpen, setDeployOpen] = useState(false)
  const [deployConfigText, setDeployConfigText] = useState('')
  const [deployProjectName, setDeployProjectName] = useState('')
  const [deployEnvFile, setDeployEnvFile] = useState('')
  const [deployProfiles, setDeployProfiles] = useState('')
  const [deployBuild, setDeployBuild] = useState(true)
  const [deployPull, setDeployPull] = useState(false)
  const [deployForce, setDeployForce] = useState(false)
  const [deploying, setDeploying] = useState(false)

  const loadProjects = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const data = await unwrap(window.api.listCompose())
      setProjects(data)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => {
    void loadProjects()
  }, [loadProjects])

  useDockerRefresh(() => void loadProjects(), ['compose'])

  const runAction = async (project: ComposeProject, action: ComposeActionName): Promise<void> => {
    const key = `${project.name}:${action}`
    setRunningKey(key)
    try {
      const output = await unwrap(
        window.api.composeAction(project.name, action, project.configFiles, selectedProfiles)
      )
      setResult({ title: `${project.name} · ${action.toUpperCase()}`, output: output || '（无输出）' })
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setRunningKey('')
    }
  }

  const handleAction = (project: ComposeProject, action: ComposeActionName): void => {
    if (action === 'down') {
      confirmDanger('停止 Compose 项目', `确认停止并移除项目「${project.name}」的相关容器与网络？`, () => {
        void runAction(project, action)
      })
      return
    }
    void runAction(project, action)
  }

  const openTopology = async (project: ComposeProject): Promise<void> => {
    setDetailProject(project)
    setDetail(null)
    setSelectedProfiles([])
    setTopologyOpen(true)
    setDetailLoading(true)
    try {
      const data = await unwrap(window.api.composeConfig(project.configFiles))
      setDetail(data)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setDetailLoading(false)
    }
  }

  const openEnv = async (project: ComposeProject): Promise<void> => {
    setEnvProject(project)
    setEnvText('')
    setEnvOpen(true)
    setEnvLoading(true)
    try {
      const content = await unwrap(window.api.readComposeEnv(project.configFiles))
      setEnvText(content ?? '')
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setEnvLoading(false)
    }
  }

  const saveEnv = async (): Promise<void> => {
    if (!envProject) return
    setEnvSaving(true)
    try {
      await unwrap(window.api.writeComposeEnv(envProject.configFiles, envText))
      message.success('环境变量已保存，下次执行 Compose 命令时生效')
      setEnvOpen(false)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setEnvSaving(false)
    }
  }

  const chooseDeployFiles = async (): Promise<void> => {
    try {
      const files = await unwrap(window.api.chooseComposeFiles())
      setDeployConfigText((current) => [...splitPathLines(current), ...files].join('\n'))
    } catch (error) {
      const text = errorMessage(error)
      if (!text.includes('已取消选择')) message.error(text)
    }
  }

  const chooseDeployDirectory = async (): Promise<void> => {
    try {
      const directory = await unwrap(window.api.chooseComposeDirectory())
      const files = await unwrap(window.api.listComposeFilesInDirectory(directory))
      setDeployConfigText(files.join('\n'))
      const fallback = directory.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? ''
      setDeployProjectName((current) => current || fallback.toLowerCase().replace(/[^a-z0-9_-]/g, '-'))
    } catch (error) {
      const text = errorMessage(error)
      if (!text.includes('已取消选择')) message.error(text)
    }
  }

  const chooseEnvFile = async (): Promise<void> => {
    try {
      const files = await unwrap(window.api.chooseComposeFiles())
      if (files[0]) setDeployEnvFile(files[0])
    } catch (error) {
      const text = errorMessage(error)
      if (!text.includes('已取消选择')) message.error(text)
    }
  }

  const deployProject = async (): Promise<void> => {
    const configFiles = splitPathLines(deployConfigText)
    if (configFiles.length === 0) {
      message.warning('请先选择或填写 Compose 配置文件')
      return
    }
    setDeploying(true)
    try {
      const output = await unwrap(window.api.deployCompose({
        configFiles,
        projectName: deployProjectName.trim(),
        envFile: deployEnvFile.trim(),
        profiles: splitPathLines(deployProfiles),
        build: deployBuild,
        pull: deployPull,
        forceRecreate: deployForce
      }))
      setResult({ title: `${deployProjectName.trim() || 'Compose'} · DEPLOY`, output: output || '（无输出）' })
      setDeployOpen(false)
      message.success('Compose 项目已部署')
      await loadProjects()
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setDeploying(false)
    }
  }

  const actionButtons = (project: ComposeProject): React.JSX.Element => (
    <Space size={0} wrap>
      <Button type="link" size="small" onClick={() => void openTopology(project)}>编排</Button>
      <Button type="link" size="small" onClick={() => void openEnv(project)}>环境变量</Button>
      {(['up', 'down', 'restart', 'pull'] as ComposeActionName[]).map((action) => (
        <Button
          key={action}
          type="link"
          size="small"
          danger={action === 'down'}
          loading={runningKey === `${project.name}:${action}`}
          disabled={runningKey !== '' && runningKey !== `${project.name}:${action}`}
          onClick={() => handleAction(project, action)}
        >
          {action.toUpperCase()}
        </Button>
      ))}
    </Space>
  )

  const columns: ColumnsType<ComposeProject> = [
    {
      title: '项目名',
      dataIndex: 'name',
      key: 'name',
      render: (value: string) => <Text strong>{value}</Text>
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      render: (value: string) => statusTag(value)
    },
    {
      title: '配置文件',
      dataIndex: 'configFiles',
      key: 'configFiles',
      ellipsis: true,
      render: (value: string) => <Text className="mono" title={value}>{value || '-'}</Text>
    },
    {
      title: '服务数',
      dataIndex: 'services',
      key: 'services',
      width: 90,
      render: (value: number) => value
    },
    {
      title: '操作',
      key: 'action',
      width: 380,
      render: (_, record) => actionButtons(record)
    }
  ]

  const layers = detail ? layerServices(detail.services) : []

  return (
    <div className="page page-fill">
      <div className="page-header">
        <h2 className="page-title">Compose 项目</h2>
        <div className="toolbar">
          <Button type="primary" onClick={() => setDeployOpen(true)}>部署项目</Button>
          <Button onClick={() => void loadProjects()}>刷新</Button>
        </div>
      </div>

      {!loading && projects.length === 0 ? (
        <div className="page-header">
          <Empty description="未检测到 Compose 项目，请在包含 docker-compose.yml 的目录中创建项目后刷新" />
        </div>
      ) : (
        <ListTable<ComposeProject>
          rowKey="name"
          columns={columns}
          dataSource={projects}
          loading={loading}
          pagination={{ pageSize: 10, showSizeChanger: false }}
        />
      )}

      <Modal
        title={`编排视图：${detailProject?.name ?? ''}`}
        open={topologyOpen}
        onOk={() => setTopologyOpen(false)}
        onCancel={() => setTopologyOpen(false)}
        okText="关闭"
        cancelButtonProps={{ style: { display: 'none' } }}
        width={880}
      >
        <Spin spinning={detailLoading}>
          {detail && (
            <div className="compose-topology">
              <Paragraph type="secondary" className="compose-topology-hint">
                依赖拓扑由 docker compose config 解析；选择 profile 后执行 UP / RESTART / PULL 时将自动带上 --profile 参数。
              </Paragraph>
              {detail.profiles.length > 0 && (
                <div className="compose-profiles">
                  <Text strong>Profile：</Text>
                  <Checkbox.Group
                    options={detail.profiles.map((item) => ({ label: item, value: item }))}
                    value={selectedProfiles}
                    onChange={(values) => setSelectedProfiles(values.map(String))}
                  />
                </div>
              )}
              {layers.length === 0 ? (
                <Empty description="该项目没有定义服务" />
              ) : (
                layers.map((layer, index) => (
                  <div key={index} className="compose-topology-layer">
                    {index > 0 && <div className="compose-topology-arrow">↓ 依赖</div>}
                    <Space size={12} wrap>
                      {layer.map((service) => (
                        <Card key={service.name} size="small" className="compose-service-card" title={<Text strong>{service.name}</Text>}>
                          <div><Text type="secondary">镜像：</Text><Text className="mono">{service.image || '-'}</Text></div>
                          <div><Text type="secondary">端口：</Text>{service.ports.length > 0 ? service.ports.join(', ') : '-'}</div>
                          <div><Text type="secondary">依赖：</Text>{service.dependsOn.length > 0 ? service.dependsOn.join(', ') : '无'}</div>
                          {service.profiles.length > 0 && (
                            <div><Text type="secondary">Profile：</Text>{service.profiles.join(', ')}</div>
                          )}
                          {Object.keys(service.environment).length > 0 && (
                            <div className="compose-service-env">
                              <Text type="secondary">环境变量：</Text>
                              {Object.entries(service.environment).slice(0, 6).map(([key, value]) => (
                                <Tag key={key}>{key}={value || '(空)'}</Tag>
                              ))}
                            </div>
                          )}
                        </Card>
                      ))}
                    </Space>
                  </div>
                ))
              )}
            </div>
          )}
        </Spin>
      </Modal>

      <Modal
        title={`环境变量：${envProject?.name ?? ''}`}
        open={envOpen}
        onOk={() => void saveEnv()}
        onCancel={() => setEnvOpen(false)}
        okText="保存"
        okButtonProps={{ loading: envSaving }}
        width={720}
      >
        <Paragraph type="secondary">
          编辑配置文件同目录下的 .env 文件；保存前会自动备份为 .env.bak。
        </Paragraph>
        <Spin spinning={envLoading}>
          <Input.TextArea
            className="mono"
            rows={18}
            value={envText}
            onChange={(event) => setEnvText(event.target.value)}
            placeholder={'KEY=value\n例如：\nTAG=latest\nPORT=8080'}
          />
        </Spin>
      </Modal>

      <Modal
        title="部署 Compose 项目"
        open={deployOpen}
        onOk={() => void deployProject()}
        onCancel={() => setDeployOpen(false)}
        okText="部署"
        okButtonProps={{ loading: deploying }}
        width={760}
      >
        <Paragraph type="secondary">
          选择项目目录或多个配置文件后执行 docker compose up -d。Windows 路径会自动转换为 WSL 路径；部署前会先检查配置语法。
        </Paragraph>
        <div className="compose-deploy-form">
          <div className="compose-deploy-row">
            <Text type="secondary">配置文件</Text>
            <div>
              <Input.TextArea
                className="mono"
                rows={4}
                value={deployConfigText}
                onChange={(event) => setDeployConfigText(event.target.value)}
                placeholder={'/home/user/app/docker-compose.yml\nD:\\projects\\app\\docker-compose.override.yml'}
              />
              <Space size={8} style={{ marginTop: 8 }}>
                <Button size="small" onClick={() => void chooseDeployFiles()}>选择文件</Button>
                <Button size="small" onClick={() => void chooseDeployDirectory()}>选择项目目录</Button>
              </Space>
            </div>
          </div>
          <div className="compose-deploy-row">
            <Text type="secondary">项目名称</Text>
            <Input
              value={deployProjectName}
              onChange={(event) => setDeployProjectName(event.target.value)}
              placeholder="留空时从目录名推断"
            />
          </div>
          <div className="compose-deploy-row">
            <Text type="secondary">环境变量文件</Text>
            <Space.Compact style={{ width: '100%' }}>
              <Input
                value={deployEnvFile}
                onChange={(event) => setDeployEnvFile(event.target.value)}
                placeholder="可选，例如 /home/user/app/.env.production"
              />
              <Button onClick={() => void chooseEnvFile()}>选择</Button>
            </Space.Compact>
          </div>
          <div className="compose-deploy-row">
            <Text type="secondary">Profiles</Text>
            <Input
              value={deployProfiles}
              onChange={(event) => setDeployProfiles(event.target.value)}
              placeholder="可选，多个用逗号分隔，例如 dev,metrics"
            />
          </div>
          <div className="compose-deploy-row compose-deploy-options">
            <Text type="secondary">部署选项</Text>
            <Space size={16} wrap>
              <Checkbox checked={deployBuild} onChange={(event) => setDeployBuild(event.target.checked)}>
                构建镜像 --build
              </Checkbox>
              <Checkbox checked={deployPull} onChange={(event) => setDeployPull(event.target.checked)}>
                始终拉取 --pull always
              </Checkbox>
              <Checkbox checked={deployForce} onChange={(event) => setDeployForce(event.target.checked)}>
                强制重建 --force-recreate
              </Checkbox>
            </Space>
          </div>
        </div>
      </Modal>

      <Modal
        title={`执行结果：${result?.title ?? ''}`}
        open={result !== null}
        onOk={() => setResult(null)}
        onCancel={() => setResult(null)}
        okText="关闭"
        cancelButtonProps={{ style: { display: 'none' } }}
        width={720}
      >
        <pre className="inspect-pre mono">{result?.output}</pre>
      </Modal>
    </div>
  )
}
