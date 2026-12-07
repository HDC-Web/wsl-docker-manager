import { useEffect, useState } from 'react'
import { App as AntApp, Button, ConfigProvider, Layout, Menu, Space, Spin, Tabs, Tag, Tooltip, Typography, theme as antdTheme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import enUS from 'antd/locale/en_US'
import {
  AppstoreOutlined,
  BuildOutlined,
  BulbOutlined,
  ClusterOutlined,
  CloudServerOutlined,
  ClockCircleOutlined,
  ContainerOutlined,
  DashboardOutlined,
  DeleteOutlined,
  DatabaseOutlined,
  DesktopOutlined,
  FileTextOutlined,
  HistoryOutlined,
  CodeOutlined,
  QuestionCircleOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SettingOutlined
} from '@ant-design/icons'
import { errorMessage, registerConfirm, unwrap } from './lib'
import { setLang, t, useDomI18n, useI18n } from './i18n'
import type { ThemeMode } from '../shared/types'
import { eventRefreshScopes } from '../shared/dockerEvents'
import Dashboard from './pages/Dashboard'
import ImagesPage from './pages/Images'
import ScanPage from './pages/Scan'
import ContainersPage from './pages/Containers'
import NetworksPage from './pages/Networks'
import VolumesPage from './pages/Volumes'
import ComposePage from './pages/Compose'
import BuildProjectsPage from './pages/BuildProjects'
import CleanupPage from './pages/Cleanup'
import TasksPage from './pages/Tasks'
import WslPage from './pages/WslPage'
import WslFiles from './pages/WslFiles'
import WslTerminal from './pages/WslTerminal'
import HistoryPage from './pages/History'
import SettingsPage from './pages/Settings'
import AiAssistant from './pages/AiAssistant'
import FloatingAi from './components/FloatingAi'
import CommandPalette from './components/CommandPalette'
import StarGate from './components/StarGate'
import ManualPage from './pages/Manual'

const { Content, Header, Sider } = Layout
const { Text } = Typography

type PageKey =
  | 'dashboard'
  | 'images'
  | 'scan'
  | 'containers'
  | 'networks'
  | 'volumes'
  | 'compose'
  | 'builds'
  | 'cleanup'
  | 'tasks'
  | 'wsl'
  | 'wslFiles'
  | 'wslTerminal'
  | 'history'
  | 'settings'
  | 'manual'
  | 'ai'

type NavItemDef = { key: PageKey; icon: React.ReactNode; labelKey: string }
type NavGroupDef = { key: string; labelKey: string; children: NavItemDef[] }

/** 左侧导航按使用场景分组：概览 → 容器资源 → 运维安全 → 环境连接 → 系统 */
const navGroups: NavGroupDef[] = [
  {
    key: 'grp-overview',
    labelKey: 'nav.group.overview',
    children: [
      { key: 'dashboard', icon: <DashboardOutlined />, labelKey: 'nav.dashboard' },
      { key: 'ai', icon: <BulbOutlined />, labelKey: 'nav.ai' }
    ]
  },
  {
    key: 'grp-resources',
    labelKey: 'nav.group.resources',
    children: [
      { key: 'containers', icon: <ContainerOutlined />, labelKey: 'nav.containers' },
      { key: 'images', icon: <AppstoreOutlined />, labelKey: 'nav.images' },
      { key: 'networks', icon: <ClusterOutlined />, labelKey: 'nav.networks' },
      { key: 'volumes', icon: <DatabaseOutlined />, labelKey: 'nav.volumes' },
      { key: 'compose', icon: <CloudServerOutlined />, labelKey: 'nav.compose' },
      { key: 'builds', icon: <BuildOutlined />, labelKey: 'nav.builds' }
    ]
  },
  {
    key: 'grp-operations',
    labelKey: 'nav.group.operations',
    children: [
      { key: 'scan', icon: <SafetyCertificateOutlined />, labelKey: 'nav.scan' },
      { key: 'cleanup', icon: <DeleteOutlined />, labelKey: 'nav.cleanup' },
      { key: 'tasks', icon: <ClockCircleOutlined />, labelKey: 'nav.tasks' },
      { key: 'history', icon: <HistoryOutlined />, labelKey: 'nav.history' }
    ]
  },
  {
    key: 'grp-environment',
    labelKey: 'nav.group.environment',
    children: [
      { key: 'wsl', icon: <DesktopOutlined />, labelKey: 'nav.wsl' },
      { key: 'wslFiles', icon: <FileTextOutlined />, labelKey: 'nav.wslFiles' },
      { key: 'wslTerminal', icon: <CodeOutlined />, labelKey: 'nav.wslTerminal' }
    ]
  },
  {
    key: 'grp-system',
    labelKey: 'nav.group.system',
    children: [
      { key: 'settings', icon: <SettingOutlined />, labelKey: 'nav.settings' },
      { key: 'manual', icon: <QuestionCircleOutlined />, labelKey: 'nav.manual' }
    ]
  }
]

const navItems = navGroups.flatMap((group) => group.children)

/** 同一类资源最短刷新间隔，避免事件密集时反复调用 docker ps */
const MIN_REFRESH_INTERVAL = 2000

export default function App(): React.JSX.Element {
  const { message, modal } = AntApp.useApp()
  const { lang, t } = useI18n()
  useDomI18n(lang)
  const menuItems = navGroups.map((group) => ({
    key: group.key,
    type: 'group' as const,
    label: t(group.labelKey),
    children: group.children.map((item) => ({
      key: item.key,
      icon: item.icon,
      label: t(item.labelKey)
    }))
  }))
  const [page, setPage] = useState<PageKey>('dashboard')
  // 已打开的标签；切换标签只改变 activeKey，页面组件保持挂载以保留运行状态
  const [openTabs, setOpenTabs] = useState<PageKey[]>(['dashboard'])
  // null = 正在读取门禁状态；false = 未完成 GitHub Star 校验
  const [gateReady, setGateReady] = useState<boolean | null>(null)
  const [version, setVersion] = useState<string>(t('app.detecting'))
  const [checking, setChecking] = useState(false)
  const [themeMode, setThemeMode] = useState<ThemeMode>('light')
  const [systemDark, setSystemDark] = useState(false)
  const currentLabel = navItems.find((item) => item.key === page)?.labelKey
  const [paletteOpen, setPaletteOpen] = useState(false)

  /** 打开页面：已存在则激活，否则新增标签 */
  const openPage = (key: PageKey): void => {
    setOpenTabs((prev) => (prev.includes(key) ? prev : [...prev, key]))
    setPage(key)
  }

  /** 关闭标签：始终保留至少一个；关闭当前标签后激活相邻标签 */
  const closeTab = (key: PageKey): void => {
    const idx = openTabs.indexOf(key)
    if (idx < 0 || openTabs.length <= 1) return
    const next = openTabs.filter((item) => item !== key)
    setOpenTabs(next)
    if (key === page) setPage(next[Math.min(idx, next.length - 1)])
  }

  // 主题"跟随系统"：监听系统配色变化，解析出实际使用的浅色/深色
  const resolvedTheme: 'light' | 'dark' =
    themeMode === 'system' ? (systemDark ? 'dark' : 'light') : themeMode

  const checkConnection = async (silent = false): Promise<void> => {
    setChecking(true)
    try {
      let info: { version: string; endpoint: string }
      try {
        info = await unwrap(window.api.testConnection())
      } catch {
        // WSL 首次冷启动可能较慢，等待后重试一次
        await new Promise((resolve) => setTimeout(resolve, 1200))
        info = await unwrap(window.api.testConnection())
      }
      setVersion(info.version)
      if (!silent) message.success(`Docker 连接正常，引擎版本 ${info.version}`)
    } catch (error) {
      setVersion('未连接')
      if (!silent) message.error(`连接失败：${errorMessage(error)}`)
    } finally {
      setChecking(false)
    }
  }

  useEffect(() => {
    registerConfirm((title, content, onConfirm) => {
      modal.confirm({
        title,
        content,
        okText: t('common.execute'),
        okType: 'danger',
        cancelText: t('common.cancel'),
        centered: true,
        onOk: async () => {
          await onConfirm()
        }
      })
    })
  }, [modal, t])

  useEffect(() => {
    // 语言在门禁之前加载，保证首次启动提示也跟随用户语言
    void unwrap(window.api.getLanguage())
      .then((lang) => setLang(lang))
      .catch(() => undefined)
    void unwrap(window.api.getSettings())
      .then((settings) => setThemeMode(settings.theme))
      .catch(() => undefined)
    void unwrap(window.api.getStarGateStatus())
      .then((status) => setGateReady(status.verified))
      .catch(() => setGateReady(false))
  }, [])

  useEffect(() => {
    if (gateReady !== true) return
    void checkConnection(true)
  }, [gateReady])

  // docker events：统一解析资源变化并广播给当前页面，避免各页轮询 wsl.exe
  useEffect(() => {
    if (gateReady !== true) return
    let active = true
    let dispose: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const pending = new Set<string>()
    const lastFlush = new Map<string, number>()

    const flush = (): void => {
      timer = undefined
      if (!active || pending.size === 0) return
      const now = Date.now()
      const ready = [...pending].filter((scope) => now - (lastFlush.get(scope) ?? 0) >= MIN_REFRESH_INTERVAL)
      if (ready.length === 0) {
        // 被节流的事件保留在 pending 中，等到间隔结束后再补发一次
        timer = setTimeout(flush, MIN_REFRESH_INTERVAL)
        return
      }
      for (const scope of ready) {
        pending.delete(scope)
        lastFlush.set(scope, now)
      }
      window.dispatchEvent(new CustomEvent('docker-refresh', { detail: ready }))
      if (pending.size > 0 && !timer) timer = setTimeout(flush, MIN_REFRESH_INTERVAL)
    }
    const schedule = (scopes: string[]): void => {
      if (!scopes.length) return
      scopes.forEach((scope) => pending.add(scope))
      if (!timer) timer = setTimeout(flush, 350)
    }

    void unwrap(window.api.getSettings())
      .then((settings) => {
        if (!active || !settings.autoRefresh) return
        dispose = window.api.onEvent((event) => {
          if (event.type !== 'dockerEvent' || event.jobId !== 'docker-events') return
          let payload: Record<string, unknown>
          try {
            payload = JSON.parse(event.data) as Record<string, unknown>
          } catch {
            return
          }
          schedule(eventRefreshScopes(payload))
        })
        void window.api.startDockerEvents('docker-events')
      })
      .catch(() => undefined)

    return () => {
      active = false
      if (timer) clearTimeout(timer)
      dispose?.()
      void window.api.stopJob('docker-events')
    }
  }, [gateReady])

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!media) return
    const update = (): void => setSystemDark(media.matches)
    update()
    media.addEventListener?.('change', update)
    return () => media.removeEventListener?.('change', update)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme
  }, [resolvedTheme])

  // 全局命令面板：Ctrl/Cmd + K 打开，Esc 关闭（面板内部处理 Esc）
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen((value) => !value)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const onLanguageChanged = (event: Event): void => {
      setLang((event as CustomEvent<'zh' | 'en'>).detail)
    }
    window.addEventListener('palette-language-changed', onLanguageChanged)
    return () => window.removeEventListener('palette-language-changed', onLanguageChanged)
  }, [])

  const applyTheme = (theme: ThemeMode): void => {
    setThemeMode(theme)
    void unwrap(window.api.getSettings())
      .then((settings) => window.api.saveSettings({ ...settings, theme }))
      .catch(() => undefined)
  }

  const renderPage = (target: PageKey): React.ReactNode => {
    switch (target) {
      case 'dashboard':
        return <Dashboard onNavigate={(key) => openPage(key as PageKey)} />
      case 'images':
        return <ImagesPage />
      case 'scan':
        return <ScanPage />
      case 'containers':
        return <ContainersPage />
      case 'networks':
        return <NetworksPage />
      case 'volumes':
        return <VolumesPage />
      case 'compose':
        return <ComposePage />
      case 'builds':
        return <BuildProjectsPage />
      case 'cleanup':
        return <CleanupPage />
      case 'tasks':
        return <TasksPage />
      case 'wsl':
        return <WslPage />
      case 'wslFiles':
        return <WslFiles />
      case 'wslTerminal':
        return <WslTerminal />
      case 'history':
        return <HistoryPage />
      case 'manual':
        return <ManualPage />
      case 'ai':
        return <AiAssistant currentPage={target} onNavigateSettings={() => openPage('settings')} />
      case 'settings':
        return (
          <SettingsPage
            onConnectionChanged={() => void checkConnection(true)}
            onThemeChanged={setThemeMode}
          />
        )
      default:
        return null
    }
  }

  const providerTheme = {
    algorithm: resolvedTheme === 'dark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: { colorPrimary: '#1677ff', borderRadius: 6, fontSize: 14 }
  }

  // 首次启动门禁：校验通过前不渲染任何业务界面
  if (gateReady !== true) {
    return (
      <ConfigProvider locale={lang === 'en' ? enUS : zhCN} theme={providerTheme}>
        {gateReady === null
          ? <div className="star-gate"><Spin size="large" /></div>
          : <StarGate onVerified={() => setGateReady(true)} />}
      </ConfigProvider>
    )
  }

  return (
    <ConfigProvider
      locale={lang === 'en' ? enUS : zhCN}
      theme={providerTheme}
    >
      <Layout style={{ minHeight: '100vh', background: 'var(--app-layout-bg)' }}>
        <Sider
          theme={resolvedTheme}
          width={220}
          className="app-sider"
          style={{ background: 'var(--app-surface)', borderRight: '1px solid var(--app-border)' }}
        >
        <div
          style={{
            height: 64,
            display: 'flex',
            alignItems: 'center',
            paddingLeft: 20,
            gap: 8,
            fontWeight: 700,
            fontSize: 16,
            color: 'var(--app-text)',
            borderBottom: '1px solid var(--app-border)'
          }}
        >
          <span style={{ fontSize: 22 }}>🐳</span>
          <span>{t('app.title')}</span>
        </div>
        <Menu
          theme={resolvedTheme}
          mode="inline"
          selectedKeys={[page]}
          items={menuItems}
          onClick={({ key }) => openPage(key as PageKey)}
          style={{ background: 'transparent', borderInlineEnd: 'none', marginTop: 8 }}
        />
      </Sider>
      <Layout>
        <Header
          style={{
            background: 'var(--app-surface)',
            borderBottom: '1px solid var(--app-border)',
            padding: '0 24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}
        >
          <Space size={10}>
            <Text strong>{currentLabel ? t(currentLabel) : ''}</Text>
            <Tag color={version === '未连接' ? 'error' : 'processing'}>Docker {version}</Tag>
          </Space>
          <Space size={10}>
            <Button onClick={() => setPaletteOpen(true)}>{t('palette.placeholder')} (Ctrl+K)</Button>
            <Tooltip title={t('app.recheck')}>
              <Button icon={<ReloadOutlined />} loading={checking} onClick={() => void checkConnection()}>
                {t('common.checkConnection')}
              </Button>
            </Tooltip>
          </Space>
        </Header>
        <Content className="app-content">
          <Tabs
            className="app-tabs"
            type="editable-card"
            hideAdd
            size="small"
            activeKey={page}
            onChange={(key) => setPage(key as PageKey)}
            onEdit={(targetKey, action) => {
              if (action === 'remove' && typeof targetKey === 'string') closeTab(targetKey as PageKey)
            }}
            items={openTabs.map((key) => {
              const def = navItems.find((item) => item.key === key)
              return {
                key,
                label: (
                  <span className="app-tab-label">
                    {def?.icon}
                    <span>{t(def?.labelKey ?? key)}</span>
                  </span>
                ),
                closable: openTabs.length > 1,
                children: <div className="app-tab-pane">{renderPage(key)}</div>
              }
            })}
          />
        </Content>
        </Layout>
      </Layout>
      <FloatingAi currentPage={page} onNavigateSettings={() => openPage('settings')} />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={(key) => openPage(key as PageKey)}
        onThemeChange={applyTheme}
        onCheckConnection={() => void checkConnection()}
        onRefresh={() => window.dispatchEvent(new CustomEvent('docker-refresh', { detail: ['containers', 'images', 'networks', 'volumes', 'compose', 'stats'] }))}
      />
    </ConfigProvider>
  )
}
