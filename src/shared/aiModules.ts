/** 应用功能模块定义，供 AI 助手「+」选择器与模型上下文共用 */
export interface AiModule {
  key: string
  label: string
  description: string
}

/** 未指定模块时会话归入 AI 助手，兼容历史数据 */
export const DEFAULT_AI_MODULE = 'ai'

/** 把应用页面 key 归一化为 AI 模块 key */
export function aiModuleForPage(page?: string): string {
  return page && AI_MODULES.some((item) => item.key === page) ? page : DEFAULT_AI_MODULE
}

/** 与应用左侧导航一一对应的模块清单 */
export const AI_MODULES: AiModule[] = [
  { key: 'dashboard', label: '总览监控', description: 'Docker 引擎版本、镜像/容器数量、CPU/内存/磁盘占用与 WSL 状态' },
  { key: 'images', label: '镜像管理', description: '镜像列表、删除与批量删除、推送到仓库、查看镜像详情与体积' },
  { key: 'scan', label: '漏洞扫描', description: '使用 Trivy 扫描镜像漏洞，按严重级别统计并查看 CVE 明细' },
  { key: 'containers', label: '容器管理', description: '容器创建、启动/停止/删除、实时日志查看与资源占用' },
  { key: 'networks', label: '网络管理', description: 'Docker 网络的列表、详情查看与删除' },
  { key: 'volumes', label: '数据卷', description: 'Docker 数据卷的列表、详情查看与清理' },
  { key: 'compose', label: 'Compose 项目', description: 'docker compose 项目的启动、停止与重建' },
  { key: 'builds', label: '镜像制作', description: '构建项目、Dockerfile、构建参数、构建历史与日志分析' },
  { key: 'cleanup', label: '磁盘清理', description: '悬空镜像、停止容器、未用网络/数据卷与构建缓存的可回收空间统计与清理' },
  { key: 'tasks', label: '定时任务', description: '按间隔调度磁盘清理、漏洞扫描、容器操作与系统通知' },
  { key: 'wsl', label: 'WSL 联动', description: 'WSL 发行版状态、预热保活、常驻会话与系统信息' },
  { key: 'history', label: '操作历史', description: '应用内执行过的 Docker / WSL 操作记录与结果' },
  { key: 'settings', label: '设置', description: 'Docker 接入方式、主题、托盘、保活与 AI 服务配置' },
  { key: 'manual', label: '使用手册', description: '应用内各功能的说明与常见操作指引' }
]

/** 把选中的模块 key 转成注入模型的系统提示文本 */
export function describeAiModules(keys: string[] | undefined): string {
  if (!keys?.length) return ''
  const picked = AI_MODULES.filter((item) => keys.includes(item.key))
  if (!picked.length) return ''
  return [
    '用户当前正在使用本应用的以下功能模块，回答时请优先结合这些模块的功能与常见操作：',
    ...picked.map((item) => `- ${item.label}：${item.description}`)
  ].join('\n')
}
