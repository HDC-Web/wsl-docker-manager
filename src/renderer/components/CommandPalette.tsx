import { useEffect, useMemo, useRef, useState } from 'react'
import { App as AntApp, Empty, Input, Modal, Space, Tag, Typography } from 'antd'
import {
  AppstoreOutlined,
  BuildOutlined,
  BulbOutlined,
  ClusterOutlined,
  CloudServerOutlined,
  ClockCircleOutlined,
  ContainerOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  DesktopOutlined,
  FileTextOutlined,
  CodeOutlined,
  HistoryOutlined,
  QuestionCircleOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SettingOutlined,
  SwapOutlined
} from '@ant-design/icons'
import type { InputRef } from 'antd'
import type { ThemeMode } from '../../shared/types'
import { errorMessage, unwrap } from '../lib'
import { t, useI18n } from '../i18n'

const { Text } = Typography

export type PalettePageKey =
  | 'dashboard' | 'images' | 'scan' | 'containers' | 'networks' | 'volumes'
  | 'compose' | 'builds' | 'cleanup' | 'tasks' | 'wsl' | 'wslFiles' | 'wslTerminal' | 'history' | 'settings' | 'manual' | 'ai'

interface PaletteProps {
  open: boolean
  onClose: () => void
  onNavigate: (key: PalettePageKey) => void
  onThemeChange: (theme: ThemeMode) => void
  onCheckConnection: () => void
  onRefresh: () => void
}

interface Command {
  id: string
  title: string
  keywords: string
  group: 'navigation' | 'action' | 'theme' | 'resource'
  icon: React.ReactNode
  run: () => void
}

const navigation: Array<{ key: PalettePageKey; labelKey: string; icon: React.ReactNode; keywords: string }> = [
  { key: 'dashboard', labelKey: 'nav.dashboard', icon: <DashboardOutlined />, keywords: 'overview stats 总览 监控' },
  { key: 'ai', labelKey: 'nav.ai', icon: <BulbOutlined />, keywords: 'assistant chat 助手' },
  { key: 'images', labelKey: 'nav.images', icon: <AppstoreOutlined />, keywords: 'image 镜像' },
  { key: 'scan', labelKey: 'nav.scan', icon: <SafetyCertificateOutlined />, keywords: 'trivy vulnerability security 漏洞 安全' },
  { key: 'containers', labelKey: 'nav.containers', icon: <ContainerOutlined />, keywords: 'container 容器' },
  { key: 'networks', labelKey: 'nav.networks', icon: <ClusterOutlined />, keywords: 'network 网络' },
  { key: 'volumes', labelKey: 'nav.volumes', icon: <DatabaseOutlined />, keywords: 'volume 数据卷' },
  { key: 'compose', labelKey: 'nav.compose', icon: <CloudServerOutlined />, keywords: 'compose project 编排' },
  { key: 'builds', labelKey: 'nav.builds', icon: <BuildOutlined />, keywords: 'dockerfile build 镜像制作' },
  { key: 'cleanup', labelKey: 'nav.cleanup', icon: <DeleteOutlined />, keywords: 'clean prune 清理' },
  { key: 'tasks', labelKey: 'nav.tasks', icon: <ClockCircleOutlined />, keywords: 'cron schedule 定时' },
  { key: 'wsl', labelKey: 'nav.wsl', icon: <DesktopOutlined />, keywords: 'distro config vhd 子系统' },
  { key: 'wslFiles', labelKey: 'nav.wslFiles', icon: <FileTextOutlined />, keywords: 'file upload download 文件 上传 下载 目录' },
  { key: 'wslTerminal', labelKey: 'nav.wslTerminal', icon: <CodeOutlined />, keywords: 'shell command terminal 命令 终端 提示符' },
  { key: 'history', labelKey: 'nav.history', icon: <HistoryOutlined />, keywords: 'log 操作 历史' },
  { key: 'settings', labelKey: 'nav.settings', icon: <SettingOutlined />, keywords: 'config preference 设置' },
  { key: 'manual', labelKey: 'nav.manual', icon: <QuestionCircleOutlined />, keywords: 'help docs 手册 帮助' }
]

const groupLabels: Record<Command['group'], string> = {
  navigation: 'palette.groupNavigation',
  action: 'palette.groupAction',
  theme: 'palette.groupTheme',
  resource: 'palette.groupResource'
}

export default function CommandPalette({
  open, onClose, onNavigate, onThemeChange, onCheckConnection, onRefresh
}: PaletteProps): React.JSX.Element {
  useI18n()
  const { message } = AntApp.useApp()
  const [keyword, setKeyword] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [resources, setResources] = useState<Command[]>([])
  const inputRef = useRef<InputRef>(null)

  useEffect(() => {
    if (!open) return
    setKeyword('')
    setActiveIndex(0)
    window.setTimeout(() => inputRef.current?.focus(), 60)
    void loadResources()
  }, [open])

  const loadResources = async (): Promise<void> => {
    const items: Command[] = []
    try {
      const containers = await unwrap(window.api.listContainers(true))
      for (const item of containers.slice(0, 20)) {
        items.push({
          id: `resource-container-${item.id}`,
          title: item.name || item.id,
          keywords: `container 容器 ${item.image}`,
          group: 'resource',
          icon: <ContainerOutlined />,
          run: () => onNavigate('containers')
        })
      }
    } catch { /* 命令面板资源搜索允许部分来源失败 */ }
    try {
      const images = await unwrap(window.api.listImages())
      for (const item of images.slice(0, 20)) {
        items.push({
          id: `resource-image-${item.id}-${item.tag}`,
          title: `${item.repository}:${item.tag}`,
          keywords: `image 镜像 ${item.repository}`,
          group: 'resource',
          icon: <AppstoreOutlined />,
          run: () => onNavigate('images')
        })
      }
    } catch { /* 忽略 */ }
    try {
      const projects = await unwrap(window.api.listCompose())
      for (const item of projects.slice(0, 20)) {
        items.push({
          id: `resource-compose-${item.name}`,
          title: item.name,
          keywords: `compose 编排 ${item.configFiles}`,
          group: 'resource',
          icon: <CloudServerOutlined />,
          run: () => onNavigate('compose')
        })
      }
    } catch { /* 忽略 */ }
    try {
      const distros = await unwrap(window.api.listWsl())
      for (const item of distros.slice(0, 20)) {
        items.push({
          id: `resource-wsl-${item.name}`,
          title: item.name,
          keywords: `wsl distro 发行版 子系统`,
          group: 'resource',
          icon: <DesktopOutlined />,
          run: () => onNavigate('wsl')
        })
      }
    } catch { /* 忽略 */ }
    setResources(items)
  }

  const changeLanguage = async (language: 'zh' | 'en'): Promise<void> => {
    try {
      const settings = await unwrap(window.api.getSettings())
      await unwrap(window.api.saveSettings({ ...settings, language }))
      window.dispatchEvent(new CustomEvent('palette-language-changed', { detail: language }))
      onClose()
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const commands = useMemo<Command[]>(() => {
    const navCommands: Command[] = navigation.map((item) => ({
      id: `nav-${item.key}`,
      title: t(item.labelKey),
      keywords: `${item.keywords} ${item.labelKey}`,
      group: 'navigation',
      icon: item.icon,
      run: () => onNavigate(item.key)
    }))
    const actionCommands: Command[] = [
      {
        id: 'action-check',
        title: t('common.checkConnection'),
        keywords: 'docker check connection 检测 连接',
        group: 'action',
        icon: <ReloadOutlined />,
        run: () => { onCheckConnection(); onClose() }
      },
      {
        id: 'action-refresh',
        title: t('common.refresh'),
        keywords: 'refresh reload 刷新',
        group: 'action',
        icon: <ReloadOutlined />,
        run: () => { onRefresh(); onClose() }
      },
      {
        id: 'action-ai',
        title: t('palette.openAi'),
        keywords: 'ai assistant chat 助手 对话',
        group: 'action',
        icon: <BulbOutlined />,
        run: () => { window.dispatchEvent(new CustomEvent('floating-ai-open')); onClose() }
      },
      {
        id: 'action-language-zh',
        title: t('palette.languageZh'),
        keywords: 'chinese language 中文 语言',
        group: 'action',
        icon: <SwapOutlined />,
        run: () => void changeLanguage('zh')
      },
      {
        id: 'action-language-en',
        title: t('palette.languageEn'),
        keywords: 'english language 英文 语言',
        group: 'action',
        icon: <SwapOutlined />,
        run: () => void changeLanguage('en')
      }
    ]
    const themeCommands: Command[] = ([
      ['light', t('palette.themeLight')],
      ['dark', t('palette.themeDark')],
      ['system', t('palette.themeSystem')]
    ] as Array<[ThemeMode, string]>).map(([mode, label]) => ({
      id: `theme-${mode}`,
      title: label,
      keywords: `theme ${mode} 主题 浅色 深色 跟随系统`,
      group: 'theme',
      icon: <BulbOutlined />,
      run: () => { onThemeChange(mode); onClose() }
    }))
    const settingTabs: Array<[string, string]> = [
      ['connection', t('palette.tabConnection')],
      ['general', t('palette.tabGeneral')],
      ['keepAlive', t('palette.tabKeepAlive')],
      ['desktop', t('palette.tabDesktop')],
      ['contexts', t('palette.tabContexts')],
      ['backup', t('备份与恢复')],
      ['update', t('自动更新')],
      ['aiProviders', t('palette.tabAiProviders')],
      ['aiParams', t('palette.tabAiParams')]
    ]
    const settingCommands: Command[] = settingTabs.map(([tab, label]) => ({
      id: `settings-${tab}`,
      title: `${t('nav.settings')} · ${label}`,
      keywords: `settings ${tab} 设置`,
      group: 'action',
      icon: <SettingOutlined />,
      run: () => {
        onNavigate('settings')
        window.setTimeout(() => window.dispatchEvent(new CustomEvent('settings-open-tab', { detail: tab })), 80)
        onClose()
      }
    }))
    return [...navCommands, ...actionCommands, ...themeCommands, ...settingCommands, ...resources]
  }, [resources, onNavigate, onThemeChange, onCheckConnection, onClose, onRefresh])

  const filtered = useMemo(() => {
    const text = keyword.trim().toLowerCase()
    if (!text) return commands
    return commands.filter((item) => `${item.title} ${item.keywords}`.toLowerCase().includes(text))
  }, [commands, keyword])

  useEffect(() => {
    if (activeIndex >= filtered.length) setActiveIndex(0)
  }, [filtered.length, activeIndex])

  const runAt = (index: number): void => {
    const command = filtered[index]
    if (!command) return
    command.run()
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => (index + 1) % Math.max(filtered.length, 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => (index - 1 + Math.max(filtered.length, 1)) % Math.max(filtered.length, 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      runAt(activeIndex)
    }
  }

  const grouped = useMemo(() => {
    const result: Array<[Command['group'], Command[]]> = []
    for (const group of ['navigation', 'action', 'theme', 'resource'] as Command['group'][]) {
      const items = filtered.filter((item) => item.group === group).slice(0, group === 'resource' ? 12 : 30)
      if (items.length > 0) result.push([group, items])
    }
    return result
  }, [filtered])

  let flatIndex = -1

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      title={null}
      width={680}
      style={{ top: 80 }}
      bodyStyle={{ padding: 0 }}
      destroyOnHidden
    >
      <div className="command-palette">
        <Input
          ref={inputRef}
          size="large"
          allowClear
          bordered={false}
          prefix={<SearchOutlined />}
          placeholder={t('palette.placeholder')}
          value={keyword}
          onChange={(event) => { setKeyword(event.target.value); setActiveIndex(0) }}
          onKeyDown={onKeyDown}
          className="command-palette-input"
        />
        <div className="command-palette-list">
          {filtered.length === 0 ? (
            <Empty description={t('palette.empty')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
          ) : grouped.map(([group, items]) => (
            <div key={group} className="command-palette-group">
              <div className="command-palette-group-title">{t(groupLabels[group])}</div>
              {items.map((item) => {
                flatIndex += 1
                const index = flatIndex
                return (
                  <button
                    type="button"
                    key={item.id}
                    className={`command-palette-item${index === activeIndex ? ' active' : ''}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => item.run()}
                  >
                    <span className="command-palette-icon">{item.icon}</span>
                    <span className="command-palette-title">{item.title}</span>
                    <Text type="secondary" className="command-palette-id">{item.id}</Text>
                  </button>
                )
              })}
            </div>
          ))}
        </div>
        <div className="command-palette-footer">
          <Space size={8}>
            <Tag>↑ ↓ {t('palette.select')}</Tag>
            <Tag>Enter {t('palette.execute')}</Tag>
            <Tag>Esc {t('common.close')}</Tag>
          </Space>
        </div>
      </div>
    </Modal>
  )
}

