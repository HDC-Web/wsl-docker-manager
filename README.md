# WSL Docker Manager

> Windows 下基于 WSL 的 Docker 可视化管理工具。把命令行里繁琐的 WSL / Docker 操作收进一个桌面应用，同时保留 AI 助手、漏洞扫描、Compose 部署、多连接统一管理这些进阶能力。

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-blue.svg)
[![Release](https://img.shields.io/github/v/release/HDC-Web/wsl-docker-manager)](https://github.com/HDC-Web/wsl-docker-manager/releases)

## 功能特性

左侧菜单按使用场景分为 5 组，共 17 个页面：

**概览**
- **总览监控**：Docker / WSL 运行状态、容器与镜像概览、实时资源占用
- **AI 助手**：可接入多家 OpenAI 兼容模型，支持模块上下文、Markdown 渲染、按模块隔离会话、只读 Docker 命令执行与一键终止、漏洞扫描结果解读

**容器资源**
- **容器管理**：启动 / 停止 / 重启 / 删除、日志、终端、健康检查、创建容器
- **镜像管理**：拉取 / 删除 / 打标签 / 手动推送 / 批量操作
- **网络与数据卷**：列表、创建、删除、清理
- **Compose 管理**：项目发现、配置检查、环境变量编辑、**项目部署（`up -d`）**、重建 / 停止 / 拉取，支持项目目录、多配置文件、Profiles、构建参数
- **镜像制作项目**：集中管理本地构建项目与构建参数

**运维安全**
- **漏洞扫描**：集成 Trivy，支持 SARIF / SPDX 报告导出、忽略项管理、AI 解读
- **清理**：镜像 / 容器 / 网络 / 卷的批量清理
- **定时任务**：定时执行清理等操作
- **操作历史**：所有变更类操作的记录与回溯

**环境连接**
- **统一管理（Fleet）**：跨多个 WSL 发行版、TCP / SSH 远程 Docker 上下文聚合查看容器与镜像
- **WSL 管理**：发行版列表、状态、VHD 压缩、导出 / 导入

**系统**
- **设置**：连接（WSL / TCP / SSH）、SSH 私钥自动注入、主题与语言、托盘与自启、WSL 保活、多上下文、企业部署、备份与恢复、自动备份、自动更新、AI 服务商与参数
- **使用手册**：应用内文档

其他细节：深浅色 / 跟随系统、最小化到托盘、开机自启、中英文切换、命令面板（`Ctrl/Cmd + K`）、备份包部分恢复与密钥排除、静默安装与预置配置导入（`/S`、`/CONFIG=`）。

> 安装程序**不会**检测或安装 WSL2 / Docker CE，只安装管理程序本体。目标机器需预先具备运行环境。

## 技术栈

| 层 | 技术 |
|---|---|
| 桌面壳 | Electron 45 |
| 前端 | React 19 + TypeScript + Vite 6 + Ant Design 5 |
| 图表 / 终端 | Recharts、xterm.js |
| 构建 / 打包 | electron-vite、electron-builder（NSIS + portable） |
| 测试 | Vitest |

主进程通过 `wsl.exe -d <distro> -e docker ...`、`docker -H tcp://...`、`docker -H ssh://...` 调用 Docker；渲染层与主进程通过 `contextBridge` + `ipcMain.handle` 通信。

## 运行环境

- Windows 10 / 11
- 已安装 WSL2 与 Docker CE（或可连接的 TCP / SSH Docker 引擎）
- Node.js 20+（仅开发构建需要）

## 获取与安装

从 [Releases](https://github.com/HDC-Web/wsl-docker-manager/releases) 下载：

- `WSL.Docker.Manager.Setup.1.0.0.exe` — NSIS 安装包
- `WSL-Docker-Manager-1.0.0-portable.zip` — 便携版 zip 包，解压即可运行

静默安装（企业部署）：

```powershell
WSL-Docker-Manager-Setup.exe /S /CONFIG="C:\deploy\config.json"
```

预置配置会在首次启动时自动导入，原文件被改名为 `wdm-bootstrap.json.applied`。

### 首次启动与自动更新

- 首次启动会显示 GitHub Star 校验页：打开本仓库点击 Star，填写 GitHub 用户名后校验通过即可进入；校验仅查询 GitHub 公开 API，不保存密码或令牌，通过后本机不再提示。
- 更新源固定为本项目 GitHub Releases。应用启动后和运行期间（每 6 小时）自动检查更新，并校验下载地址来自官方仓库；发现新版本时通过系统通知提示，在「设置 → 自动更新」查看并下载，不会自动安装。

## 从源码开发

```bash
npm install
npm run dev        # 开发模式
npm run typecheck  # 类型检查
npm test           # 单元测试
npm run build      # 编译
npm run dist       # 打包，产物在 dist-v45/
```

打包使用 electron-builder；如在国内网络环境遇到二进制下载失败，可设置镜像：

```bash
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ npm run dist
```

## 离线部署

`resources/offline/` 用于放置离线资源（如 Trivy Linux 二进制）与说明文件。将 `trivy` 放入该目录后，可在「漏洞扫描」页点击「使用内置离线 Trivy」自动复制到 WSL 并配置路径。

> 注意：Trivy 采用 Apache-2.0 许可。若随应用分发 Trivy 二进制，必须一并附带其 LICENSE 与 NOTICE。

## 许可

本项目采用 [Apache License 2.0](LICENSE)，详见 [NOTICE](NOTICE)。

第三方依赖各自遵循其许可（主要为 MIT / Apache-2.0）。Docker、WSL、Windows 为其各自所有者的商标，本项目与 Docker, Inc. 及 Microsoft 无关联。

## 贡献

欢迎 Issue 与 Pull Request。提交代码前请运行 `npm run typecheck` 和 `npm test`。新增界面文案请同时补充 `src/renderer/i18n.ts` 与 `i18nExtra.ts` 的中英文条目。
