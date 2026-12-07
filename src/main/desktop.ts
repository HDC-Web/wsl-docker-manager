import { app, BrowserWindow, Menu, Tray, shell } from 'electron'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { registerIpc } from './ipc'
import { runDocker, stopAllJobs } from './exec'
import { stopAllWslPty } from './wslPty'
import { service } from './service'
import { store } from './store'
import type { AppSettings } from '../shared/types'

const isDev = !app.isPackaged

type ConnectionState = '未检测' | '预热中' | '已就绪' | '连接失败'
type UiLang = 'zh' | 'en'

const stateLabels: Record<ConnectionState, string> = {
  '未检测': 'Not checked',
  '预热中': 'Warming up',
  '已就绪': 'Ready',
  '连接失败': 'Failed'
}

function effectiveLang(): UiLang {
  const mode = store.getSettings().language ?? 'system'
  if (mode !== 'system') return mode
  const preferred = app.getPreferredSystemLanguages?.() ?? []
  return preferred.some((lang) => lang.toLowerCase().startsWith('zh')) ? 'zh' : 'en'
}

function label(en: string, zh: string): string {
  return effectiveLang() === 'en' ? en : zh
}

function stateText(state: string): string {
  return effectiveLang() === 'en' ? (stateLabels[state as ConnectionState] ?? state) : state
}

let tray: Tray | null = null
let trayAvailable = false
let mainWindow: BrowserWindow | null = null
let quitting = false
let dockerState: ConnectionState = '未检测'
let dockerDetail = ''
let wslState = '未检测'
let warming = false
let keepAliveTimer: NodeJS.Timeout | null = null
let wslSession: ChildProcess | null = null
let wslSessionDistro = ''
let wslSessionRestartTimer: NodeJS.Timeout | null = null

function resolveIcon(): string {
  // 打包后图标位于 asar 外的 resources 目录（原生托盘无法读取 asar 内路径）
  const base = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'resources')
  return path.join(base, 'tray.ico')
}

export function isAutoLaunchEnabled(): boolean {
  try {
    return app.getLoginItemSettings().openAtLogin
  } catch {
    return false
  }
}

export function applyAutoLaunch(enabled: boolean): boolean {
  const settings = store.getSettings()
  if (settings.autoLaunch !== enabled) {
    store.setSettings({ ...settings, autoLaunch: enabled })
  }
  app.setLoginItemSettings({ openAtLogin: enabled })
  refreshTrayMenu()
  return isAutoLaunchEnabled()
}

/** 设置页保存时调用：持久化并同步系统级自启状态与托盘菜单。 */
export function applySettingsFromRenderer(settings: AppSettings): AppSettings {
  const next = store.setSettings(settings)
  if (next.autoLaunch !== isAutoLaunchEnabled()) {
    app.setLoginItemSettings({ openAtLogin: next.autoLaunch })
  }
  scheduleKeepAlive()
  syncWslSession()
  refreshTrayMenu()
  return next
}

function updateSettings(partial: Partial<AppSettings>): void {
  const current = store.getSettings()
  const next = { ...current, ...partial }
  store.setSettings(next)
  if (partial.autoLaunch !== undefined && partial.autoLaunch !== current.autoLaunch) {
    app.setLoginItemSettings({ openAtLogin: partial.autoLaunch })
  }
  scheduleKeepAlive()
  syncWslSession()
  refreshTrayMenu()
}

function updateTrayTooltip(): void {
  if (!tray) return
  const detail = dockerDetail ? ` (${dockerDetail.slice(0, 40)})` : ''
  const settings = store.getSettings()
  const session = settings.mode === 'wsl' && settings.keepWslSession
    ? (effectiveLang() === 'en' ? ' · Persistent session on' : ' · 常驻会话已开启')
    : ''
  tray.setToolTip(`WSL Docker Manager · Docker ${stateText(dockerState)}${detail} · WSL ${stateText(wslState)}${session}`)
}

function scheduleKeepAlive(): void {
  if (keepAliveTimer) {
    clearInterval(keepAliveTimer)
    keepAliveTimer = null
  }
  const settings = store.getSettings()
  const minutes = Math.max(0, Math.floor(Number(settings.keepAliveInterval) || 0))
  if (minutes <= 0 || settings.mode !== 'wsl') return
  keepAliveTimer = setInterval(() => {
    if (store.getSettings().mode === 'wsl') void warmupDocker()
  }, minutes * 60 * 1000)
  keepAliveTimer.unref?.()
}

function killProcessTree(child: ChildProcess): void {
  if (!child.pid) return
  try {
    // wsl.exe 会派生同命令行的子进程，只杀父进程会留下孤儿会话。
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      shell: false,
      stdio: 'ignore'
    })
  } catch {
    child.kill()
  }
}

function stopWslSession(): void {
  if (wslSessionRestartTimer) {
    clearTimeout(wslSessionRestartTimer)
    wslSessionRestartTimer = null
  }
  const child = wslSession
  wslSession = null
  wslSessionDistro = ''
  if (child) killProcessTree(child)
}

function scheduleWslSessionRestart(): void {
  if (quitting || wslSessionRestartTimer) return
  const settings = store.getSettings()
  if (settings.mode !== 'wsl' || !settings.keepWslSession) return
  wslSessionRestartTimer = setTimeout(() => {
    wslSessionRestartTimer = null
    syncWslSession()
  }, 1500)
  wslSessionRestartTimer.unref?.()
}

/** 按设置启动/停止常驻 WSL 会话；发行版变化或被 wsl --shutdown 中止时自动重连。 */
function syncWslSession(): void {
  const settings = store.getSettings()
  if (settings.mode !== 'wsl' || !settings.keepWslSession) {
    stopWslSession()
    refreshTrayMenu()
    updateTrayTooltip()
    return
  }

  const distro = settings.distro.trim() || 'Ubuntu-24.04'
  if (wslSession && !wslSession.killed && wslSessionDistro === distro) return
  if (wslSession || wslSessionDistro !== distro) stopWslSession()
  if (wslSessionRestartTimer) {
    clearTimeout(wslSessionRestartTimer)
    wslSessionRestartTimer = null
  }

  const child = spawn('wsl.exe', ['-d', distro, '-e', 'sleep', 'infinity'], {
    windowsHide: true,
    shell: false,
    stdio: 'ignore'
  })
  wslSession = child
  wslSessionDistro = distro
  refreshTrayMenu()
  updateTrayTooltip()

  child.on('error', () => {
    if (wslSession !== child) return
    wslSession = null
    wslSessionDistro = ''
    scheduleWslSessionRestart()
  })
  child.on('exit', () => {
    if (wslSession !== child) return
    wslSession = null
    wslSessionDistro = ''
    refreshTrayMenu()
    updateTrayTooltip()
    scheduleWslSessionRestart()
  })
}

async function refreshWslState(): Promise<void> {
  const target = store.getSettings().distro.trim().toLowerCase()
  try {
    const distros = await service.listWsl()
    const found =
      distros.find((item) => item.name.toLowerCase() === target) ??
      distros.find((item) => item.isDefault)
    wslState = found?.state || '未找到发行版'
  } catch {
    wslState = '检测失败'
  }
  refreshTrayMenu()
  updateTrayTooltip()
}

/** 启动预热：执行一次 docker info，让 WSL / dockerd 尽早进入热状态。 */
export async function warmupDocker(): Promise<boolean> {
  if (warming) return false
  warming = true
  dockerState = '预热中'
  dockerDetail = ''
  refreshTrayMenu()
  updateTrayTooltip()
  try {
    const result = await runDocker(['info', '--format', '{{.ServerVersion}}'], { timeout: 90000 })
    if (result.code !== 0) {
      throw new Error(result.stderr.trim() || result.stdout.trim() || 'Docker info 执行失败')
    }
    const version = result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .pop()
    dockerState = '已就绪'
    dockerDetail = version ?? ''
  } catch (error) {
    dockerState = '连接失败'
    dockerDetail = error instanceof Error ? error.message : String(error)
  } finally {
    warming = false
    refreshTrayMenu()
    updateTrayTooltip()
  }
  void refreshWslState()
  return dockerState === '已就绪'
}

export function showWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

export function hideWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide()
}

export function toggleWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) hideWindow()
  else showWindow()
}

export function quitApp(): void {
  quitting = true
  app.quit()
}

function refreshTrayMenu(): void {
  if (!tray) return
  const settings = store.getSettings()
  const keepAlive = Math.max(0, Math.floor(Number(settings.keepAliveInterval) || 0))
  const statusText = dockerDetail
    ? `${stateText(dockerState)} · ${dockerDetail.slice(0, 30)}`
    : stateText(dockerState)
  const keepAliveOptions = [
    { label: label('Off', '关闭'), value: 0 },
    { label: label('1 min', '1 分钟'), value: 1 },
    { label: label('5 min', '5 分钟'), value: 5 },
    { label: label('10 min', '10 分钟'), value: 10 },
    { label: label('30 min', '30 分钟'), value: 30 }
  ]
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: label('Show / Hide Window', '显示 / 隐藏窗口'), click: () => toggleWindow() },
      { type: 'separator' },
      { label: `Docker: ${statusText}`, enabled: false },
      { label: `WSL: ${stateText(wslState)}`, click: () => void refreshWslState() },
      { label: label('Warm Up Docker', '预热 Docker'), enabled: !warming, click: () => void warmupDocker() },
      { type: 'separator' },
      {
        label: label('Start at Login', '开机自动启动'),
        type: 'checkbox',
        checked: isAutoLaunchEnabled(),
        click: (item) => applyAutoLaunch(item.checked)
      },
      {
        label: label('Minimize to Tray on Close', '关闭窗口时最小化到托盘'),
        type: 'checkbox',
        checked: settings.closeToTray,
        click: (item) => updateSettings({ closeToTray: item.checked })
      },
      {
        label: label('Start Minimized to Tray', '启动时最小化到托盘'),
        type: 'checkbox',
        checked: settings.startMinimized,
        click: (item) => updateSettings({ startMinimized: item.checked })
      },
      {
        label: label('Persistent WSL Session', 'WSL 常驻会话'),
        type: 'checkbox',
        checked: settings.keepWslSession && settings.mode === 'wsl',
        enabled: settings.mode === 'wsl',
        click: (item) => updateSettings({ keepWslSession: item.checked })
      },
      {
        label: label('WSL Keep-Alive Interval', 'WSL 保活间隔'),
        submenu: keepAliveOptions.map((option) => ({
          label: option.label,
          type: 'radio' as const,
          checked: keepAlive === option.value,
          click: () => updateSettings({ keepAliveInterval: option.value })
        }))
      },
      { type: 'separator' },
      { label: label('Quit', '退出'), click: () => quitApp() }
    ])
  )
}

function createTray(): void {
  if (tray) return
  try {
    tray = new Tray(resolveIcon())
    trayAvailable = true
    updateTrayTooltip()
    refreshTrayMenu()
    tray.on('click', () => toggleWindow())
    tray.on('double-click', () => showWindow())
  } catch (error) {
    trayAvailable = false
    tray = null
    console.error('创建系统托盘失败', error)
  }
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    title: 'WSL Docker Manager',
    icon: resolveIcon(),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  mainWindow = window

  window.on('ready-to-show', () => {
    // 托盘不可用时不能启动即隐藏，否则用户无法恢复窗口
    if (trayAvailable && store.getSettings().startMinimized) window.hide()
    else window.show()
  })

  // 关闭按钮默认隐藏到托盘；托盘菜单“退出”才真正退出。
  window.on('close', (event) => {
    if (quitting) return
    if (trayAvailable && store.getSettings().closeToTray) {
      event.preventDefault()
      window.hide()
    }
  })

  window.on('closed', () => {
    mainWindow = null
  })

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    void window.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void window.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

/**
 * 静默安装预置配置：安装包把 /CONFIG 指定的 JSON 复制为安装目录下的 wdm-bootstrap.json。
 * 首次启动导入一次后立即改名，避免后续启动覆盖用户在本机做的修改。
 */
function applyBootstrapConfig(): void {
  if (!app.isPackaged) return
  const source = path.join(path.dirname(app.getPath('exe')), 'wdm-bootstrap.json')
  if (!fs.existsSync(source)) return
  try {
    store.importConfig(fs.readFileSync(source, 'utf8'))
    fs.renameSync(source, `${source}.applied`)
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    console.error('[bootstrap] 导入预置配置失败:', text)
    try { fs.renameSync(source, `${source}.failed`) } catch { /* 忽略重命名失败 */ }
  }
}

export function initializeDesktop(): void {
  const gotLock = app.requestSingleInstanceLock()
  if (!gotLock) {
    app.quit()
    return
  }

  app.on('second-instance', () => {
    showWindow()
  })

  app.whenReady().then(() => {
    // 静默安装 /CONFIG 导入：安装包把配置写到安装目录，首次启动时导入一次。
    applyBootstrapConfig()

    // 启动即预热 WSL / dockerd，不等待托盘、窗口和 IPC 初始化
    void warmupDocker()
    Menu.setApplicationMenu(null)
    registerIpc()
    // 先建托盘，窗口 ready-to-show 时才能正确判断是否可最小化启动
    createTray()
    createWindow()
    scheduleKeepAlive()
    syncWslSession()

    // 若用户此前开启了自启，但系统状态与设置不一致，则以设置为准重新应用。
    const settings = store.getSettings()
    if (settings.autoLaunch && !isAutoLaunchEnabled() && app.isPackaged) {
      app.setLoginItemSettings({ openAtLogin: true })
    }
    if (!settings.autoLaunch && isAutoLaunchEnabled() && app.isPackaged) {
      app.setLoginItemSettings({ openAtLogin: false })
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
      else showWindow()
    })
  })

  app.on('before-quit', () => {
    quitting = true
    stopAllJobs()
    stopAllWslPty()
    stopWslSession()
    if (keepAliveTimer) {
      clearInterval(keepAliveTimer)
      keepAliveTimer = null
    }
  })

  app.on('window-all-closed', () => {
    if ((quitting || !trayAvailable) && process.platform !== 'darwin') app.quit()
  })
}
