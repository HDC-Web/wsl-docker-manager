import { dialog } from 'electron'
import { runCommand } from './exec'
import { store } from './store'
import { shQuote } from '../shared/sshIdentity'
import { joinWslPath, normalizeWslPath, type WslFileEntry } from '../shared/wslFiles'

/** 当前用于文件操作的发行版：优先显式传入，否则取生效连接的发行版 */
function distroOf(distro?: string): string {
  const value = String(distro ?? '').trim() || store.getEffectiveConnection().distro
  if (!value) throw new Error('未设置 WSL 发行版，请先在「设置 → Docker 连接」中配置')
  return value
}

function homeOf(distro: string): string {
  // 在列目录时顺便取 HOME，避免额外一次 wsl.exe 冷启动；此处仅作兜底。
  void distro
  return '/home'
}

/** 列目录。find 的 -printf 输出以 tab 分隔，文件名放在最后一段以兼容含 tab 的名称。 */
export async function listWslFiles(distro: string, dir: string): Promise<WslFileEntry[]> {
  const target = normalizeWslPath(dir, homeOf(distro))
  const script = [
    'set -eu',
    `DIR=${shQuote(target)}`,
    '[ -d "$DIR" ] || { echo "目录不存在：$DIR" >&2; exit 1; }',
    // 个别系统目录无权读取时，仍返回可访问条目，不让整个目录页报错
    'find "$DIR" -mindepth 1 -maxdepth 1 -printf \'%y\\t%s\\t%TY-%Tm-%TdT%TH:%TM:%TS\\t%m\\t%f\\n\' 2>/dev/null || true'
  ].join('\n')
  const result = await runCommand('wsl.exe', ['-d', distroOf(distro), '-e', 'sh', '-c', script], { timeout: 30000 })
  if (result.code !== 0) throw new Error(result.stderr.trim() || '读取 WSL 目录失败')

  const entries: WslFileEntry[] = []
  for (const line of result.stdout.split(/\r?\n/)) {
    if (!line) continue
    const parts = line.split('\t')
    if (parts.length < 5) continue
    const [flag, size, mtime, mode, ...nameParts] = parts
    const name = nameParts.join('\t')
    if (!name) continue
    const type = flag === 'd' ? 'dir' : flag === 'l' ? 'link' : 'file'
    // %TS 带小数秒，截取到秒以便 Date 解析
    const iso = mtime.replace(/\.\d+$/, '')
    entries.push({
      name,
      path: joinWslPath(target, name),
      type,
      size: Number(size) || 0,
      mtime: Number.isNaN(Date.parse(iso)) ? '' : new Date(iso).toISOString(),
      mode
    })
  }
  entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
    return a.name.localeCompare(b.name, 'zh-CN')
  })
  return entries
}

/** 取发行版用户主目录，作为文件管理页的初始路径 */
export async function getWslHome(distro: string): Promise<string> {
  const result = await runCommand('wsl.exe', ['-d', distroOf(distro), '-e', 'sh', '-c', 'printf "%s" "$HOME"'], { timeout: 20000 })
  if (result.code !== 0) throw new Error(result.stderr.trim() || '读取 WSL 主目录失败')
  return normalizeWslPath(result.stdout.trim() || '/home')
}

/**
 * 上传：把一个或多个 Windows 文件/目录复制到 WSL 目标目录。
 * 用 wslpath -u 把 Windows 路径转为 /mnt/x/...，再由 WSL 内的 cp 执行，
 * 因此二进制文件不会被 UTF-8 文本通道破坏。
 */
export async function uploadWslFiles(distro: string, sources: string[], destDir: string): Promise<string[]> {
  const d = distroOf(distro)
  const target = normalizeWslPath(destDir, homeOf(d))
  const copied: string[] = []
  for (const source of sources) {
    const script = [
      'set -eu',
      'SRC="$1"',
      'DST="$2"',
      'WIN=$(wslpath -u "$SRC")',
      '[ -e "$WIN" ] || { echo "源文件不存在：$SRC" >&2; exit 1; }',
      '[ -r "$WIN" ] || { echo "源文件不可读：$SRC" >&2; exit 1; }',
      '[ -d "$DST" ] || { echo "目标目录不存在：$DST" >&2; exit 1; }',
      '[ -w "$DST" ] || { echo "目标目录不可写：$DST，请切换到 WSL 主目录（~）后再上传" >&2; exit 1; }',
      'cp -r -- "$WIN" "$DST"/',
      'printf "%s" "$(basename "$WIN")"'
    ].join('\n')
    const result = await runCommand('wsl.exe', ['-d', d, '-e', 'sh', '-c', script, 'sh', source, target], { timeout: 300000 })
    if (result.code !== 0) throw new Error(`上传 ${source} 失败：${result.stderr.trim() || 'WSL 命令执行失败'}`)
    copied.push(result.stdout.trim() || source)
  }
  return copied
}

/** 下载：把 WSL 文件/目录复制到 Windows 目录 */
export async function downloadWslFiles(distro: string, sources: string[], destDir: string): Promise<string[]> {
  const d = distroOf(distro)
  const target = String(destDir ?? '').trim()
  if (!target) throw new Error('未选择 Windows 目标目录')
  const copied: string[] = []
  for (const source of sources) {
    const normalized = normalizeWslPath(source, homeOf(d))
    const script = [
      'set -eu',
      'SRC="$1"',
      'DST="$2"',
      '[ -e "$SRC" ] || { echo "源文件不存在：$SRC" >&2; exit 1; }',
      'WIN=$(wslpath -u "$DST")',
      '[ -d "$WIN" ] || { echo "目标目录不存在：$DST" >&2; exit 1; }',
      '[ -w "$WIN" ] || { echo "Windows 目标目录不可写：$DST" >&2; exit 1; }',
      'cp -r -- "$SRC" "$WIN"/',
      'printf "%s" "$(basename "$SRC")"'
    ].join('\n')
    const result = await runCommand('wsl.exe', ['-d', d, '-e', 'sh', '-c', script, 'sh', normalized, target], { timeout: 300000 })
    if (result.code !== 0) throw new Error(`下载 ${normalized} 失败：${result.stderr.trim() || 'WSL 命令执行失败'}`)
    copied.push(result.stdout.trim() || normalized)
  }
  return copied
}

/** 删除 WSL 文件/目录（递归）。路径逐个校验，避免误传 Windows 路径。 */
export async function deleteWslFiles(distro: string, paths: string[]): Promise<number> {
  const d = distroOf(distro)
  const normalized = paths.map((item) => normalizeWslPath(item, homeOf(d)))
  if (normalized.length === 0) return 0
  if (normalized.some((item) => item === '/')) throw new Error('不允许删除 WSL 根目录')
  const result = await runCommand('wsl.exe', ['-d', d, '-e', 'rm', '-rf', '--', ...normalized], { timeout: 60000 })
  if (result.code !== 0) throw new Error(result.stderr.trim() || '删除失败')
  return normalized.length
}

/** 新建目录 */
export async function createWslDirectory(distro: string, parent: string, name: string): Promise<string> {
  const d = distroOf(distro)
  const clean = String(name ?? '').trim()
  if (!clean || clean.includes('/') || clean === '.' || clean === '..') throw new Error('目录名不合法')
  const target = joinWslPath(parent, clean)
  const result = await runCommand('wsl.exe', ['-d', d, '-e', 'mkdir', '-p', '--', target], { timeout: 20000 })
  if (result.code !== 0) throw new Error(result.stderr.trim() || '创建目录失败')
  return target
}

/** 选择本地上传源文件（可多选）或下载目标目录 */
export async function chooseLocalPath(
  mode: 'files' | 'directory',
  defaultPath?: string
): Promise<string[]> {
  const result = await dialog.showOpenDialog({
    title: mode === 'files' ? '选择要上传的文件' : '选择下载目标文件夹',
    defaultPath: defaultPath || undefined,
    // Windows 下 openFile 与 openDirectory 不能混用，否则会变成选择文件夹
    properties: mode === 'files' ? ['openFile', 'multiSelections'] : ['openDirectory']
  })
  if (result.canceled || result.filePaths.length === 0) throw new Error('未选择路径')
  return result.filePaths
}
