/** 开源仓库信息：更新源与 Star 校验共用，避免界面/主进程出现不一致的地址 */
export const GITHUB_OWNER = 'HDC-Web'
export const GITHUB_REPO = 'wsl-docker-manager'
export const GITHUB_REPO_SLUG = `${GITHUB_OWNER}/${GITHUB_REPO}`
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO_SLUG}`
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases/latest`

/** GitHub 用户名规则：字母数字开头结尾，中间允许单个连字符，最长 39 位 */
export function isValidGithubUsername(value: string): boolean {
  const name = String(value ?? '').trim()
  return /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(name)
}
