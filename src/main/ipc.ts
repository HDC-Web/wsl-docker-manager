import { randomUUID } from 'node:crypto'
import { app, clipboard, dialog, ipcMain } from 'electron'
import {
  applyAutoLaunch,
  applySettingsFromRenderer,
  hideWindow,
  isAutoLaunchEnabled,
  quitApp,
  showWindow
} from './desktop'
import { service } from './service'
import { store } from './store'
import type { OperationRecord, Result } from '../shared/types'
import {
  chooseLocalPath,
  createWslDirectory,
  deleteWslFiles,
  downloadWslFiles,
  getWslHome,
  listWslFiles,
  uploadWslFiles
} from './wslFiles'
import { startWslPty, writeWslPty, resizeWslPty, stopWslPty, stopAllWslPty } from './wslPty'
import {
  getVoiceHotkey,
  getVoiceStatus,
  isVoiceAvailable,
  isVoiceModelReady,
  preloadVoiceModel,
  rebindVoiceHotkey,
  transcribeVoice
} from './voice'
import { aiChat, fetchAiModels, getAiToolPolicy, stopAiChat, stopAiTool, testAiConfig } from './ai'
import { runTaskNow } from './tasks'
import { checkForUpdate } from './update'
import { checkGithubStar } from './github'
import { GITHUB_REPO_SLUG } from '../shared/github'

interface HandlerOptions {
  action?: string
  target?: (args: unknown[]) => string
}

function register(
  channel: string,
  handler: (...args: never[]) => unknown | Promise<unknown>,
  options: HandlerOptions = {}
): void {
  ipcMain.handle(channel, async (_event, ...args: unknown[]) => {
    try {
      const data = await (handler as (...params: unknown[]) => unknown | Promise<unknown>)(...args)
      if (options.action) {
        const record: OperationRecord = {
          id: randomUUID(),
          time: new Date().toISOString(),
          action: options.action,
          target: options.target ? options.target(args) : '-',
          ok: true,
          detail: typeof data === 'string' ? data.slice(0, 200) : ''
        }
        store.addHistory(record)
      }
      return { ok: true, data } as Result
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (options.action) {
        store.addHistory({
          id: randomUUID(),
          time: new Date().toISOString(),
          action: options.action,
          target: options.target ? options.target(args) : '-',
          ok: false,
          detail: message.slice(0, 300)
        })
      }
      return { ok: false, error: message } as Result
    }
  })
}

const firstArg = (args: unknown[]): string => String(args[0] ?? '-')

export function registerIpc(): void {
  register('getSettings', () => store.getSettings())
  register('saveSettings', (settings) => applySettingsFromRenderer(settings as never))
  register('testConnection', () => service.testConnection())

  register('chooseSaveFile', async (defaultName, filters) => {
    const result = await dialog.showSaveDialog({
      title: '选择保存位置',
      defaultPath: String(defaultName || 'image.tar'),
      filters: Array.isArray(filters) && (filters as unknown[]).length > 0
        ? (filters as Array<{ name: string; extensions: string[] }>)
        : [{ name: 'Tar 归档', extensions: ['tar'] }]
    })
    if (result.canceled || !result.filePath) throw new Error('已取消选择')
    return result.filePath
  })
  register('chooseOpenFile', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择镜像归档文件',
      filters: [{ name: 'Tar 归档', extensions: ['tar'] }],
      properties: ['openFile']
    })
    if (result.canceled || !result.filePaths[0]) throw new Error('已取消选择')
    return result.filePaths[0]
  })

  register('listImages', () => service.listImages())
  register('pullImage', (jobId, reference) => service.pullImage(String(jobId), String(reference)), {
    action: '拉取镜像',
    target: (args) => String(args[1] ?? '-')
  })
  register('removeImage', (id, force) => service.removeImage(String(id), Boolean(force)), {
    action: '删除镜像',
    target: firstArg
  })
  register('removeImages', (targets) => service.removeImages(targets as never), {
    action: '批量删除镜像',
    target: (args) => `${(args[0] as unknown[])?.length ?? 0} 个镜像`
  })
  register('pruneImages', () => service.pruneImages(), { action: '清理悬空镜像' })
  register('inspectImage', (id) => service.inspectImage(String(id)))
  register('saveImage', (id, filePath) => service.saveImage(String(id), String(filePath)), {
    action: '导出镜像',
    target: firstArg
  })
  register('loadImage', (filePath) => service.loadImage(String(filePath)), {
    action: '导入镜像',
    target: firstArg
  })
  register('pushImage', (jobId, reference, username, password) =>
    service.pushImage(String(jobId), String(reference), username ? String(username) : undefined, password ? String(password) : undefined), {
      action: '推送镜像',
      target: (args) => String(args[1] ?? '-')
    })

  register('getScanConfig', () => store.getScanConfig())
  register('saveScanConfig', (config) => store.setScanConfig(config as never))
  register('getScanStatus', () => service.getScanStatus())
  register('installTrivy', (jobId) => service.installTrivy(String(jobId)), {
    action: '安装漏洞扫描引擎'
  })
  register('installOfflineTrivy', () => service.installOfflineTrivy(), { action: '安装离线 Trivy' })
  register('scanImage', (jobId, image, imageId) =>
    service.scanImage(String(jobId), String(image), String(imageId)), {
      action: '镜像漏洞扫描',
      target: (args) => String(args[1] || args[2] || '-')
    })
  register('listScanRecords', () => store.getScanRecords())
  register('clearScanRecords', () => store.clearScanRecords(), { action: '清空扫描记录' })
  register('exportScanReport', (recordId, format, filePath) =>
    service.exportScanReport(String(recordId), format as never, String(filePath)), {
      action: '导出漏洞报告',
      target: (args) => `${String(args[1] ?? '').toUpperCase()} ${String(args[0] ?? '').slice(0, 8)}`
    })
  register('getScanIgnores', () => store.getScanIgnores())
  register('setScanIgnores', (ids) => store.setScanIgnores(Array.isArray(ids) ? (ids as unknown[]).map((item) => String(item)) : []), {
    action: '保存漏洞忽略清单'
  })

  register('listContainers', (all) => service.listContainers(Boolean(all)))
  register('createContainer', (options) => service.createContainer(options as never), {
    action: '创建容器',
    target: (args) => String((args[0] as { name?: string })?.name ?? '-')
  })
  register('checkPortOccupancy', (ports) => service.checkPortOccupancy(ports as string[]))
  register('containerAction', (id, action) => service.containerAction(String(id), action as never), {
    action: '容器操作',
    target: (args) => `${args[1] ?? ''} ${args[0] ?? ''}`
  })
  register(
    'containerBatchAction',
    (ids, action) => service.containerBatchAction(ids as never, action as never),
    {
      action: '批量容器操作',
      target: (args) => `${args[1] ?? ''} ${(args[0] as string[])?.length ?? 0} 个容器`
    }
  )
  register('inspectContainer', (id) => service.inspectContainer(String(id)))
  register('listContainerFiles', (id, dir) =>
    service.listContainerFiles(String(id), String(dir ?? '')))
  register('downloadContainerFile', (id, remotePath, localPath) =>
    service.downloadContainerFile(String(id), String(remotePath), String(localPath)), {
      action: '下载容器文件',
      target: (args) => String(args[1] ?? '-')
    })
  register('uploadContainerFile', (id, localPath, remoteDir) =>
    service.uploadContainerFile(String(id), String(localPath), String(remoteDir)), {
      action: '上传容器文件',
      target: (args) => String(args[1] ?? '-')
    })
  register('commitContainer', (id, repository, tag, message, author) =>
    service.commitContainer(String(id), String(repository ?? ''), String(tag ?? ''), String(message ?? ''), String(author ?? '')), {
      action: '容器提交为镜像',
      target: (args) => `${args[1] ?? ''}:${args[2] ?? 'latest'}`
    })
  register('getContainerHealth', (id) => service.getContainerHealth(String(id)))
  register('startDockerEvents', (jobId) => service.startDockerEvents(String(jobId)))
  register('startLogs', (jobId, id, follow) => service.startLogs(String(jobId), String(id), Boolean(follow)))
  register('startExec', (jobId, id) => service.startExec(String(jobId), String(id)))
  register('execWrite', (jobId, data) => service.execWrite(String(jobId), String(data)))
  register('execResize', (jobId, cols, rows) => service.execResize(String(jobId), Number(cols), Number(rows)))
  register('stopJob', (jobId) => service.stopJob(String(jobId)))

  register('getStats', () => service.getStats())
  register('getSystemInfo', () => service.getSystemInfo())
  register('getDiskUsage', () => service.getDiskUsage())
  register('pruneSystem', () => service.pruneSystem(), { action: '清理系统缓存' })
  register('getCleanupOverview', () => service.getCleanupOverview())
  register('runCleanup', (targets) => service.runCleanup(targets as never), {
    action: '磁盘清理',
    target: (args) => `${(args[0] as string[])?.length ?? 0} 类资源`
  })
  register('openExternal', (url) => service.openExternal(String(url)))

  register('listNetworks', () => service.listNetworks())
  register('createNetwork', (name, driver, subnet) =>
    service.createNetwork(String(name), String(driver), String(subnet)), { action: '创建网络', target: firstArg })
  register('removeNetwork', (id) => service.removeNetwork(String(id)), { action: '删除网络', target: firstArg })
  register('inspectNetwork', (id) => service.inspectNetwork(String(id)))

  register('listVolumes', () => service.listVolumes())
  register('createVolume', (name, driver) => service.createVolume(String(name), String(driver)), {
    action: '创建数据卷',
    target: firstArg
  })
  register('removeVolume', (name) => service.removeVolume(String(name)), { action: '删除数据卷', target: firstArg })
  register('inspectVolume', (name) => service.inspectVolume(String(name)))
  register('pruneVolumes', () => service.pruneVolumes(), { action: '清理未使用数据卷' })

  register('listCompose', () => service.listCompose())
  register('composeAction', (project, action, configFiles, profiles) =>
    service.composeAction(
      String(project),
      action as never,
      String(configFiles ?? ''),
      Array.isArray(profiles) ? (profiles as unknown[]).map((item: unknown) => String(item)) : []
    ), {
      action: 'Compose 操作',
      target: (args) => `${args[1] ?? ''} ${args[0] ?? ''}`
    })
  register('composeConfig', (configFiles) => service.composeConfig(String(configFiles ?? '')))
  register('readComposeEnv', (configFiles) => service.readComposeEnv(String(configFiles ?? '')))
  register('writeComposeEnv', (configFiles, content) =>
    service.writeComposeEnv(String(configFiles ?? ''), String(content ?? '')), {
      action: '写入 Compose 环境变量',
      target: (args) => String(args[0] ?? '')
    })
  register('chooseComposeFiles', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择 Compose 配置文件（可多选）',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Compose 配置', extensions: ['yml', 'yaml'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    if (result.canceled || result.filePaths.length === 0) throw new Error('已取消选择')
    return result.filePaths
  })
  register('chooseComposeDirectory', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择 Compose 项目目录',
      properties: ['openDirectory']
    })
    if (result.canceled || !result.filePaths[0]) throw new Error('已取消选择')
    return result.filePaths[0]
  })
  register('listComposeFilesInDirectory', (directory) =>
    service.listComposeFilesInDirectory(String(directory ?? '')))
  register('deployCompose', (options) => service.deployCompose(options as never), {
    action: '部署 Compose 项目',
    target: (args) => String((args[0] as { projectName?: string })?.projectName ?? '') ||
      ((args[0] as { configFiles?: string[] })?.configFiles?.[0] ?? '-')
  })

  register('listWsl', () => service.listWsl())
  register('setWslState', (name, start) => service.setWslState(String(name), Boolean(start)), {
    action: 'WSL 发行版操作',
    target: (args) => `${args[1] ? '启动' : '停止'} ${args[0] ?? ''}`
  })
  register('getWslStats', (name) => service.getWslStats(String(name)))
  register('readWslConfig', () => service.readWslConfig())
  register('writeWslConfig', (content) => service.writeWslConfig(String(content)), {
    action: '写入 .wslconfig',
    target: () => 'C:\\Users\\<当前用户>\\.wslconfig'
  })
  register('chooseWslInstallDirectory', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择 WSL 发行版安装目录',
      properties: ['openDirectory']
    })
    if (result.canceled || !result.filePaths[0]) throw new Error('已取消选择')
    return result.filePaths[0]
  })
  register('getWslVhdPath', (name) => service.getWslVhdPath(String(name)))
  register('compactWslVhd', (name) => service.compactWslVhd(String(name)), {
    action: '压缩 WSL 虚拟磁盘',
    target: firstArg
  })
  register('backupWslDistro', (name, filePath) => service.backupWslDistro(String(name), String(filePath)), {
    action: '备份 WSL 发行版',
    target: firstArg
  })
  register('restoreWslDistro', (name, installDir, tarPath) =>
    service.restoreWslDistro(String(name), String(installDir), String(tarPath)), {
      action: '迁移 WSL 发行版',
      target: firstArg
    })

  register('listHistory', () => store.getHistory())
  register('clearHistory', () => store.clearHistory(), { action: '清空操作历史' })

  register('chooseBuildDirectory', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择镜像制作项目目录',
      properties: ['openDirectory']
    })
    if (result.canceled || !result.filePaths[0]) throw new Error('已取消选择')
    return result.filePaths[0]
  })
  register('chooseBuildScript', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择镜像制作脚本',
      properties: ['openFile'],
      filters: [
        { name: '构建脚本', extensions: ['sh', 'bat', 'cmd', 'ps1'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    if (result.canceled || !result.filePaths[0]) throw new Error('已取消选择')
    return result.filePaths[0]
  })
  register('listBuildProjects', () => store.getBuildProjects())
  register('saveBuildProject', (project) => store.saveBuildProject(project as never), {
    action: '保存镜像制作项目',
    target: (args) => String((args[0] as { name?: string })?.name ?? '-')
  })
  register('removeBuildProject', (id) => store.removeBuildProject(String(id)), {
    action: '删除镜像制作项目',
    target: firstArg
  })
  register('readBuildFile', (projectId, file) =>
    service.readBuildFile(String(projectId), file as 'dockerfile' | 'dockerignore' | 'script'))
  register('writeBuildFile', (projectId, file, content) =>
    service.writeBuildFile(String(projectId), file as 'dockerfile' | 'dockerignore' | 'script', String(content)), {
      action: '保存构建文件',
      target: (args) => `${args[1] ?? ''} (${(args[0] as string)?.slice(0, 8) ?? ''})`
    })
  register('startBuild', (jobId, projectId, argOverrides) =>
    service.startBuild(
      String(jobId),
      String(projectId),
      Array.isArray(argOverrides)
        ? (argOverrides as unknown[]).map((item) => {
            const arg = item as { key?: unknown; value?: unknown }
            return { key: String(arg.key ?? ''), value: String(arg.value ?? '') }
          })
        : undefined
    ))
  register('cancelBuild', (jobId) => service.cancelBuild(String(jobId)))
  register('listBuildRecords', (projectId) => service.listBuildRecords(String(projectId ?? '')))
  register('clearBuildRecords', (projectId) => store.clearBuildRecords(String(projectId ?? '')), {
    action: '清空构建记录'
  })

  register('getAiConfig', () => store.getAiConfig())
  register('saveAiConfig', (config) => store.setAiConfig(config as never))
  register('fetchAiModels', (providerId) => fetchAiModels(String(providerId)))
  register('testAiConfig', (providerId, model) => testAiConfig(String(providerId), String(model)))
  register('aiChat', (jobId, messages, context, modelRef, modules) =>
    aiChat(
      String(jobId),
      messages as never,
      context as never,
      modelRef ? String(modelRef) : undefined,
      Array.isArray(modules) ? (modules as string[]) : undefined
    ))
  register('stopAiChat', (jobId) => stopAiChat(String(jobId)))
  register('stopAiTool', (jobId, toolId) => stopAiTool(String(jobId), String(toolId)))
  register('getAiToolPolicy', () => getAiToolPolicy())
  register('listAiSessions', (moduleId) => store.getAiSessions(moduleId ? String(moduleId) : undefined))
  register('saveAiSession', (session) => store.saveAiSession(session as never))
  register('removeAiSession', (id) => store.removeAiSession(String(id)))
  register('clearAiSessions', (moduleId) => store.clearAiSessions(moduleId ? String(moduleId) : undefined))

  register('getAutoLaunch', () => isAutoLaunchEnabled())
  register('setAutoLaunch', (enabled) => applyAutoLaunch(Boolean(enabled)), {
    action: '设置开机自启',
    target: (args) => (args[0] ? '开启' : '关闭')
  })
  register('hideWindow', () => hideWindow())
  register('showWindow', () => showWindow())
  register('quitApp', () => quitApp(), { action: '退出应用' })

  register('testContext', (id) => service.testContext(String(id)))

  register('listWslFiles', (distro, dir) => listWslFiles(String(distro ?? ''), String(dir ?? '')))
  register('getWslHome', (distro) => getWslHome(String(distro ?? '')))
  register('chooseLocalPath', (mode) => chooseLocalPath(mode === 'directory' ? 'directory' : 'files'))
  const asStringArray = (value: unknown): string[] =>
    Array.isArray(value) ? (value as unknown[]).map(String) : []
  register('uploadWslFiles', (distro, sources, destDir) =>
    uploadWslFiles(String(distro ?? ''), asStringArray(sources), String(destDir ?? '')), {
    action: '上传文件到 WSL',
    target: (args) => asStringArray(args[1])[0] ?? '-'
  })
  register('downloadWslFiles', (distro, sources, destDir) =>
    downloadWslFiles(String(distro ?? ''), asStringArray(sources), String(destDir ?? '')), {
    action: '从 WSL 下载文件',
    target: (args) => asStringArray(args[1])[0] ?? '-'
  })
  register('deleteWslFiles', (distro, paths) =>
    deleteWslFiles(String(distro ?? ''), asStringArray(paths)), {
    action: '删除 WSL 文件',
    target: (args) => asStringArray(args[1]).join(', ') || '-'
  })
  register('createWslDirectory', (distro, parent, name) =>
    createWslDirectory(String(distro ?? ''), String(parent ?? ''), String(name ?? '')), {
    action: '创建 WSL 目录',
    target: (args) => String(args[2] ?? '-')
  })
  register('startWslShell', (jobId, distro, cols, rows) =>
    startWslPty(String(jobId), String(distro ?? ''), Number(cols) || 100, Number(rows) || 30))
  register('wslShellWrite', (jobId, data) => writeWslPty(String(jobId), String(data)))
  register('wslShellResize', (jobId, cols, rows) =>
    resizeWslPty(String(jobId), Number(cols) || 100, Number(rows) || 30))
  register('stopWslShell', (jobId) => stopWslPty(String(jobId)))
  register('clipboardWriteText', (text) => clipboard.writeText(String(text ?? '')))
  register('clipboardReadText', () => clipboard.readText())

  register('getVoiceStatus', () => ({ available: isVoiceAvailable(), ready: isVoiceModelReady() }))
  register('preloadVoiceModel', async () => { await preloadVoiceModel() })
  register('transcribeVoice', async (samples, language) => {
    const result = await transcribeVoice(
      Array.isArray(samples) ? (samples as number[]) : [],
      typeof language === 'string' ? language : 'zh'
    )
    // transcribeVoice 自身返回 Result；这里必须解包成纯字符串，
    // 否则 register() 再包一层会让渲染层 unwrap() 拿到对象，导致 input.trim() 崩溃。
    if (!result.ok) throw new Error(result.error || '语音识别失败')
    return result.data
  })
  register('getVoiceHotkey', () => getVoiceHotkey())
  register('saveVoiceHotkey', (accelerator) => rebindVoiceHotkey(String(accelerator ?? '')))

  register('getOfflineAssets', () => service.getOfflineAssets())
  register('getUpdateConfig', () => store.getUpdateConfig())
  register('saveUpdateConfig', (config) => store.setUpdateConfig(config as never))
  register('checkUpdate', () => checkForUpdate(), { action: '检查更新', target: () => GITHUB_REPO_SLUG })

  register('getStarGateStatus', () => store.getStarGateStatus())
  register('verifyGithubStar', async (username) => {
    const name = String(username ?? '').trim()
    const starred = await checkGithubStar(name)
    if (!starred) throw new Error('未检测到你对该仓库的 Star，请确认用户名并点击 Star 后重试')
    return store.markStarGateVerified(name)
  })

  register('createBackup', (sections, includeSecrets) =>
    store.createBackup(Array.isArray(sections) ? (sections as never[]) : [], includeSecrets !== false), {
      action: '创建备份',
      target: () => '应用数据备份'
    })
  register('listBackups', () => store.listBackups())
  register('getAutoBackupConfig', () => store.getAutoBackupConfig())
  register('saveAutoBackupConfig', (config) => store.setAutoBackupConfig(config as never))
  register('runAutoBackupNow', () => {
    store.setAutoBackupConfig({ ...store.getAutoBackupConfig(), lastRunAt: '' })
    return store.runAutoBackupIfDue(true)
  }, { action: '执行自动备份', target: () => '应用数据备份' })
  register('deleteBackup', (fileName) => store.deleteBackup(String(fileName)), {
    action: '删除备份',
    target: firstArg
  })
  register('restoreBackup', (fileName, sections) =>
    store.restoreFromContent(
      store.readBackup(String(fileName)),
      Array.isArray(sections) ? (sections as never[]) : undefined
    ), { action: '恢复备份', target: firstArg })
  register('readBackupFile', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择备份文件',
      properties: ['openFile'],
      filters: [{ name: '备份文件', extensions: ['json'] }]
    })
    if (result.canceled || result.filePaths.length === 0) throw new Error('未选择文件')
    const fs = await import('node:fs')
    return fs.readFileSync(result.filePaths[0], 'utf8')
  })
  register('importBackupFile', (content) => store.saveBackupFile(String(content)), {
    action: '导入备份文件',
    target: () => '外部备份'
  })

  register('listContexts', () => store.listContexts())
  register('saveContext', (context) => store.saveContext(context as never), {
    action: '保存 Docker 上下文',
    target: (args) => String((args[0] as { name?: string })?.name ?? '-')
  })
  register('removeContext', (id) => store.removeContext(String(id)), { action: '删除 Docker 上下文', target: firstArg })
  register('activateContext', (id) => {
    const contexts = store.listContexts()
    const target = contexts.find((item) => item.id === String(id))
    if (!target) throw new Error('上下文不存在')
    const settings = store.getSettings()
    const next = {
      ...settings,
      activeContextId: target.id,
      mode: target.mode,
      distro: target.distro,
      tcpHost: target.tcpHost,
      tcpPort: target.tcpPort,
      sshHost: target.sshHost ?? '',
      sshPort: target.sshPort ?? 22,
      sshUser: target.sshUser ?? 'root',
      privateKeyPath: target.privateKeyPath ?? ''
    }
    return applySettingsFromRenderer(next)
  }, { action: '切换 Docker 上下文', target: (args) => String(args[0] ?? '-') })

  register('listTasks', () => store.listTasks())
  register('saveTask', (task) => store.saveTask(task as never), {
    action: '保存定时任务',
    target: (args) => String((args[0] as { name?: string })?.name ?? '-')
  })
  register('removeTask', (id) => store.removeTask(String(id)), { action: '删除定时任务', target: firstArg })
  register('runTaskNow', async (id) => {
    const ok = await runTaskNow(String(id))
    if (!ok) throw new Error('任务执行失败，请查看系统通知')
  }, { action: '立即执行定时任务', target: firstArg })

  register('getLanguage', () => {
    const mode = store.getSettings().language ?? 'system'
    if (mode !== 'system') return mode
    const preferred = app.getPreferredSystemLanguages?.() ?? []
    return preferred.some((lang) => lang.toLowerCase().startsWith('zh')) ? 'zh' : 'en'
  })
}
