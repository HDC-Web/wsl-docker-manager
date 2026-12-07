import { GITHUB_REPO_SLUG } from './github'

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
export function normalizeRepo(repo: string): { apiBase: string; slug: string } {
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

export interface ReleaseAsset {
  name?: string
  browser_download_url?: string
}

export interface GitHubRelease {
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
