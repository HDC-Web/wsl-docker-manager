import { useCallback, useEffect, useState } from 'react'
import { App as AntApp, Button, Empty, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { OperationRecord } from '../../shared/types'
import { confirmDanger, errorMessage, formatTime, unwrap } from '../lib'
import ListTable from '../components/ListTable'

const { Text } = Typography

function timeValue(value: string): number {
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? 0 : parsed
}

export default function HistoryPage(): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [records, setRecords] = useState<OperationRecord[]>([])
  const [loading, setLoading] = useState(false)
  const [clearing, setClearing] = useState(false)

  const loadHistory = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const data = await unwrap(window.api.listHistory())
      setRecords([...data].sort((a, b) => timeValue(b.time) - timeValue(a.time)))
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => {
    void loadHistory()
  }, [loadHistory])

  const handleClear = (): void => {
    confirmDanger('清空操作历史', '确认清空全部操作历史记录？此操作不可恢复。', async () => {
      setClearing(true)
      try {
        await unwrap(window.api.clearHistory())
        message.success('操作历史已清空')
        await loadHistory()
      } catch (error) {
        message.error(errorMessage(error))
      } finally {
        setClearing(false)
      }
    })
  }

  const columns: ColumnsType<OperationRecord> = [
    {
      title: '时间',
      dataIndex: 'time',
      key: 'time',
      width: 180,
      render: (value: string) => formatTime(value)
    },
    {
      title: '操作',
      dataIndex: 'action',
      key: 'action',
      width: 140,
      render: (value: string) => <Text strong>{value}</Text>
    },
    {
      title: '目标',
      dataIndex: 'target',
      key: 'target',
      ellipsis: true,
      render: (value: string) => <Text className="mono" title={value}>{value || '-'}</Text>
    },
    {
      title: '结果',
      dataIndex: 'ok',
      key: 'ok',
      width: 90,
      render: (value: boolean) =>
        value ? <Tag color="success">成功</Tag> : <Tag color="error">失败</Tag>
    },
    {
      title: '详情',
      dataIndex: 'detail',
      key: 'detail',
      ellipsis: true,
      render: (value: string) => <Text className="mono" title={value}>{value || '-'}</Text>
    }
  ]

  return (
    <div className="page page-fill">
      <div className="page-header">
        <h2 className="page-title">操作历史</h2>
        <div className="toolbar">
          <Button onClick={() => void loadHistory()}>刷新</Button>
          <Button danger loading={clearing} onClick={handleClear}>
            清空历史
          </Button>
        </div>
      </div>

      {!loading && records.length === 0 ? (
        <div className="page-header">
          <Empty description="暂无操作历史记录" />
        </div>
      ) : (
        <ListTable<OperationRecord>
          rowKey="id"
          columns={columns}
          dataSource={records}
          loading={loading}
          pagination={{ pageSize: 10, showSizeChanger: false, showTotal: (total) => `共 ${total} 条` }}
        />
      )}
    </div>
  )
}
