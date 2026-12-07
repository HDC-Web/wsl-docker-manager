import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button, Result, Typography } from 'antd'

const { Paragraph, Text } = Typography

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
  info: string
}

/**
 * 渲染错误兜底：任何子树在渲染 / 生命周期中抛出的异常都会显示在这里，
 * 而不是让整个窗口变成白屏。同时把错误写入 localStorage 便于事后排查。
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, info: '' }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const detail = info.componentStack ?? ''
    this.setState({ info: detail })
    try {
      const logs: string[] = []
      try {
        const raw = localStorage.getItem('wdm-render-errors') || '[]'
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed)) logs.push(...parsed.map((item) => String(item)))
      } catch { /* 忽略历史日志损坏 */ }
      logs.push(`[${new Date().toISOString()}] ${error.message}\n${detail}`)
      localStorage.setItem('wdm-render-errors', JSON.stringify(logs.slice(-10)))
    } catch { /* 存储不可用时静默 */ }
  }

  private handleReload = (): void => {
    this.setState({ error: null, info: '' })
    window.location.reload()
  }

  private handleReset = (): void => {
    this.setState({ error: null, info: '' })
  }

  render(): ReactNode {
    const { error, info } = this.state
    if (!error) return this.props.children
    return (
      <Result
        status="error"
        title="界面渲染出错"
        subTitle="已阻止整页白屏。下面是错误详情，可据此排查或反馈。"
        extra={[
          <Button type="primary" key="reload" onClick={this.handleReload}>重新加载</Button>,
          <Button key="reset" onClick={this.handleReset}>重试渲染</Button>
        ]}
      >
        <Paragraph>
          <Text type="danger" code>{error.message}</Text>
        </Paragraph>
        {info && (
          <Paragraph style={{ maxHeight: 240, overflow: 'auto', textAlign: 'left' }}>
            <Text code style={{ fontSize: 11, whiteSpace: 'pre-wrap' }}>{info}</Text>
          </Paragraph>
        )}
      </Result>
    )
  }
}
