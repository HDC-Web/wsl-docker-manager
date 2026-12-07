import { app, shell } from 'electron'
import { store } from './store'
import { isGithubReleaseAsset } from './github'
import {
  compareVersions,
  normalizeRepo,
  pickWindowsAsset,
  type GitHubRelease
} from '../shared/updateLogic'
import type { UpdateConfig, UpdateInfo } from '../shared/types'

export { compareVersions, pickWindowsAsset }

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
