import { app, Notification } from 'electron'
import { initializeDesktop } from './desktop'
import { startScheduler, stopScheduler } from './tasks'
import { checkUpdateOnStartup } from './update'

app.on('before-quit', stopScheduler)
startScheduler()
initializeDesktop()
// 静默检查更新：失败不提示，发现新版本时通过系统通知告知
setTimeout(() => {
  void checkUpdateOnStartup().then((info) => {
    if (!info || !Notification.isSupported()) return
    new Notification({ title: '发现新版本', body: `WSL Docker Manager ${info.latestVersion} 已发布，可在设置中查看并下载。` }).show()
  })
}, 5000)
