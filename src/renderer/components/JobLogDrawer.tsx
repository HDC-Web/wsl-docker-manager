import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Drawer } from 'antd'

const MAX_CHARS = 40000
const FLUSH_MS = 120

interface JobLogDrawerProps {
  open: boolean
  title: string
  jobId: string | null
  done: boolean
  notice: string
  onClose: () => void
}

/**
 * 任务日志抽屉。日志先在 ref 中累积，按固定间隔批量刷新，
 * 并按字符数截断，避免大输出把整个页面渲染卡死。
 */
export default function JobLogDrawer({
  open,
  title,
  jobId,
  done,
  notice,
  onClose
}: JobLogDrawerProps): React.JSX.Element {
  const [text, setText] = useState('')
  const bufferRef = useRef<string[]>([])
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flush = (): void => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const value = bufferRef.current.join('')
    setText(value.length > MAX_CHARS ? value.slice(-MAX_CHARS) : value)
  }

  useEffect(() => {
    bufferRef.current = []
    setText('')
    if (!jobId || !open) return
    const unsubscribe = window.api.onEvent((event) => {
      if (event.jobId !== jobId || event.done) return
      if (event.type !== 'log' && event.type !== 'progress') return
      if (!event.data) return
      bufferRef.current.push(event.data)
      if (bufferRef.current.length > 600) bufferRef.current.splice(0, bufferRef.current.length - 300)
      if (!timerRef.current) timerRef.current = setTimeout(flush, FLUSH_MS)
    })
    return () => {
      unsubscribe()
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [jobId, open])

  useEffect(() => {
    if (done) flush()
  }, [done])

  return (
    <Drawer
      title={title || '任务进度'}
      open={open}
      width={560}
      onClose={onClose}
      footer={<Button onClick={onClose}>关闭</Button>}
    >
      {done && notice && <Alert type="info" showIcon message={notice} style={{ marginBottom: 12 }} />}
      <pre className="inspect-pre job-log" style={{ maxHeight: '65vh', whiteSpace: 'pre-wrap' }}>
        {text || '等待任务输出…'}
      </pre>
    </Drawer>
  )
}
