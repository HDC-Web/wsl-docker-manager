import { describe, expect, it } from 'vitest'
import { eventRefreshScopes, shouldRefreshContainers } from '../src/shared/dockerEvents'
import { shQuote, sshDockerHost, sshIdentityAlias } from '../src/shared/sshIdentity'
import { compareVersions, pickWindowsAsset } from '../src/shared/updateLogic'
import { isGithubReleaseAsset } from '../src/main/github'
import { isValidGithubUsername } from '../src/shared/github'
import type { DockerConnection } from '../src/shared/types'

const connection: DockerConnection = {
  mode: 'ssh',
  distro: 'Ubuntu-24.04',
  tcpHost: '127.0.0.1',
  tcpPort: 2375,
  sshHost: '192.168.1.100',
  sshPort: 2222,
  sshUser: 'docker',
  privateKeyPath: ''
}

describe('Docker 事件过滤', () => {
  it('忽略健康检查产生的内部事件', () => {
    expect(shouldRefreshContainers('exec_create')).toBe(false)
    expect(shouldRefreshContainers('exec_die')).toBe(false)
    expect(shouldRefreshContainers('health_status: healthy')).toBe(false)
    expect(eventRefreshScopes({ Type: 'container', Action: 'exec_start' })).toEqual([])
  })

  it('生命周期事件触发相关页面刷新', () => {
    expect(shouldRefreshContainers('start')).toBe(true)
    expect(eventRefreshScopes({ Type: 'container', Action: 'die' })).toEqual(['containers', 'stats', 'compose'])
    expect(eventRefreshScopes({ Type: 'image', Action: 'push' })).toEqual(['images'])
    expect(eventRefreshScopes({ Type: 'unknown', Action: 'x' })).toEqual([])
  })
})

describe('SSH 私钥与命令构造', () => {
  it('未配置私钥时使用 user@host:port', () => {
    expect(sshDockerHost(connection)).toBe('ssh://docker@192.168.1.100:2222')
  })

  it('配置私钥时切换到稳定的 WSL config 别名', () => {
    const withKey = { ...connection, privateKeyPath: 'C:/Users/me/.ssh/id_ed25519' }
    const alias = sshIdentityAlias(withKey)
    expect(alias).toMatch(/^wdm-[0-9a-f]{12}$/)
    expect(sshDockerHost(withKey)).toBe(`ssh://${alias}`)
    expect(sshIdentityAlias(withKey)).toBe(alias)
  })

  it('shell 参数转义安全', () => {
    expect(shQuote("a'b")).toBe(`'a'\\''b'`)
  })
})

describe('更新检查', () => {
  it('版本号按数值段比较', () => {
    expect(compareVersions('1.0.10', '1.0.9')).toBeGreaterThan(0)
    expect(compareVersions('v1.2.0', '1.2.0')).toBe(0)
    expect(compareVersions('1.0.0', '1.1.0')).toBeLessThan(0)
  })

  it('优先选择 Setup 安装包', () => {
    const url = pickWindowsAsset([
      { name: 'app.exe', browser_download_url: 'https://x/app.exe' },
      { name: 'WSL Docker Manager Setup 1.0.0.exe', browser_download_url: 'https://x/setup.exe' }
    ])
    expect(url).toBe('https://x/setup.exe')
  })

  it('仅接受官方仓库的 GitHub Releases 下载链接', () => {
    const good = 'https://github.com/HDC-Web/wsl-docker-manager/releases/download/v1.0.0/app.exe'
    expect(isGithubReleaseAsset(good)).toBe(true)
    expect(isGithubReleaseAsset(good.toUpperCase().replace('HTTPS', 'http'))).toBe(false)
    expect(isGithubReleaseAsset('https://github.com/other/repo/releases/download/v1/app.exe')).toBe(false)
    expect(isGithubReleaseAsset('https://cdn.example.com/app.exe')).toBe(false)
  })
})

describe('GitHub Star 校验', () => {
  it('用户名格式符合 GitHub 规则', () => {
    expect(isValidGithubUsername('HDC-Web')).toBe(true)
    expect(isValidGithubUsername('dev-user-1')).toBe(true)
    expect(isValidGithubUsername('-bad')).toBe(false)
    expect(isValidGithubUsername('bad-')).toBe(false)
    expect(isValidGithubUsername('bad--name')).toBe(false)
    expect(isValidGithubUsername('a'.repeat(40))).toBe(false)
  })
})
