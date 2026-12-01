import { GITHUB_REPO_SLUG, isValidGithubUsername } from '../shared/github'

interface StarredRepo {
  full_name?: string
}

const API_HEADERS = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'WSL-Docker-Manager'
}

/**
 * 通过 GitHub 公开 API 校验指定用户是否 Star 了本仓库。
 * GET /users/{username}/starred 无需 token 即可查询公开的 Star 列表，
 * 每页最多 100 条；为避免触发匿名频率限制，最多检查 5 页（500 条）。
 */
export async function checkGithubStar(username: string): Promise<boolean> {
  const name = String(username ?? '').trim()
  if (!isValidGithubUsername(name)) throw new Error('GitHub 用户名格式不正确')
  const target = GITHUB_REPO_SLUG.toLowerCase()

  for (let page = 1; page <= 5; page += 1) {
    const response = await fetch(
      `https://api.github.com/users/${encodeURIComponent(name)}/starred?per_page=100&page=${page}`,
      { headers: API_HEADERS, signal: AbortSignal.timeout(12000) }
    )
    if (response.status === 404) throw new Error('GitHub 用户不存在，请检查用户名')
    if (response.status === 403) throw new Error('GitHub API 访问受限，请稍后重试')
    if (!response.ok) throw new Error(`GitHub 校验失败：HTTP ${response.status}`)

    const items = await response.json() as StarredRepo[]
    if (!Array.isArray(items)) throw new Error('GitHub 返回的数据格式异常')
    if (items.some((item) => String(item.full_name ?? '').toLowerCase() === target)) return true
    if (items.length < 100) break
  }
  return false
}

/**
 * 校验更新资产确实来自 GitHub Releases 目标仓库。
 * 仅接受 https://github.com/<owner>/<repo>/releases/download/... 形式的地址。
 */
export function isGithubReleaseAsset(url: string, repoSlug = GITHUB_REPO_SLUG): boolean {
  try {
    const parsed = new URL(String(url ?? ''))
    return parsed.protocol === 'https:'
      && parsed.hostname.toLowerCase() === 'github.com'
      && parsed.pathname.toLowerCase().startsWith(`/${repoSlug.toLowerCase()}/releases/download/`)
  } catch {
    return false
  }
}
