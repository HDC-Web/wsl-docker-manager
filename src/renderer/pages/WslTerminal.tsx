import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { Alert, App as AntApp, Button, Card, Space, Tag, Typography } from 'antd'
import { ClearOutlined, ReloadOutlined, StopOutlined } from '@ant-design/icons'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { errorMessage, newJobId, unwrap } from '../lib'
import { tr } from '../i18n'

const { Text } = Typography

type TerminalMenu = { x: number; y: number; hasSelection: boolean }

export default function WslTerminal(): React.JSX.Element {
  const { message } = AntApp.useApp()
  const hostRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const jobIdRef = useRef('')
  const fitRef = useRef<FitAddon | null>(null)
  const [distro, setDistro] = useState('')
  const [connected, setConnected] = useState(false)
  const [session, setSession] = useState(0)
  const [menu, setMenu] = useState<TerminalMenu | null>(null)

  const copySelection = useCallback(async (): Promise<void> => {
    const term = termRef.current
    const selected = term?.getSelection() ?? ''
    if (!selected) return
    try {
      await unwrap(window.api.clipboardWriteText(selected))
      term?.clearSelection()
      term?.focus()
    } catch (error) {
      message.error(errorMessage(error))
    }
  }, [message])

  const pasteText = useCallback(async (text: string): Promise<void> => {
    const jobId = jobIdRef.current
    if (!jobId || !text) return
    try {
      await unwrap(window.api.wslShellWrite(jobId, text))
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      termRef.current?.focus()
    }
  }, [message])

  const pasteFromClipboard = useCallback(async (): Promise<void> => {
    try {
      const text = await unwrap(window.api.clipboardReadText())
      await pasteText(text)
    } catch (error) {
      message.error(errorMessage(error))
    }
  }, [message, pasteText])

  const pasteSelection = useCallback(async (): Promise<void> => {
    const term = termRef.current
    const selected = term?.getSelection() ?? ''
    if (!selected) return
    await pasteText(selected)
    term?.clearSelection()
  }, [pasteText])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    const term = new Terminal({
      convertEol: false,
      cursorBlink: true,
      fontSize: 13,
      scrollback: 5000,
      rightClickSelectsWord: false,
      fontFamily: 'Cascadia Mono, Consolas, Courier New, monospace',
      theme: { background: '#141414', foreground: '#eaeaea' }
    })
    const fitAddon = new FitAddon()
    term.loadAddon(fitAddon)
    term.open(host)
    fitRef.current = fitAddon
    try { fitAddon.fit() } catch { /* 容器尚未就绪 */ }
    termRef.current = term

    const jobId = newJobId('wslpty')
    jobIdRef.current = jobId
    const unsubscribe = window.api.onEvent((event) => {
      if (event.jobId !== jobId || event.type !== 'pty') return
      if (event.done) {
        if (!cancelled) {
          term.writeln('\r\n[WSL 终端已关闭]')
          setConnected(false)
        }
        return
      }
      if (event.data) term.write(event.data)
    })
    // PTY 自带 readline：按键原样转发给 shell，Tab 补全 / 方向键历史 / Ctrl+C 均由 shell 处理
    const dataSubscription = term.onData((data) => {
      if (!jobIdRef.current) return
      void unwrap(window.api.wslShellWrite(jobIdRef.current, data))
        .catch((error: unknown) => message.error(errorMessage(error)))
    })
    // 有选区时，常见复制快捷键优先复制；无选区时 Ctrl+C 仍作为中断信号发给 shell
    const copyKeyHandler = (event: KeyboardEvent): boolean => {
      if (event.type !== 'keydown' || !term.hasSelection()) return true
      const copyByLetter = (event.ctrlKey || event.metaKey) && !event.altKey &&
        (event.key === 'c' || event.key === 'C')
      const copyByInsert = event.ctrlKey && !event.altKey && !event.metaKey && event.key === 'Insert'
      if (!copyByLetter && !copyByInsert) return true
      event.preventDefault()
      void copySelection()
      return false
    }
    term.attachCustomKeyEventHandler(copyKeyHandler)
    // xterm 在冒泡阶段处理 contextmenu，这里用捕获阶段接管，避免它与自定义菜单冲突
    const onContextMenu = (event: MouseEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      setMenu({ x: event.clientX, y: event.clientY, hasSelection: term.hasSelection() })
    }
    host.addEventListener('contextmenu', onContextMenu, true)
    const resize = (): void => {
      try {
        fitAddon.fit()
        void unwrap(window.api.wslShellResize(jobId, term.cols, term.rows)).catch(() => undefined)
      } catch {
        // 容器不可见时忽略
      }
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host)

    void (async () => {
      try {
        const settings = await unwrap(window.api.getSettings())
        if (cancelled) return
        const name = String(settings.distro ?? '').trim() || 'Ubuntu-24.04'
        setDistro(name)
        if (cancelled) return
        await unwrap(window.api.startWslShell(jobId, name, term.cols, term.rows))
        if (cancelled) return
        setConnected(true)
        term.focus()
      } catch (error) {
        if (cancelled) return
        term.writeln(`\r\n[连接失败] ${errorMessage(error)}`)
      }
    })()

    return () => {
      cancelled = true
      observer.disconnect()
      host.removeEventListener('contextmenu', onContextMenu, true)
      dataSubscription.dispose()
      unsubscribe()
      const current = jobIdRef.current
      if (current) void unwrap(window.api.stopWslShell(current)).catch(() => undefined)
      jobIdRef.current = ''
      term.dispose()
      termRef.current = null
      fitRef.current = null
      setMenu(null)
    }
  }, [session, message, copySelection])

  useEffect(() => {
    if (!menu) return
    const onPointerDown = (event: MouseEvent): void => {
      if (menuRef.current?.contains(event.target as Node)) return
      setMenu(null)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setMenu(null)
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [menu])

  const reset = (): void => setSession((value) => value + 1)

  const menuStyle: CSSProperties = {
    left: Math.max(0, Math.min(menu?.x ?? 0, window.innerWidth - 148)),
    top: Math.max(0, Math.min(menu?.y ?? 0, window.innerHeight - 116))
  }

  return (
    <div className="wsl-terminal-page">
      <Alert type="info" showIcon
        message={tr('在 WSL 中直接执行命令')}
        description={tr('终端连接到「设置 → Docker 连接」中配置的 WSL 发行版：{distro}。提供完整 TTY，支持 Tab 补全、方向键历史与交互式程序。').replace('{distro}', distro || '-') + ' ' + tr('选中文本后右键可复制、粘贴或粘贴选区，也可使用 Ctrl+C / Ctrl+Shift+C 复制。')}
      />
      <Card size="small" className="wsl-terminal-card"
        title={<Space size={8}><Text>{tr('WSL 命令终端')}</Text>
          <Tag color={connected ? 'success' : 'default'}>{connected ? tr('已连接') : tr('未连接')}</Tag></Space>}
        extra={
          <Space>
            <Button icon={<ClearOutlined />} onClick={() => termRef.current?.clear()}>{tr('清屏')}</Button>
            <Button icon={<StopOutlined />} danger onClick={() => {
              const current = jobIdRef.current
              if (current) void unwrap(window.api.stopWslShell(current)).catch(() => undefined)
            }}>{tr('停止')}</Button>
            <Button icon={<ReloadOutlined />} onClick={reset}>{tr('重连')}</Button>
          </Space>
        }
      >
        <div ref={hostRef} className="wsl-terminal-host" />
      </Card>
      {menu && (
        <div ref={menuRef} className="wsl-terminal-menu" style={menuStyle}>
          <button type="button" disabled={!menu.hasSelection} onClick={() => {
            setMenu(null)
            void copySelection()
          }}>{tr('复制')}</button>
          <button type="button" onClick={() => {
            setMenu(null)
            void pasteFromClipboard()
          }}>{tr('粘贴')}</button>
          <button type="button" disabled={!menu.hasSelection} onClick={() => {
            setMenu(null)
            void pasteSelection()
          }}>{tr('粘贴选区')}</button>
        </div>
      )}
    </div>
  )
}
