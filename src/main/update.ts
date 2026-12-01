import { app, shell } from 'electron'
import { store } from './store'
import { isGithubReleaseAsset } from './github'
import { GITHUB_REPO_SLUG } from '../shared/github'
import type { UpdateConfig, UpdateInfo } from '../shared/types'

/** 版本号比较：1.2.10 > 1.2.9；非数字段按字符串比较 */
export function compareVersions(left: string, right: string): number {
  const normalize = (value: string): string => String(value ?? '').trim().replace(/^v/i, '')
  const a = normalize(left).split(/[.-]/)
  const b = normalize(right).split(/[.-]/)
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const av = a[i] ?? ''
    const bv = b[i] ?? ''
    const an = Number(av)
    const bn = Number(bv)
    if (Number.isFinite(an) && Number.isFinite(bn)) {
      if (an !== bn) return an > bn ? 1 : -1
    } else if (av !== bv) {
      return av > bv ? 1 : -1
    }
  }
  return 0
}

/** 将 owner/repo、github.com 页面地址或 API 地址统一解析为 API 基址与仓库标识 */
function normalizeRepo(repo: string): { apiBase: string; slug: string } {
  const value = String(repo ?? '').trim().replace(/\.git$/i, '') || GITHUB_REPO_SLUG
  let slug = ''
  if (/^https?:\/\/api\.github\.com\/repos\//i.test(value)) {
    slug = value.replace(/^https?:\/\/api\.github\.com\/repos\//i, '').replace(/\/releases.*$/i, '').replace(/\/+$/, '')
  } else if (/^https?:\/\/(www\.)?github\.com\//i.test(value)) {
    slug = value.replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\/releases.*$/i, '').replace(/\/+$/, '')
  } else {
    slug = value.replace(/\/+$/, '')
  }
  const parts = slug.split('/').filter(Boolean)
  if (parts.length !== 2) throw new Error('仓库格式应为 owner/repo，例如 HDC-Web/wsl-docker-manager')
  slug = `${parts[0]}/${parts[1]}`
  return { apiBase: `https://api.github.com/repos/${slug}`, slug }
}

interface ReleaseAsset {
  name?: string
  browser_download_url?: string
}

interface GitHubRelease {
  tag_name?: string
  name?: string
  body?: string
  published_at?: string
  html_url?: string
  assets?: ReleaseAsset[]
}

/** 从 release assets 中挑选 Windows 安装包：优先 Setup.exe，其次任意 exe */
export function pickWindowsAsset(assets: ReleaseAsset[]): string {
  const list = assets.filter((item) => typeof item.browser_download_url === 'string')
  const setup = list.find((item) => /setup.*\.exe$/i.test(item.name ?? ''))
  if (setup?.browser_download_url) return setup.browser_download_url
  const exe = list.find((item) => /\.exe$/i.test(item.name ?? ''))
  return exe?.browser_download_url ?? ''
}

/** 检查 GitHub Releases 最新版本；网络失败时返回明确错误供界面展示 */
export async function checkForUpdate(): Promise<UpdateInfo> {
  const config: UpdateConfig = store.getUpdateConfig()
  const { apiBase, slug } = normalizeRepo(config.repo)
  const url = `${apiBase}/releases/latest`
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'WSL-Docker-Manager-Updater'
    },
    signal: AbortSignal.timeout(15000)
  })
  if (!response.ok) throw new Error(`检查更新失败：GitHub 返回 ${response.status}`)
  const release = await response.json() as GitHubRelease
  const latest = String(release.tag_name ?? '').trim()
  if (!latest) throw new Error('仓库没有可用的 Release 版本')
  const current = app.getVersion()
  // GitHub 校验：下载地址必须指向目标仓库的 Releases 资产，拒绝第三方镜像
  const asset = pickWindowsAsset(release.assets ?? [])
  const downloadUrl = isGithubReleaseAsset(asset, slug) ? asset : ''
  const pageUrl = String(release.html_url ?? '')
  const safePageUrl = /^https:\/\/github\.com\//i.test(pageUrl) ? pageUrl : `https://github.com/${slug}/releases`
  const info: UpdateInfo = {
    currentVersion: current,
    latestVersion: latest,
    publishedAt: String(release.published_at ?? ''),
    notes: String(release.body ?? '').slice(0, 4000),
    downloadUrl,
    pageUrl: safePageUrl,
    available: compareVersions(latest, current) > 0
  }
  store.setUpdateConfig({
    ...config,
    lastCheckAt: new Date().toISOString(),
    lastVersion: latest,
    lastResult: info
  })
  return info
}

/** 启动时静默检查；仅提示一次新版本，不打断用户操作 */
export async function checkUpdateOnStartup(): Promise<UpdateInfo | null> {
  const config = store.getUpdateConfig()
  if (!config.enabled || !config.checkOnStartup || !config.repo.trim()) return null
  try {
    const info = await checkForUpdate()
    return info.available ? info : null
  } catch {
    return null
  }
}

export function openUpdatePage(url: string): Promise<void> {
  const target = String(url ?? '').trim()
  if (!/^https?:\/\//i.test(target)) throw new Error('无效的下载地址')
  return shell.openExternal(target)
}
