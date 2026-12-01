import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  App as AntApp,
  Button,
  Drawer,
  Form,
  Input,
  Modal,
  Radio,
  Select,
  Space,
  Switch,
  Tabs,
  Tag,
  Tooltip,
  Typography
} from 'antd'
import type { TableColumnsType } from 'antd'
import {
  BuildOutlined,
  CodeOutlined,
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  HistoryOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  SearchOutlined,
  StopOutlined
} from '@ant-design/icons'
import { analyzeWithAi, confirmDanger, errorMessage, formatTime, newJobId, unwrap } from '../lib'
import { buildTemplates, defaultDockerignore } from '../../shared/buildTemplates'
import type { BuildArgItem, BuildProject, BuildRecord } from '../../shared/types'
import ListTable from '../components/ListTable'

const { Text, Paragraph } = Typography
const { TextArea } = Input

type EditableFile = 'dockerfile' | 'dockerignore' | 'script'

function emptyProject(): BuildProject {
  const now = new Date().toISOString()
  return {
    id: newJobId('project'),
    name: '',
    directory: '',
    mode: 'dockerfile',
    dockerfileName: 'Dockerfile',
    scriptPath: '',
    scriptArgs: '',
    imageTags: [],
    buildArgs: [],
    target: '',
    platform: '',
    noCache: false,
    pull: false,
    postAction: 'none',
    postRunName: '',
    postRunPorts: [],
    postRunEnv: [],
    postPushImage: '',
    createdAt: now,
    updatedAt: now,
    lastBuildAt: '',
    lastBuildOk: false
  }
}

export default function BuildProjectsPage(): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [projects, setProjects] = useState<BuildProject[]>([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')

  const [editing, setEditing] = useState(false)
  const [form] = Form.useForm<BuildProject>()
  const [saving, setSaving] = useState(false)
  const [formMode, setFormMode] = useState<'dockerfile' | 'script'>('dockerfile')
  const [formPostAction, setFormPostAction] = useState<'none' | 'run' | 'push'>('none')

  const [fileProject, setFileProject] = useState<BuildProject | null>(null)
  const [fileTab, setFileTab] = useState<EditableFile>('dockerfile')
  const [fileContent, setFileContent] = useState('')
  const [fileLoading, setFileLoading] = useState(false)
  const [fileSaving, setFileSaving] = useState(false)

  const [logProject, setLogProject] = useState<BuildProject | null>(null)
  const [buildLog, setBuildLog] = useState('')
  const [building, setBuilding] = useState(false)
  const buildJobRef = useRef('')
  const [records, setRecords] = useState<BuildRecord[]>([])
  const [recordLoading, setRecordLoading] = useState(false)
  const [viewRecord, setViewRecord] = useState<BuildRecord | null>(null)
  const [buildArgsOpen, setBuildArgsOpen] = useState(false)
  const [tempArgs, setTempArgs] = useState<BuildArgItem[]>([])
  const [cacheBusy, setCacheBusy] = useState(false)
  const mountedRef = useRef(true)

  const loadProjects = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const rows = await unwrap(window.api.listBuildProjects())
      if (mountedRef.current) setProjects(rows)
    } catch (error) {
      if (mountedRef.current) message.error(errorMessage(error))
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [message])

  const loadRecords = useCallback(async (projectId: string): Promise<void> => {
    if (!projectId) return
    setRecordLoading(true)
    try {
      const rows = await unwrap(window.api.listBuildRecords(projectId))
      if (mountedRef.current) setRecords(rows)
    } catch (error) {
      if (mountedRef.current) message.error(errorMessage(error))
    } finally {
      if (mountedRef.current) setRecordLoading(false)
    }
  }, [message])

  useEffect(() => {
    mountedRef.current = true
    void loadProjects()
    const unsubscribe = window.api.onEvent((event) => {
      if (!mountedRef.current || event.jobId !== buildJobRef.current) return
      if (event.type === 'progress') {
        setBuildLog((previous) => (previous + event.data).slice(-200000))
      }
      if (event.done) {
        setBuilding(false)
        buildJobRef.current = ''
        void loadProjects()
        if (logProjectRef.current) void loadRecords(logProjectRef.current.id)
      }
    })
    return () => {
      mountedRef.current = false
      unsubscribe()
    }
  }, [loadProjects, loadRecords])

  const logProjectRef = useRef<BuildProject | null>(null)
  useEffect(() => {
    logProjectRef.current = logProject
  }, [logProject])

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword) return projects
    return projects.filter((project) =>
      [project.name, project.directory, project.scriptPath, ...project.imageTags]
        .join(' ')
        .toLowerCase()
        .includes(keyword)
    )
  }, [projects, search])

  const openCreate = (): void => {
    const project = emptyProject()
    form.setFieldsValue(project)
    setFormMode(project.mode)
    setFormPostAction(project.postAction)
    setEditing(true)
  }

  const openEdit = (project: BuildProject): void => {
    form.setFieldsValue(project)
    setFormMode(project.mode)
    setFormPostAction(project.postAction)
    setEditing(true)
  }

  const saveProject = async (): Promise<void> => {
    const values = await form.validateFields()
    setSaving(true)
    try {
      const current = form.getFieldsValue(true)
      const original = projects.find((item) => item.id === current.id)
      const project: BuildProject = {
        ...(original ?? emptyProject()),
        ...values,
        imageTags: (values.imageTags ?? []).map((tag) => tag.trim()).filter(Boolean),
        postRunPorts: (values.postRunPorts ?? []).map((item) => item.trim()).filter(Boolean),
        postRunEnv: (values.postRunEnv ?? []).map((item) => item.trim()).filter(Boolean),
        updatedAt: new Date().toISOString()
      }
      await unwrap(window.api.saveBuildProject(project))
      message.success('项目已保存')
      setEditing(false)
      await loadProjects()
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const deleteProject = (project: BuildProject): void => {
    confirmDanger('删除镜像制作项目', `确定删除项目「${project.name}」吗？其构建记录也会一并删除，但项目目录中的文件不会被删除。`, async () => {
      try {
        await unwrap(window.api.removeBuildProject(project.id))
        message.success('项目已删除')
        await loadProjects()
      } catch (error) {
        message.error(errorMessage(error))
      }
    })
  }

  const chooseDirectory = async (): Promise<void> => {
    try {
      const dir = await unwrap(window.api.chooseBuildDirectory())
      form.setFieldValue('directory', dir)
      if (!form.getFieldValue('name')) {
        form.setFieldValue('name', dir.split(/[\\/]/).filter(Boolean).pop() || '镜像项目')
      }
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const chooseScript = async (): Promise<void> => {
    try {
      const file = await unwrap(window.api.chooseBuildScript())
      form.setFieldValue('scriptPath', file)
      if (!form.getFieldValue('name')) {
        form.setFieldValue('name', file.split(/[\\/]/).filter(Boolean).pop() || '镜像项目')
      }
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const openFiles = async (project: BuildProject, tab: EditableFile): Promise<void> => {
    setFileProject(project)
    setFileTab(tab)
    setFileContent('')
    setFileLoading(true)
    try {
      const content = await unwrap(window.api.readBuildFile(project.id, tab))
      setFileContent(content)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setFileLoading(false)
    }
  }

  const switchFileTab = async (tab: EditableFile): Promise<void> => {
    setFileTab(tab)
    if (!fileProject) return
    setFileLoading(true)
    try {
      const content = await unwrap(window.api.readBuildFile(fileProject.id, tab))
      setFileContent(content)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setFileLoading(false)
    }
  }

  const saveFile = async (): Promise<void> => {
    if (!fileProject) return
    setFileSaving(true)
    try {
      await unwrap(window.api.writeBuildFile(fileProject.id, fileTab, fileContent))
      message.success('文件已保存（原文件已备份为 .bak）')
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setFileSaving(false)
    }
  }

  const openLog = (project: BuildProject): void => {
    if (building) {
      message.warning('请先停止当前构建任务')
      return
    }
    setLogProject(project)
    setBuildLog('')
    void loadRecords(project.id)
  }

  const startBuild = async (overrides?: BuildArgItem[]): Promise<void> => {
    if (!logProject) return
    setBuildLog('')
    const jobId = newJobId('build')
    buildJobRef.current = jobId
    setBuilding(true)
    try {
      await unwrap(window.api.startBuild(jobId, logProject.id, overrides))
      setBuildLog((previous) => previous || `开始构建 ${logProject.name}...\n`)
    } catch (error) {
      buildJobRef.current = ''
      setBuilding(false)
      message.error(errorMessage(error))
    }
  }

  const openBuildArgs = (): void => {
    if (!logProject) return
    setTempArgs(logProject.buildArgs.map((item) => ({ ...item })))
    setBuildArgsOpen(true)
  }

  const cleanBuildCache = (): void => {
    confirmDanger('清理构建缓存', '确认清理全部 Docker 构建缓存？下次构建可能需要重新下载依赖层。', async () => {
      setCacheBusy(true)
      try {
        const results = await unwrap(window.api.runCleanup(['buildCache']))
        const detail = results.find((item) => item.name === 'buildCache' || item.name.toLowerCase().includes('build'))
        message.success(`构建缓存已清理${detail?.detail ? `：${detail.detail}` : ''}`)
      } catch (error) {
        message.error(errorMessage(error))
      } finally {
        setCacheBusy(false)
      }
    })
  }

  const stopBuild = async (): Promise<void> => {
    const jobId = buildJobRef.current
    if (!jobId) return
    try {
      await unwrap(window.api.cancelBuild(jobId))
      message.info('已发送取消构建请求')
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const clearRecords = (): void => {
    if (!logProject) return
    confirmDanger('清空构建记录', `确定清空项目「${logProject.name}」的全部构建记录吗？`, async () => {
      try {
        await unwrap(window.api.clearBuildRecords(logProject.id))
        message.success('构建记录已清空')
        await loadRecords(logProject.id)
      } catch (error) {
        message.error(errorMessage(error))
      }
    })
  }

  const columns: TableColumnsType<BuildProject> = [
    {
      title: '项目名称',
      dataIndex: 'name',
      width: 180,
      render: (value: string, row) => (
        <Space direction="vertical" size={0}>
          <Text strong>{value}</Text>
          <Text type="secondary" className="mono" style={{ fontSize: 11 }}>
            {row.id.slice(0, 12)}
          </Text>
        </Space>
      )
    },
    {
      title: '项目目录',
      dataIndex: 'directory',
      ellipsis: true,
      render: (value: string) => (
        <Tooltip title={value}>
          <span className="mono">{value || '-'}</span>
        </Tooltip>
      )
    },
    {
      title: '构建方式',
      dataIndex: 'mode',
      width: 110,
      render: (value: string) =>
        value === 'script' ? <Tag icon={<CodeOutlined />}>自定义脚本</Tag> : <Tag color="blue">Dockerfile</Tag>
    },
    {
      title: '目标镜像',
      dataIndex: 'imageTags',
      width: 220,
      render: (value: string[]) =>
        value?.length ? (
          <Space size={[0, 4]} wrap>
            {value.slice(0, 3).map((tag) => <Tag key={tag}>{tag}</Tag>)}
            {value.length > 3 && <Tag>+{value.length - 3}</Tag>}
          </Space>
        ) : (
          <Text type="secondary">由脚本决定</Text>
        )
    },
    {
      title: '最近构建',
      dataIndex: 'lastBuildAt',
      width: 180,
      render: (value: string, row) =>
        value ? (
          <Space direction="vertical" size={0}>
            <Text style={{ fontSize: 12 }}>{formatTime(value)}</Text>
            <Tag color={row.lastBuildOk ? 'success' : 'error'} style={{ marginInlineEnd: 0 }}>
              {row.lastBuildOk ? '成功' : '失败/取消'}
            </Tag>
          </Space>
        ) : (
          <Text type="secondary">尚未构建</Text>
        )
    },
    {
      title: '操作',
      key: 'actions',
      width: 260,
      fixed: 'right',
      render: (_value, row) => (
        <Space size={2} wrap>
          <Tooltip title="一键制作镜像">
            <Button type="primary" size="small" icon={<PlayCircleOutlined />} onClick={() => openLog(row)}>
              制作
            </Button>
          </Tooltip>
          <Tooltip title="编辑 Dockerfile">
            <Button size="small" icon={<FileTextOutlined />} onClick={() => void openFiles(row, 'dockerfile')} />
          </Tooltip>
          <Tooltip title="编辑 .dockerignore">
            <Button size="small" icon={<BuildOutlined />} onClick={() => void openFiles(row, 'dockerignore')} />
          </Tooltip>
          {row.mode === 'script' && (
            <Tooltip title="查看构建脚本">
              <Button size="small" icon={<CodeOutlined />} onClick={() => void openFiles(row, 'script')} />
            </Tooltip>
          )}
          <Tooltip title="构建记录">
            <Button size="small" icon={<HistoryOutlined />} onClick={() => openLog(row)} />
          </Tooltip>
          <Tooltip title="编辑项目">
            <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(row)} />
          </Tooltip>
          <Tooltip title="删除项目">
            <Button size="small" danger icon={<DeleteOutlined />} onClick={() => deleteProject(row)} />
          </Tooltip>
        </Space>
      )
    }
  ]

  const recordColumns: TableColumnsType<BuildRecord> = [
    {
      title: '时间',
      dataIndex: 'time',
      width: 170,
      render: (value: string) => formatTime(value)
    },
    {
      title: '结果',
      dataIndex: 'ok',
      width: 110,
      render: (ok: boolean, row) => (
        <Tag color={ok ? 'success' : row.cancelled ? 'warning' : 'error'}>
          {ok ? '成功' : row.cancelled ? '已取消' : '失败'}
        </Tag>
      )
    },
    {
      title: '耗时',
      dataIndex: 'durationMs',
      width: 100,
      render: (value: number) => `${(value / 1000).toFixed(1)}s`
    },
    {
      title: '镜像',
      dataIndex: 'tags',
      ellipsis: true,
      render: (value: string[]) => value?.join(', ') || '-'
    },
    {
      title: '操作',
      key: 'actions',
      width: 90,
      render: (_value, row) => (
        <Button size="small" icon={<EyeOutlined />} onClick={() => setViewRecord(row)}>
          日志
        </Button>
      )
    }
  ]

  return (
    <div className="page page-fill">
      <div className="page-header">
        <div>
          <h2 className="page-title">镜像制作项目</h2>
          <Text type="secondary">管理本机项目目录，编辑 Dockerfile 或自定义脚本，一键构建镜像</Text>
        </div>
        <div className="toolbar">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="搜索项目 / 目录 / 镜像"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            style={{ width: 240 }}
          />
          <Button icon={<ReloadOutlined />} onClick={() => void loadProjects()}>
            刷新
          </Button>
          <Button loading={cacheBusy} icon={<DeleteOutlined />} onClick={cleanBuildCache}>
            清理构建缓存
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            新建项目
          </Button>
        </div>
      </div>

      <ListTable<BuildProject>
        rowKey="id"
        columns={columns}
        dataSource={filtered}
        loading={loading}
        size="middle"
        scroll={{ x: 1200 }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
      />

      <Modal
        title={editing && form.getFieldValue('id') && projects.some((item) => item.id === form.getFieldValue('id')) ? '编辑项目' : '新建镜像制作项目'}
        open={editing}
        onCancel={() => setEditing(false)}
        onOk={() => void saveProject()}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        width={760}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" initialValues={emptyProject()} preserve={false}>
          <Form.Item name="id" hidden><Input /></Form.Item>
          <Form.Item name="name" label="项目名称" rules={[{ required: true, message: '请输入项目名称' }]}>
            <Input placeholder="例如：my-web-app" />
          </Form.Item>
          <Form.Item
            name="directory"
            label="项目文件目录"
            extra="可选择 Windows 路径，也可直接填写 WSL 路径（如 /home/dev/app）"
            rules={[{ required: true, message: '请选择或填写项目目录' }]}
          >
            <Input
              placeholder="C:\Users\dev\projects\my-app"
              suffix={<Button type="link" size="small" icon={<FolderOpenOutlined />} onClick={() => void chooseDirectory()}>选择目录</Button>}
            />
          </Form.Item>

          <Form.Item name="mode" label="构建方式">
            <Radio.Group
              value={formMode}
              onChange={(event) => setFormMode(event.target.value)}
              options={[
                { value: 'dockerfile', label: 'Dockerfile 构建' },
                { value: 'script', label: '自定义脚本构建' }
              ]}
            />
          </Form.Item>

          {formMode === 'dockerfile' ? (
            <Form.Item name="dockerfileName" label="Dockerfile 文件名" extra="相对于项目目录，也可填写绝对路径">
              <Input placeholder="Dockerfile" />
            </Form.Item>
          ) : (
            <>
              <Form.Item
                name="scriptPath"
                label="构建脚本路径"
                extra="支持 .sh（WSL Bash）、.bat/.cmd、.ps1；镜像标签会作为参数传给脚本"
                rules={[{ required: true, message: '请选择或填写构建脚本' }]}
              >
                <Input
                  placeholder="C:\Users\dev\projects\my-app\build.sh"
                  suffix={<Button type="link" size="small" icon={<FolderOpenOutlined />} onClick={() => void chooseScript()}>选择脚本</Button>}
                />
              </Form.Item>
              <Form.Item name="scriptArgs" label="脚本附加参数">
                <Input placeholder="例如：--prod" />
              </Form.Item>
            </>
          )}

          <Form.Item
            name="imageTags"
            label="目标镜像标签"
            extra="Dockerfile 模式必填，可填写多个标签；脚本模式可选，仅用于记录与构建后操作"
          >
            <Select mode="tags" tokenSeparators={[',', ' ']} placeholder="输入后回车，例如 myapp:latest" />
          </Form.Item>

          <Form.List name="buildArgs">
            {(fields, { add, remove }) => (
              <>
                {fields.map((field) => (
                  <Space key={field.key} align="baseline" style={{ display: 'flex' }}>
                    <Form.Item {...field} name={[field.name, 'key']} noStyle><Input placeholder="参数名，如 VERSION" style={{ width: 200 }} /></Form.Item>
                    <Form.Item {...field} name={[field.name, 'value']} noStyle><Input placeholder="参数值" style={{ width: 240 }} /></Form.Item>
                    <Button type="link" danger onClick={() => remove(field.name)}>移除</Button>
                  </Space>
                ))}
                <Form.Item>
                  <Button type="dashed" onClick={() => add({ key: '', value: '' })} icon={<PlusOutlined />}>添加 build-arg</Button>
                </Form.Item>
              </>
            )}
          </Form.List>

          <Space size={16} style={{ display: 'flex' }} wrap>
            <Form.Item name="target" label="构建阶段 (--target)"><Input placeholder="可选，如 builder" style={{ width: 220 }} /></Form.Item>
            <Form.Item name="platform" label="目标平台 (--platform)"><Input placeholder="可选，如 linux/amd64" style={{ width: 220 }} /></Form.Item>
          </Space>
          <Space size={32}>
            <Form.Item name="noCache" label="不使用缓存 (--no-cache)" valuePropName="checked"><Switch /></Form.Item>
            <Form.Item name="pull" label="拉取最新基础镜像 (--pull)" valuePropName="checked"><Switch /></Form.Item>
          </Space>

          <Form.Item name="postAction" label="构建完成后">
            <Radio.Group
              value={formPostAction}
              onChange={(event) => setFormPostAction(event.target.value)}
              options={[
                { value: 'none', label: '无操作' },
                { value: 'run', label: '启动容器' },
                { value: 'push', label: '推送镜像' }
              ]}
            />
          </Form.Item>
          {formPostAction === 'run' && (
            <>
              <Form.Item name="postRunName" label="容器名称" extra="留空则自动生成"><Input placeholder="my-app" /></Form.Item>
              <Form.Item name="postRunPorts" label="端口映射"><Select mode="tags" placeholder="输入后回车，例如 8080:80" /></Form.Item>
              <Form.Item name="postRunEnv" label="环境变量"><Select mode="tags" placeholder="输入后回车，例如 NODE_ENV=production" /></Form.Item>
            </>
          )}
          {formPostAction === 'push' && (
            <Form.Item name="postPushImage" label="推送目标" extra="留空则推送到第一个目标镜像标签，需提前登录仓库">
              <Input placeholder="registry.example.com/myapp:latest" />
            </Form.Item>
          )}
        </Form>
      </Modal>

      <Drawer
        title={fileProject ? `${fileProject.name} · 构建文件` : '构建文件'}
        open={Boolean(fileProject)}
        onClose={() => setFileProject(null)}
        width={760}
        extra={<Button type="primary" loading={fileSaving} onClick={() => void saveFile()}>保存文件</Button>}
      >
        <Tabs
          activeKey={fileTab}
          onChange={(key) => void switchFileTab(key as EditableFile)}
          items={[
            {
              key: 'dockerfile',
              label: 'Dockerfile',
              children: (
                <>
                  <Space style={{ marginBottom: 8 }} wrap>
                    <Text type="secondary">快速模板：</Text>
                    <Select
                      placeholder="选择模板填充"
                      style={{ width: 240 }}
                      options={buildTemplates.map((item) => ({ value: item.key, label: item.name }))}
                      onChange={(key) => {
                        const template = buildTemplates.find((item) => item.key === key)
                        if (template) {
                          Modal.confirm({
                            title: '填充模板',
                            content: `用「${template.name}」模板覆盖当前 Dockerfile 内容？`,
                            onOk: () => setFileContent(template.dockerfile)
                          })
                        }
                      }}
                    />
                  </Space>
                  <TextArea
                    className="mono"
                    value={fileContent}
                    onChange={(event) => setFileContent(event.target.value)}
                    disabled={fileLoading}
                    rows={22}
                    spellCheck={false}
                    placeholder="# 在此编写 Dockerfile"
                  />
                </>
              )
            },
            {
              key: 'dockerignore',
              label: '.dockerignore',
              children: (
                <>
                  <Button style={{ marginBottom: 8 }} onClick={() => setFileContent(defaultDockerignore)}>
                    填入推荐模板
                  </Button>
                  <TextArea
                    className="mono"
                    value={fileContent}
                    onChange={(event) => setFileContent(event.target.value)}
                    disabled={fileLoading}
                    rows={22}
                    spellCheck={false}
                    placeholder="# 构建时忽略的文件"
                  />
                </>
              )
            },
            {
              key: 'script',
              label: '构建脚本',
              children: (
                <>
                  <Paragraph type="secondary">
                    脚本由自定义方式执行（.sh 走 WSL Bash，.bat/.cmd 走 cmd，.ps1 走 PowerShell）。脚本内可调用 docker build，镜像标签会作为参数传入。
                  </Paragraph>
                  <TextArea
                    className="mono"
                    value={fileContent}
                    onChange={(event) => setFileContent(event.target.value)}
                    disabled={fileLoading}
                    rows={20}
                    spellCheck={false}
                  />
                </>
              )
            }
          ]}
        />
      </Drawer>

      <Drawer
        title={logProject ? `制作镜像 · ${logProject.name}` : '制作镜像'}
        open={Boolean(logProject)}
        onClose={() => {
          if (building) {
            message.warning('构建进行中，请先停止任务')
            return
          }
          setLogProject(null)
        }}
        width={860}
        extra={
          <Space>
            {!building && logProject?.mode === 'dockerfile' && (
              <Button icon={<CodeOutlined />} onClick={openBuildArgs}>本次构建参数</Button>
            )}
            {building ? (
              <Button danger icon={<StopOutlined />} onClick={() => void stopBuild()}>停止构建</Button>
            ) : (
              <Button type="primary" icon={<PlayCircleOutlined />} onClick={() => void startBuild()}>开始制作</Button>
            )}
            <Button icon={<ReloadOutlined />} onClick={() => logProject && void loadRecords(logProject.id)}>刷新记录</Button>
          </Space>
        }
      >
        <Paragraph type="secondary">
          构建上下文：{logProject?.directory || '-'} · 方式：
          {logProject?.mode === 'script' ? logProject.scriptPath : (logProject?.dockerfileName || 'Dockerfile')}
        </Paragraph>
        <TextArea
          className="mono build-log"
          value={buildLog}
          readOnly
          rows={14}
          placeholder="构建输出将在此实时显示"
        />
        <div style={{ marginTop: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text strong>构建记录</Text>
          <Button size="small" danger icon={<DeleteOutlined />} onClick={clearRecords}>清空记录</Button>
        </div>
        <ListTable<BuildRecord>
          rowKey="id"
          columns={recordColumns}
          dataSource={records}
          loading={recordLoading}
          size="small"
          pagination={{ pageSize: 5 }}
          style={{ marginTop: 8 }}
        />
      </Drawer>

      <Modal
        title="本次构建参数（不修改项目配置）"
        open={buildArgsOpen}
        onOk={() => {
          setBuildArgsOpen(false)
          void startBuild(tempArgs)
        }}
        onCancel={() => setBuildArgsOpen(false)}
        okText="使用此参数构建"
        cancelText="取消"
        width={640}
      >
        <Paragraph type="secondary">
          此处修改仅作用于本次构建，不会覆盖项目里已保存的 build-arg。留空的参数名会被忽略。
        </Paragraph>
        {tempArgs.map((item, index) => (
          <Space key={index} align="baseline" style={{ display: 'flex', marginBottom: 8 }}>
            <Input
              placeholder="参数名，如 VERSION"
              value={item.key}
              onChange={(event) => setTempArgs((previous) => previous.map((arg, i) => i === index ? { ...arg, key: event.target.value } : arg))}
              style={{ width: 200 }}
            />
            <Input
              placeholder="参数值"
              value={item.value}
              onChange={(event) => setTempArgs((previous) => previous.map((arg, i) => i === index ? { ...arg, value: event.target.value } : arg))}
              style={{ width: 300 }}
            />
            <Button type="link" danger onClick={() => setTempArgs((previous) => previous.filter((_, i) => i !== index))}>移除</Button>
          </Space>
        ))}
        <Button
          type="dashed"
          icon={<PlusOutlined />}
          onClick={() => setTempArgs((previous) => [...previous, { key: '', value: '' }])}
        >
          添加 build-arg
        </Button>
      </Modal>

      <Modal
        title="构建日志"
        open={Boolean(viewRecord)}
        onCancel={() => setViewRecord(null)}
        footer={
          <Space>
            <Button onClick={() => setViewRecord(null)}>关闭</Button>
            <Button
              type="primary"
              icon={<RobotOutlined />}
              disabled={!viewRecord}
              onClick={() => {
                if (!viewRecord) return
                const content = [
                  `项目：${viewRecord.projectName}`,
                  `时间：${formatTime(viewRecord.time)}`,
                  `结果：${viewRecord.ok ? '成功' : viewRecord.cancelled ? '已取消' : '失败'}`,
                  `模式：${viewRecord.mode === 'script' ? '自定义脚本' : 'Dockerfile'}`,
                  `标签：${viewRecord.tags.join(', ')}`,
                  '',
                  '构建日志：',
                  viewRecord.log || '（无输出）'
                ].join('\n')
                setViewRecord(null)
                analyzeWithAi(`构建日志 · ${viewRecord.projectName}`, content)
              }}
            >
              AI 分析日志
            </Button>
          </Space>
        }
        width={820}
      >
        {viewRecord && (
          <>
            <Paragraph type="secondary">
              {formatTime(viewRecord.time)} · 耗时 {(viewRecord.durationMs / 1000).toFixed(1)}s · {viewRecord.mode === 'script' ? '自定义脚本' : 'Dockerfile'}
            </Paragraph>
            <pre className="inspect-pre mono">{viewRecord.log || '（无输出）'}</pre>
          </>
        )}
      </Modal>
    </div>
  )
}
