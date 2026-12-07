import { useCallback, useEffect, useState } from 'react'
import { App as AntApp, Badge, Button, Space, Tooltip } from 'antd'
import { CloseOutlined, RobotOutlined } from '@ant-design/icons'
import type { AiAnalysisContext } from '../../shared/types'
import { errorMessage, unwrap } from '../lib'
import AiChatPanel from './AiChatPanel'

interface FloatingAiProps {
  onNavigateSettings: () => void
  currentPage?: string
}

export default function FloatingAi({ onNavigateSettings, currentPage }: FloatingAiProps): React.JSX.Element {
  const { message } = AntApp.useApp()
  const [open, setOpen] = useState(false)
  const [context, setContext] = useState<AiAnalysisContext | null>(null)
  const [hasModel, setHasModel] = useState(false)

  const refreshAvailability = useCallback(async (): Promise<void> => {
    try {
      const config = await unwrap(window.api.getAiConfig())
      const available = config.providers.some(
        (provider) => provider.enabled && provider.selectedModels.length > 0
      )
      setHasModel(available)
    } catch {
      setHasModel(false)
    }
  }, [])

  useEffect(() => {
    void refreshAvailability()
    // 面板打开时重新检测，确保新配置的模型立即生效
    if (open) void refreshAvailability()
  }, [open, refreshAvailability])

  // 监听全局分析跳转：任意页面调用 analyzeWithAi 时打开悬浮面板并带入内容
  useEffect(() => {
    const handler = (event: Event): void => {
      const detail = (event as CustomEvent<AiAnalysisContext | undefined>).detail
      if (detail) setContext(detail)
      setOpen(true)
    }
    window.addEventListener('floating-ai-open', handler)
    return () => window.removeEventListener('floating-ai-open', handler)
  }, [])

  const openPanel = (): void => {
    setContext(null)
    setOpen(true)
  }

  const handleNavigateSettings = (): void => {
    setOpen(false)
    onNavigateSettings()
  }

  return (
    <>
      <Tooltip title={hasModel ? '打开 AI 助手' : '尚未配置模型，点击设置'}>
        <button
          type="button"
          className="floating-ai-button"
          onClick={openPanel}
          aria-label="打开 AI 助手"
        >
          <Badge dot={!hasModel} offset={[-4, 4]}>
            <RobotOutlined />
          </Badge>
        </button>
      </Tooltip>

      {open && (
        <div className="floating-ai-panel" role="dialog" aria-label="AI 助手">
          <div className="floating-ai-panel-header">
            <Space>
              <RobotOutlined style={{ color: '#1677ff' }} />
              <span>AI 助手</span>
            </Space>
            <button
              type="button"
              className="floating-ai-close"
              aria-label="关闭 AI 助手"
              onClick={() => setOpen(false)}
            >
              <CloseOutlined />
            </button>
          </div>
          <div className="floating-ai-body">
            <AiChatPanel
              compact
              pendingContext={context}
              onContextConsumed={() => setContext(null)}
              onNavigateSettings={handleNavigateSettings}
              currentPage={currentPage}
            />
          </div>
          {!hasModel && (
            <div className="floating-ai-hint">
              <Space>
                <span>尚未配置可用模型。</span>
                <Button size="small" type="link" onClick={handleNavigateSettings}>前往设置</Button>
              </Space>
            </div>
          )}
        </div>
      )}
    </>
  )
}
