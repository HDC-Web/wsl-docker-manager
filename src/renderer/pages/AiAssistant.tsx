import { Button, Tooltip, Typography } from 'antd'
import { PlusOutlined } from '@ant-design/icons'
import type { AiAnalysisContext } from '../../shared/types'
import AiChatPanel from '../components/AiChatPanel'

const { Text } = Typography

interface AiAssistantProps {
  pendingContext?: AiAnalysisContext | null
  onContextConsumed?: () => void
  onNavigateSettings: () => void
  currentPage?: string
}

export default function AiAssistant({
  pendingContext,
  onContextConsumed,
  onNavigateSettings,
  currentPage
}: AiAssistantProps): React.JSX.Element {
  return (
    <div className="page ai-page">
      <div className="page-header">
        <div>
          <h2 className="page-title">AI 助手</h2>
          <Text className="muted">提问 Docker / WSL 问题，或分析日志与漏洞信息</Text>
        </div>
        <div className="toolbar">
          <Tooltip title="模型服务设置">
            <Button onClick={onNavigateSettings}>模型设置</Button>
          </Tooltip>
        </div>
      </div>
      <AiChatPanel
        pendingContext={pendingContext}
        onContextConsumed={onContextConsumed}
        onNavigateSettings={onNavigateSettings}
        currentPage={currentPage}
      />
    </div>
  )
}
