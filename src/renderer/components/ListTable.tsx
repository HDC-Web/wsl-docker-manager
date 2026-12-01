import { useEffect, useMemo, useRef, useState } from 'react'
import { Table } from 'antd'
import type { TableProps } from 'antd'

interface ListTableProps<RecordType> extends TableProps<RecordType> {
  /** 多表格页面首次显示时，为表格底部预留的窗口空间 */
  bottomReserve?: number
  /** 表格内容区最小高度，避免窗口过小时表格被压没 */
  minBodyHeight?: number
}

/**
 * 列表表格容器：自动计算表格内容区高度，让表头固定在顶部、分页固定在底部，
 * 仅数据行在表格内部滚动。父容器采用 `page-fill` 弹性布局时测量最准确。
 */
export default function ListTable<RecordType extends object>({
  bottomReserve = 24,
  minBodyHeight = 160,
  pagination,
  scroll,
  ...tableProps
}: ListTableProps<RecordType>): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const [bodyHeight, setBodyHeight] = useState<number | undefined>(undefined)
  const hasPagination = pagination !== false && pagination !== undefined

  // 调用方普遍把 pagination 作为内联对象传入，每次渲染都是新引用；若 pageSize
  // 固定写成 10，用户切换每页条数后会被下一次渲染重置。改为本组件持有该值，
  // 仅在首次挂载时读取调用方给的默认值，之后始终以用户的选择为准。
  const initialPageSize = useRef<number>(
    !pagination ? 10 : (pagination.pageSize ?? pagination.defaultPageSize ?? 10)
  )
  const [pageSize, setPageSize] = useState<number>(initialPageSize.current)

  const mergedPagination = useMemo(() => {
    if (!pagination) return false
    return {
      ...pagination,
      pageSize,
      onShowSizeChange: (current: number, size: number) => {
        setPageSize(size)
        pagination.onShowSizeChange?.(current, size)
      }
    }
  }, [pagination, pageSize])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let frame = 0

    const measure = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const rect = host.getBoundingClientRect()
        // 固定高度页面用容器实测高度；多表格页面按首次可见位置计算，避免分页落到窗口外。
        const available = host.closest('.page-fill') && rect.height > 120
          ? rect.height
          : window.innerHeight - Math.max(0, rect.top) - bottomReserve
        const tableHeader = host.querySelector('.ant-table-header')?.getBoundingClientRect().height ?? 39
        const pager = hasPagination
          ? host.querySelector('.ant-pagination')?.getBoundingClientRect().height ?? 56
          : 0
        const next = Math.max(minBodyHeight, Math.floor(available - tableHeader - pager - 8))
        setBodyHeight((prev) => (prev !== undefined && Math.abs(prev - next) < 2 ? prev : next))
      })
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    const timer = window.setTimeout(measure, 250)
    window.addEventListener('resize', measure)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.clearTimeout(timer)
      window.removeEventListener('resize', measure)
    }
  }, [hasPagination, minBodyHeight, bottomReserve, tableProps.loading, tableProps.dataSource])

  return (
    <div ref={hostRef} className="list-table-host">
      <Table<RecordType> {...tableProps} pagination={mergedPagination} scroll={{ ...scroll, y: bodyHeight }} />
    </div>
  )
}
