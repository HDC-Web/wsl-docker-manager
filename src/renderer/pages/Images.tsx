import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, App as AntApp, Button, Drawer, Input, Modal, Space, Tag, Tooltip, Typography } from 'antd'
import type { TableColumnsType } from 'antd'
import {
  ClearOutlined,
  CloudUploadOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  UploadOutlined
} from '@ant-design/icons'
import { confirmDanger, errorMessage, formatBytes, formatTime, newJobId, unwrap } from '../lib'
import type { DockerImage } from '../../shared/types'
import ListTable from '../components/ListTable'
import { useDockerRefresh } from '../useDockerRefresh'

const { Text } = Typography

function formatInspect(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

/** 同一镜像可能有多个标签，表格行键必须包含仓库与标签。 */
function imageKey(image: DockerImage): string {
  return `${image.id}-${image.repository}-${image.tag}`
}

export default function ImagesPage(): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [images, setImages] = useState<DockerImage[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [slowLoad, setSlowLoad] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [pullOpen, setPullOpen] = useState(false)
  const [pullRef, setPullRef] = useState('')
  const [pullOutput, setPullOutput] = useState('')
  const [pulling, setPulling] = useState(false)
  const [detailOpen, setDetailOpen] = useState(false)
  const [detail, setDetail] = useState<DockerImage | null>(null)
  const [inspectText, setInspectText] = useState('')
  const [inspectLoading, setInspectLoading] = useState(false)
  const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([])
  const [pushOpen, setPushOpen] = useState(false)
  const [pushTarget, setPushTarget] = useState<DockerImage | null>(null)
  const [pushUser, setPushUser] = useState('')
  const [pushPassword, setPushPassword] = useState('')
  const [pushOutput, setPushOutput] = useState('')
  const [pushing, setPushing] = useState(false)

  const pullJobIdRef = useRef<string>('')
  const pullUnsubRef = useRef<(() => void) | null>(null)
  const pushJobIdRef = useRef<string>('')
  const pushUnsubRef = useRef<(() => void) | null>(null)

  // 返回 -1 表示失败，其余为镜像数量；silent 用于后台自动重试，不重复弹出错误提示。
  const loadImages = useCallback(async (silent = false): Promise<number> => {
    setLoading(true)
    setLoadError('')
    setSlowLoad(false)
    const slowTimer = setTimeout(() => setSlowLoad(true), 2500)
    try {
      const list = await unwrap(window.api.listImages())
      const data = list ?? []
      setImages(data)
      return data.length
    } catch (error) {
      const text = errorMessage(error)
      setLoadError(text)
      if (!silent) message.error(text)
      return -1
    } finally {
      clearTimeout(slowTimer)
      setSlowLoad(false)
      setLoading(false)
    }
  }, [message])

  // 后端已针对冷启动做短退避重试，页面不再叠加 3.5s / 6s 的长等待。
  useEffect(() => {
    void loadImages()
  }, [loadImages])

  useDockerRefresh(() => void loadImages(true), ['images'])

  // 镜像被删除或标签变化后，移除已失效的勾选
  useEffect(() => {
    const keys = new Set(images.map(imageKey))
    setSelectedRowKeys((current) => current.filter((key) => keys.has(key)))
  }, [images])

  // 关闭拉取弹窗或拉取结束时：取消事件订阅并停止后台任务
  const closePullStream = useCallback(async (): Promise<void> => {
    const unsubscribe = pullUnsubRef.current
    pullUnsubRef.current = null
    if (unsubscribe) unsubscribe()

    const jobId = pullJobIdRef.current
    pullJobIdRef.current = ''
    setPulling(false)
    if (jobId) {
      try {
        await unwrap(window.api.stopJob(jobId))
      } catch (error) {
        message.error(errorMessage(error))
      }
    }
  }, [message])

  useEffect(() => {
    return () => {
      const unsubscribe = pullUnsubRef.current
      if (unsubscribe) unsubscribe()
      const jobId = pullJobIdRef.current
      if (jobId) {
        void unwrap(window.api.stopJob(jobId)).catch((error: unknown) => message.error(errorMessage(error)))
      }
      const pushUnsub = pushUnsubRef.current
      if (pushUnsub) pushUnsub()
      const pushJobId = pushJobIdRef.current
      if (pushJobId) {
        void unwrap(window.api.stopJob(pushJobId)).catch((error: unknown) => message.error(errorMessage(error)))
      }
    }
  }, [message])

  const handlePullClose = (): void => {
    void closePullStream()
    setPullOpen(false)
    setPullOutput('')
  }

  const startPull = async (): Promise<void> => {
    const reference = pullRef.trim()
    if (!reference) {
      message.warning('请输入镜像引用')
      return
    }
    const jobId = newJobId('pull')
    pullJobIdRef.current = jobId
    const previousUnsub = pullUnsubRef.current
    if (previousUnsub) previousUnsub()
    pullUnsubRef.current = window.api.onEvent((event) => {
      if (event.type !== 'progress' || event.jobId !== jobId) return
      if (event.done) {
        const unsubscribe = pullUnsubRef.current
        pullUnsubRef.current = null
        if (unsubscribe) unsubscribe()
        if (pullJobIdRef.current !== jobId) return
        pullJobIdRef.current = ''
        setPulling(false)
        const succeeded = event.data.includes('代码 0')
        if (succeeded) {
          message.success(`镜像 ${reference} 拉取完成`)
          void loadImages()
        } else {
          message.error(`镜像 ${reference} 拉取失败：${event.data}`)
        }
        return
      }
      if (event.data) setPullOutput((current) => current + event.data)
    })
    setPullOutput('')
    setPulling(true)
    try {
      await unwrap(window.api.pullImage(jobId, reference))
    } catch (error) {
      if (pullJobIdRef.current === jobId) {
        message.error(errorMessage(error))
        await closePullStream()
      }
    }
  }

  const closePushStream = useCallback(async (): Promise<void> => {
    const unsubscribe = pushUnsubRef.current
    pushUnsubRef.current = null
    if (unsubscribe) unsubscribe()
    const jobId = pushJobIdRef.current
    pushJobIdRef.current = ''
    setPushing(false)
    if (jobId) {
      try {
        await unwrap(window.api.stopJob(jobId))
      } catch (error) {
        message.error(errorMessage(error))
      }
    }
  }, [message])

  const handlePushClose = (): void => {
    void closePushStream()
    setPushOpen(false)
    setPushTarget(null)
    setPushOutput('')
    setPushUser('')
    setPushPassword('')
  }

  const openPush = (image: DockerImage): void => {
    if (image.repository === '<none>' || image.tag === '<none>') {
      message.warning('悬空镜像没有可推送的标签，请先为它打标签')
      return
    }
    setPushTarget(image)
    setPushOpen(true)
    setPushOutput('')
    setPushUser('')
    setPushPassword('')
  }

  const startPush = async (): Promise<void> => {
    if (!pushTarget) return
    const reference = `${pushTarget.repository}:${pushTarget.tag}`
    const jobId = newJobId('push')
    pushJobIdRef.current = jobId
    const previousUnsub = pushUnsubRef.current
    if (previousUnsub) previousUnsub()
    pushUnsubRef.current = window.api.onEvent((event) => {
      if (event.type !== 'progress' || event.jobId !== jobId) return
      if (event.done) {
        const unsubscribe = pushUnsubRef.current
        pushUnsubRef.current = null
        if (unsubscribe) unsubscribe()
        if (pushJobIdRef.current !== jobId) return
        pushJobIdRef.current = ''
        setPushing(false)
        const succeeded = event.data.includes('代码 0')
        if (succeeded) {
          message.success(`镜像 ${reference} 推送完成`)
          void closePushStream()
          setPushOpen(false)
          setPushTarget(null)
          setPushPassword('')
        } else {
          message.error(`推送失败：${event.data}。如仓库未登录，可填写用户名/密码后重试。`)
        }
        return
      }
      if (event.data) setPushOutput((current) => current + event.data)
    })
    setPushOutput('')
    setPushing(true)
    try {
      await unwrap(window.api.pushImage(
        jobId,
        reference,
        pushUser.trim() || undefined,
        pushPassword || undefined
      ))
    } catch (error) {
      if (pushJobIdRef.current === jobId) {
        message.error(`${errorMessage(error)}。可填写用户名/密码后重试。`)
        await closePushStream()
      }
    }
  }

  const batchRemove = (): void => {
    const selected = images.filter((image) => selectedRowKeys.includes(imageKey(image)))
    const occupied = selected.filter((image) => image.containers > 0)
    const targets = selected
      .filter((image) => image.containers === 0)
      .map((image) => {
        const dangling = image.repository === '<none>' || image.tag === '<none>'
        return {
          reference: dangling ? image.id : `${image.repository}:${image.tag}`,
          force: dangling
        }
      })
    if (targets.length === 0) {
      message.warning('选中的镜像均被容器占用，已跳过')
      return
    }
    confirmDanger(
      '批量删除镜像',
      `将删除 ${targets.length} 个未被容器占用的镜像，此操作不可恢复。${
        occupied.length ? `\n已跳过 ${occupied.length} 个被容器占用的镜像。` : ''
      }`,
      async () => {
        try {
          const result = await unwrap(window.api.removeImages(targets))
          setSelectedRowKeys([])
          if (result.failed.length) {
            message.warning(
              `已删除 ${result.deleted.length} 个，失败 ${result.failed.length} 个：${result.failed[0].error}`
            )
          } else {
            message.success(`已删除 ${result.deleted.length} 个镜像`)
          }
          await loadImages()
        } catch (error) {
          message.error(errorMessage(error))
        }
      }
    )
  }

  const exportImage = async (image: DockerImage): Promise<void> => {
    try {
      const filePath = await unwrap(window.api.chooseSaveFile(`${image.repository}-${image.tag}.tar`))
      await unwrap(window.api.saveImage(image.id, filePath))
      message.success(`镜像已导出到 ${filePath}`)
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const importImage = async (): Promise<void> => {
    try {
      const filePath = await unwrap(window.api.chooseOpenFile())
      await unwrap(window.api.loadImage(filePath))
      message.success('镜像导入成功')
      await loadImages()
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const removeImage = (image: DockerImage): void => {
    const isDangling = image.repository === '<none>' || image.tag === '<none>'
    const reference = isDangling ? image.id : `${image.repository}:${image.tag}`
    confirmDanger(
      '删除镜像',
      isDangling
        ? `确定删除悬空镜像 ${image.id.slice(0, 12)}？此操作不可恢复。`
        : `确定删除镜像 ${reference}（${image.id.slice(0, 12)}）？若同一镜像存在多个标签，仅删除此标签引用。`,
      async () => {
        try {
          await unwrap(window.api.removeImage(reference, isDangling))
          message.success('镜像已删除')
          await loadImages()
        } catch (error) {
          message.error(errorMessage(error))
        }
      }
    )
  }

  const pruneImages = (): void => {
    confirmDanger('清理悬空镜像', '将删除所有未被容器引用的悬空镜像，此操作不可恢复。', async () => {
      try {
        const result = await unwrap(window.api.pruneImages())
        message.success(`清理完成：${result || '无悬空镜像'}`)
        await loadImages()
      } catch (error) {
        message.error(errorMessage(error))
      }
    })
  }

  const openDetail = async (image: DockerImage): Promise<void> => {
    setDetail(image)
    setDetailOpen(true)
    setInspectText('')
    setInspectLoading(true)
    try {
      const raw = await unwrap(window.api.inspectImage(image.id))
      setInspectText(formatInspect(raw))
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setInspectLoading(false)
    }
  }

  const filteredImages = useMemo(() => {
    const text = keyword.trim().toLowerCase()
    if (!text) return images
    return images.filter((image) =>
      `${image.repository} ${image.tag} ${image.id}`.toLowerCase().includes(text)
    )
  }, [images, keyword])

  const columns: TableColumnsType<DockerImage> = [
    {
      title: '仓库',
      dataIndex: 'repository',
      key: 'repository',
      ellipsis: true,
      render: (value: string) => <Text>{value || '<none>'}</Text>
    },
    {
      title: '标签',
      dataIndex: 'tag',
      key: 'tag',
      width: 130,
      render: (value: string) => <Tag>{value || '<none>'}</Tag>
    },
    {
      title: 'ID',
      dataIndex: 'id',
      key: 'id',
      width: 150,
      render: (value: string) => <Text className="mono" copyable={{ text: value }}>{value.slice(0, 12)}</Text>
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 170,
      render: (value: string) => formatTime(value)
    },
    {
      title: '大小',
      key: 'size',
      width: 110,
      sorter: (a, b) => a.sizeBytes - b.sizeBytes,
      render: (_, record) => formatBytes(record.sizeBytes)
    },
    {
      title: '容器数',
      dataIndex: 'containers',
      key: 'containers',
      width: 90,
      align: 'center',
      render: (count: number) => <Tag color={count > 0 ? 'blue' : 'default'}>{count}</Tag>
    },
    {
      title: '操作',
      key: 'actions',
      width: 320,
      fixed: 'right',
      render: (_, record) => (
        <Space size={2}>
          <Button type="link" size="small" icon={<EyeOutlined />} onClick={() => void openDetail(record)}>
            详情
          </Button>
          <Button type="link" size="small" icon={<DownloadOutlined />} onClick={() => void exportImage(record)}>
            导出
          </Button>
          <Button type="link" size="small" icon={<CloudUploadOutlined />} onClick={() => openPush(record)}>
            推送
          </Button>
          <Button type="link" size="small" danger icon={<DeleteOutlined />} onClick={() => removeImage(record)}>
            删除
          </Button>
        </Space>
      )
    }
  ]

  return (
    <div className="page page-fill">
      <div className="page-header">
        <h2 className="page-title">镜像管理</h2>
        <div className="toolbar">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="搜索仓库 / 标签 / ID"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            style={{ width: 240 }}
          />
          <Tooltip title="刷新列表">
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void loadImages()}>
              刷新
            </Button>
          </Tooltip>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setPullOpen(true)}>
            拉取镜像
          </Button>
          <Button icon={<UploadOutlined />} onClick={() => void importImage()}>
            导入镜像
          </Button>
          <Button
            danger
            icon={<DeleteOutlined />}
            disabled={selectedRowKeys.length === 0 || loading}
            onClick={batchRemove}
          >
            批量删除{selectedRowKeys.length ? ` (${selectedRowKeys.length})` : ''}
          </Button>
          <Button icon={<ClearOutlined />} onClick={pruneImages}>
            清理悬空镜像
          </Button>
        </div>
      </div>

      <ListTable<DockerImage>
        rowKey={imageKey}
        rowSelection={{
          selectedRowKeys,
          onChange: (keys) => setSelectedRowKeys(keys.map(String)),
          getCheckboxProps: (record) => ({
            disabled: record.containers > 0,
            title: record.containers > 0 ? '镜像被容器占用，批量删除会跳过' : undefined
          })
        }}
        columns={columns}
        dataSource={filteredImages}
        loading={{
          spinning: loading,
          tip: slowLoad
            ? '正在读取 Docker 镜像数据，请稍候…'
            : '正在加载镜像列表…'
        }}
        locale={{
          emptyText: loading ? (
            <span>正在读取镜像列表…</span>
          ) : loadError ? (
            <Alert
              type="error"
              showIcon
              message="镜像列表加载失败"
              description={
                <Space direction="vertical" size={8}>
                  <span>{loadError}</span>
                  <Button size="small" onClick={() => void loadImages()}>重新加载</Button>
                </Space>
              }
            />
          ) : keyword ? (
            <Space direction="vertical" size={8}>
              <span>没有匹配“{keyword}”的镜像</span>
              <Button size="small" onClick={() => setKeyword('')}>清除搜索</Button>
            </Space>
          ) : (
            <Space direction="vertical" size={8}>
              <span>暂无镜像。若 WSL 正在启动，请稍候，或手动重新加载。</span>
              <Button size="small" icon={<ReloadOutlined />} onClick={() => void loadImages()}>
                重新加载
              </Button>
            </Space>
          )
        }}
        scroll={{ x: 1000 }}
        pagination={{
          pageSize: 10,
          showSizeChanger: true,
          showTotal: (total) => `共 ${total} 个镜像`
        }}
      />

      <Modal
        title="拉取镜像"
        open={pullOpen}
        width={680}
        maskClosable={!pulling}
        closable={!pulling}
        onCancel={handlePullClose}
        footer={
          <Space>
            <Button onClick={handlePullClose}>{pulling ? '停止并关闭' : '关闭'}</Button>
            {pulling ? (
              <Button danger onClick={() => void closePullStream()}>
                停止拉取
              </Button>
            ) : (
              <Button type="primary" disabled={!pullRef.trim()} onClick={() => void startPull()}>
                开始拉取
              </Button>
            )}
          </Space>
        }
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <div>
            <Text>镜像引用</Text>
            <Input
              className="mono"
              placeholder="例如 nginx:latest"
              value={pullRef}
              disabled={pulling}
              onChange={(event) => setPullRef(event.target.value)}
              onPressEnter={() => void startPull()}
            />
          </div>
          {pullOutput && (
            <pre className="inspect-pre" style={{ maxHeight: 300 }}>
              {pullOutput}
            </pre>
          )}
          {!pullOutput && <Text className="muted">拉取进度将在此处实时显示。</Text>}
        </Space>
      </Modal>

      <Modal
        title={pushTarget ? `推送镜像 - ${pushTarget.repository}:${pushTarget.tag}` : '推送镜像'}
        open={pushOpen}
        width={680}
        maskClosable={!pushing}
        closable={!pushing}
        onCancel={handlePushClose}
        footer={
          <Space>
            <Button onClick={handlePushClose}>{pushing ? '停止并关闭' : '关闭'}</Button>
            {pushing ? (
              <Button danger onClick={() => void closePushStream()}>停止推送</Button>
            ) : (
              <Button
                type="primary"
                icon={<CloudUploadOutlined />}
                onClick={() => void startPush()}
              >
                开始推送
              </Button>
            )}
          </Space>
        }
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Alert
            type="info"
            showIcon
            message={`将按原始标签 ${pushTarget?.repository}:${pushTarget?.tag} 推送到镜像仓库`}
            description="如 WSL 已执行 docker login，账号密码可留空；否则请临时填写，仅用于本次登录，不会保存。"
          />
          <Space style={{ width: '100%' }} size={12}>
            <Input
              style={{ width: '45%' }}
              placeholder="仓库用户名（可选）"
              value={pushUser}
              disabled={pushing}
              onChange={(event) => setPushUser(event.target.value)}
            />
            <Input.Password
              style={{ width: '45%' }}
              placeholder="仓库密码（可选）"
              value={pushPassword}
              disabled={pushing}
              onChange={(event) => setPushPassword(event.target.value)}
            />
          </Space>
          {pushOutput ? (
            <pre className="inspect-pre" style={{ maxHeight: 300 }}>{pushOutput}</pre>
          ) : (
            <Text className="muted">推送进度将在此处实时显示。</Text>
          )}
        </Space>
      </Modal>

      <Drawer
        title={detail ? `镜像详情 - ${detail.repository}:${detail.tag}` : '镜像详情'}
        open={detailOpen}
        width={720}
        onClose={() => setDetailOpen(false)}
        destroyOnClose
      >
        {inspectLoading ? (
          <Text className="muted">加载中...</Text>
        ) : (
          <pre className="inspect-pre">{inspectText}</pre>
        )}
      </Drawer>
    </div>
  )
}
