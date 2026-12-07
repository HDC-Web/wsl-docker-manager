import { contextBridge, ipcRenderer } from 'electron'
import type { Api, AppEvent, Result } from '../shared/types'

async function invoke<T>(channel: string, ...args: unknown[]): Promise<Result<T>> {
  return ipcRenderer.invoke(channel, ...args) as Promise<Result<T>>
}

const api: Api = {
  getSettings: () => invoke('getSettings'),
  saveSettings: (settings) => invoke('saveSettings', settings),
  testConnection: () => invoke('testConnection'),
  chooseSaveFile: (defaultName, filters) => invoke('chooseSaveFile', defaultName, filters),
  chooseOpenFile: () => invoke('chooseOpenFile'),

  listImages: () => invoke('listImages'),
  pullImage: (jobId, reference) => invoke('pullImage', jobId, reference),
  removeImage: (id, force) => invoke('removeImage', id, force),
  removeImages: (targets) => invoke('removeImages', targets),
  pruneImages: () => invoke('pruneImages'),
  inspectImage: (id) => invoke('inspectImage', id),
  saveImage: (id, filePath) => invoke('saveImage', id, filePath),
  loadImage: (filePath) => invoke('loadImage', filePath),
  pushImage: (jobId, reference, username, password) => invoke('pushImage', jobId, reference, username, password),

  getScanConfig: () => invoke('getScanConfig'),
  saveScanConfig: (config) => invoke('saveScanConfig', config),
  getScanStatus: () => invoke('getScanStatus'),
  installOfflineTrivy: () => invoke('installOfflineTrivy'),
  installTrivy: (jobId) => invoke('installTrivy', jobId),
  scanImage: (jobId, image, imageId) => invoke('scanImage', jobId, image, imageId),
  listScanRecords: () => invoke('listScanRecords'),
  clearScanRecords: () => invoke('clearScanRecords'),
  exportScanReport: (recordId, format, filePath) => invoke('exportScanReport', recordId, format, filePath),
  getScanIgnores: () => invoke('getScanIgnores'),
  setScanIgnores: (ids) => invoke('setScanIgnores', ids),

  listContainers: (all) => invoke('listContainers', all),
  createContainer: (options) => invoke('createContainer', options),
  checkPortOccupancy: (ports) => invoke('checkPortOccupancy', ports),
  containerAction: (id, action) => invoke('containerAction', id, action),
  containerBatchAction: (ids, action) => invoke('containerBatchAction', ids, action),
  inspectContainer: (id) => invoke('inspectContainer', id),
  listContainerFiles: (id, dir) => invoke('listContainerFiles', id, dir),
  downloadContainerFile: (id, remotePath, localPath) => invoke('downloadContainerFile', id, remotePath, localPath),
  uploadContainerFile: (id, localPath, remoteDir) => invoke('uploadContainerFile', id, localPath, remoteDir),
  commitContainer: (id, repository, tag, message, author) =>
    invoke('commitContainer', id, repository, tag, message, author),
  getContainerHealth: (id) => invoke('getContainerHealth', id),
  startDockerEvents: (jobId) => invoke('startDockerEvents', jobId),
  startLogs: (jobId, id, follow) => invoke('startLogs', jobId, id, follow),
  startExec: (jobId, id) => invoke('startExec', jobId, id),
  execWrite: (jobId, data) => invoke('execWrite', jobId, data),
  execResize: (jobId, cols, rows) => invoke('execResize', jobId, cols, rows),
  stopJob: (jobId) => invoke('stopJob', jobId),

  getStats: () => invoke('getStats'),
  getSystemInfo: () => invoke('getSystemInfo'),
  getDiskUsage: () => invoke('getDiskUsage'),
  pruneSystem: () => invoke('pruneSystem'),
  getCleanupOverview: () => invoke('getCleanupOverview'),
  runCleanup: (targets) => invoke('runCleanup', targets),
  openExternal: (url) => invoke('openExternal', url),

  listNetworks: () => invoke('listNetworks'),
  createNetwork: (name, driver, subnet) => invoke('createNetwork', name, driver, subnet),
  removeNetwork: (id) => invoke('removeNetwork', id),
  inspectNetwork: (id) => invoke('inspectNetwork', id),

  listVolumes: () => invoke('listVolumes'),
  createVolume: (name, driver) => invoke('createVolume', name, driver),
  removeVolume: (name) => invoke('removeVolume', name),
  inspectVolume: (name) => invoke('inspectVolume', name),
  pruneVolumes: () => invoke('pruneVolumes'),

  listCompose: () => invoke('listCompose'),
  composeAction: (project, action, configFiles, profiles) => invoke('composeAction', project, action, configFiles, profiles),
  composeConfig: (configFiles) => invoke('composeConfig', configFiles),
  readComposeEnv: (configFiles) => invoke('readComposeEnv', configFiles),
  writeComposeEnv: (configFiles, content) => invoke('writeComposeEnv', configFiles, content),
  chooseComposeFiles: () => invoke('chooseComposeFiles'),
  chooseComposeDirectory: () => invoke('chooseComposeDirectory'),
  listComposeFilesInDirectory: (directory) => invoke('listComposeFilesInDirectory', directory),
  deployCompose: (options) => invoke('deployCompose', options),

  listWsl: () => invoke('listWsl'),
  setWslState: (name, start) => invoke('setWslState', name, start),
  getWslStats: (name) => invoke('getWslStats', name),
  readWslConfig: () => invoke('readWslConfig'),
  writeWslConfig: (content) => invoke('writeWslConfig', content),
  chooseWslInstallDirectory: () => invoke('chooseWslInstallDirectory'),
  backupWslDistro: (name, filePath) => invoke('backupWslDistro', name, filePath),
  restoreWslDistro: (name, installDir, tarPath) => invoke('restoreWslDistro', name, installDir, tarPath),
  getWslVhdPath: (name) => invoke('getWslVhdPath', name),
  compactWslVhd: (name) => invoke('compactWslVhd', name),

  listHistory: () => invoke('listHistory'),
  clearHistory: () => invoke('clearHistory'),

  chooseBuildDirectory: () => invoke('chooseBuildDirectory'),
  chooseBuildScript: () => invoke('chooseBuildScript'),
  listBuildProjects: () => invoke('listBuildProjects'),
  saveBuildProject: (project) => invoke('saveBuildProject', project),
  removeBuildProject: (id) => invoke('removeBuildProject', id),
  readBuildFile: (projectId, file) => invoke('readBuildFile', projectId, file),
  writeBuildFile: (projectId, file, content) => invoke('writeBuildFile', projectId, file, content),
  startBuild: (jobId, projectId, argOverrides) => invoke('startBuild', jobId, projectId, argOverrides),
  cancelBuild: (jobId) => invoke('cancelBuild', jobId),
  listBuildRecords: (projectId) => invoke('listBuildRecords', projectId),
  clearBuildRecords: (projectId) => invoke('clearBuildRecords', projectId),

  getAiConfig: () => invoke('getAiConfig'),
  saveAiConfig: (config) => invoke('saveAiConfig', config),
  fetchAiModels: (providerId) => invoke('fetchAiModels', providerId),
  testAiConfig: (providerId, model) => invoke('testAiConfig', providerId, model),
  aiChat: (jobId, messages, context, modelRef, modules) => invoke('aiChat', jobId, messages, context, modelRef, modules),
  stopAiChat: (jobId) => invoke('stopAiChat', jobId),
  stopAiTool: (jobId, toolId) => invoke('stopAiTool', jobId, toolId),
  getAiToolPolicy: () => invoke('getAiToolPolicy'),
  listAiSessions: (moduleId) => invoke('listAiSessions', moduleId),
  saveAiSession: (session) => invoke('saveAiSession', session),
  removeAiSession: (id) => invoke('removeAiSession', id),
  clearAiSessions: (moduleId) => invoke('clearAiSessions', moduleId),

  getAutoLaunch: () => invoke('getAutoLaunch'),
  setAutoLaunch: (enabled) => invoke('setAutoLaunch', enabled),
  hideWindow: () => invoke('hideWindow'),
  showWindow: () => invoke('showWindow'),
  quitApp: () => invoke('quitApp'),

  listContexts: () => invoke('listContexts'),
  saveContext: (context) => invoke('saveContext', context),
  removeContext: (id) => invoke('removeContext', id),
  activateContext: (id) => invoke('activateContext', id),
  testContext: (id) => invoke('testContext', id),

  listWslFiles: (distro, dir) => invoke('listWslFiles', distro, dir),
  getWslHome: (distro) => invoke('getWslHome', distro),
  chooseLocalPath: (mode) => invoke('chooseLocalPath', mode),
  uploadWslFiles: (distro, sources, destDir) => invoke('uploadWslFiles', distro, sources, destDir),
  downloadWslFiles: (distro, sources, destDir) => invoke('downloadWslFiles', distro, sources, destDir),
  deleteWslFiles: (distro, paths) => invoke('deleteWslFiles', distro, paths),
  createWslDirectory: (distro, parent, name) => invoke('createWslDirectory', distro, parent, name),
  startWslShell: (jobId, distro, cols, rows) => invoke('startWslShell', jobId, distro, cols, rows),
  wslShellWrite: (jobId, data) => invoke('wslShellWrite', jobId, data),
  wslShellResize: (jobId, cols, rows) => invoke('wslShellResize', jobId, cols, rows),
  stopWslShell: (jobId) => invoke('stopWslShell', jobId),
  clipboardWriteText: (text) => invoke('clipboardWriteText', text),
  clipboardReadText: () => invoke('clipboardReadText'),

  getVoiceStatus: () => invoke('getVoiceStatus'),
  preloadVoiceModel: () => invoke('preloadVoiceModel'),
  transcribeVoice: (samples, language) => invoke('transcribeVoice', samples, language),
  getVoiceHotkey: () => invoke('getVoiceHotkey'),
  saveVoiceHotkey: (accelerator) => invoke('saveVoiceHotkey', accelerator),

  getOfflineAssets: () => invoke('getOfflineAssets'),

  createBackup: (sections, includeSecrets) => invoke('createBackup', sections, includeSecrets),
  listBackups: () => invoke('listBackups'),
  deleteBackup: (fileName) => invoke('deleteBackup', fileName),
  restoreBackup: (fileName, sections) => invoke('restoreBackup', fileName, sections),
  readBackupFile: () => invoke('readBackupFile'),
  importBackupFile: (content) => invoke('importBackupFile', content),
  getAutoBackupConfig: () => invoke('getAutoBackupConfig'),
  saveAutoBackupConfig: (config) => invoke('saveAutoBackupConfig', config),
  runAutoBackupNow: () => invoke('runAutoBackupNow'),

  getUpdateConfig: () => invoke('getUpdateConfig'),
  saveUpdateConfig: (config) => invoke('saveUpdateConfig', config),
  checkUpdate: () => invoke('checkUpdate'),

  getStarGateStatus: () => invoke('getStarGateStatus'),
  verifyGithubStar: (username) => invoke('verifyGithubStar', username),

  listTasks: () => invoke('listTasks'),
  saveTask: (task) => invoke('saveTask', task),
  removeTask: (id) => invoke('removeTask', id),
  runTaskNow: (id) => invoke('runTaskNow', id),

  getLanguage: () => invoke('getLanguage'),

  onEvent: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: AppEvent): void => listener(payload)
    ipcRenderer.on('app-event', handler)
    return () => ipcRenderer.removeListener('app-event', handler)
  }
}

contextBridge.exposeInMainWorld('api', api)
