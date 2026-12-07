import { app, Notification } from 'electron'
import { initializeDesktop } from './desktop'
import { startScheduler, stopScheduler } from './tasks'
import { checkUpdateOnStartup } from './update'
import { sendEvent } from './exec'
import { globalShortcut } from 'electron'
import { initVoiceHotkey } from './voice'
import type { UpdateInfo } from '../shared/types'

/** 应用运行期间每 6 小时自动检查一次更新；启动时先检查一次 */
const AUTO_UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000

function runAutoUpdateCheck(): void {
  void checkUpdateOnStartup().then((info) => {
    if (!info) return
    if (Notification.isSupported()) {
      new Notification({
        title: '发现新版本',
        body: `WSL Docker Manager ${info.latestVersion} 已发布，可在设置中查看并下载。`
      }).show()
    }
    sendEvent({
      type: 'updateAvailable',
      jobId: 'auto-update',
      data: JSON.stringify(info satisfies UpdateInfo)
    })
  })
}

app.on('before-quit', () => {
  stopScheduler()
  globalShortcut.unregisterAll()
})
startScheduler()
initializeDesktop()
initVoiceHotkey()
setTimeout(runAutoUpdateCheck, 5000)
setInterval(runAutoUpdateCheck, AUTO_UPDATE_INTERVAL_MS)
