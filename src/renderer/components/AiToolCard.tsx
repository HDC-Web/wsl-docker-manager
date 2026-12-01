import { useState } from 'react'
import { Button, Space, Tag, Tooltip, Typography } from 'antd'
import {
  CheckCircleFilled,
  CloseCircleFilled,
  LoadingOutlined,
  StopOutlined,
  ThunderboltFilled
} from '@ant-design/icons'
import type { AiToolCall } from '../../shared/types'

const { Text } = Typography

interface AiToolCardProps {
  tool: AiToolCall
  onStop?: (toolId: string) => void
}

export default function AiToolCard({ tool, onStop }: AiToolCardProps): React.JSX.Element {
  const [expanded, setExpanded] = useState(true)
  const running = tool.status === 'running'

  const status = {
    running: (
      <Tag icon={<LoadingOutlined />} color="processing" style={{ margin: 0 }}>
        执行中
      </Tag>
    ),
    done: (
      <Tag icon={<CheckCircleFilled />} color="success" style={{ margin: 0 }}>
        完成
      </Tag>
    ),
    failed: (
      <Tag icon={<CloseCircleFilled />} color="error" style={{ margin: 0 }}>
        失败
      </Tag>
    ),
    stopped: (
      <Tag icon={<StopOutlined />} color="warning" style={{ margin: 0 }}>
        已停止
      </Tag>
    )
  }[tool.status]

  const outputLines = tool.output.split('\n').filter((line) => line.trim()).length

  return (
    <div className={`ai-tool-card ${tool.status}`}>
      <div className="ai-tool-head">
        <span className="ai-tool-icon"><ThunderboltFilled /></span>
        <div className="ai-tool-title">
          <Text code className="ai-tool-command">{tool.command}</Text>
          {tool.reason && (
            <Text type="secondary" className="ai-tool-reason">
              {tool.reason}
            </Text>
          )}
          <Space size={4} wrap style={{ marginTop: 4 }}>
            {tool.allowed && (
              <Tag color="success" style={{ margin: 0 }}>
                白名单
              </Tag>
            )}
            {tool.risk && (
              <Tag color={tool.risk === 'low' ? 'success' : 'warning'} style={{ margin: 0 }}>
                {tool.risk === 'low' ? '只读低风险' : '需关注'}
              </Tag>
            )}
          </Space>
        </div>
        <div className="ai-tool-actions">
          {status}
          {tool.output && (
            <Tooltip title={expanded ? '收起输出' : '展开输出'}>
              <Button type="text" size="small" onClick={() => setExpanded((value) => !value)}>
                {expanded ? '收起' : `输出${outputLines ? ` ${outputLines} 行` : ''}`}
              </Button>
            </Tooltip>
          )}
          {running && onStop && (
            <Tooltip title="停止命令并结束本轮对话">
              <Button
                type="text"
                size="small"
                danger
                icon={<StopOutlined />}
                onClick={() => onStop(tool.id)}
              >
                停止
              </Button>
            </Tooltip>
          )}
        </div>
      </div>
      {expanded && tool.plan && tool.plan.length > 0 && (
        <div className="ai-tool-plan">
          <Text type="secondary">执行计划</Text>
          <ol>
            {tool.plan.map((step, index) => (
              <li key={`${index}-${step}`}>{step}</li>
            ))}
          </ol>
        </div>
      )}
      {expanded && tool.output && (
        <pre className="ai-tool-output">{tool.output}</pre>
      )}
      {expanded && running && !tool.output && (
        <div className="ai-tool-waiting">正在获取实时数据…</div>
      )}
    </div>
  )
}
