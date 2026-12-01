WSL Docker Manager - 离线部署资源目录
========================================

本目录随安装包一起发布，用于内网/无互联网环境下的部署。

一、内置 Trivy（可选）
----------------------------------------
若目标机器无法联网下载 Trivy，请按以下步骤预置：

1. 在可联网的机器上下载对应架构的 Trivy Linux 二进制：
   https://github.com/aquasecurity/trivy/releases
   选择 trivy_<版本>_Linux-64bit.tar.gz（x86_64）或
   trivy_<版本>_Linux-ARM64.tar.gz（ARM 设备）。

2. 解压得到 trivy 可执行文件，将其复制到本目录，
   并保持文件名为：trivy

3. 在 WSL 发行版内执行（把 <Windows路径> 换成实际路径）：
   mkdir -p ~/.local/bin
   cp "/mnt/c/<Windows路径>/offline/trivy" ~/.local/bin/trivy
   chmod +x ~/.local/bin/trivy
   ~/.local/bin/trivy --version

4. 打开本程序 → 漏洞扫描 → 扫描引擎卡片，点击「使用内置离线 Trivy」，
   程序会自动把本目录的 trivy 复制到当前 WSL 用户目录、设置可执行权限并配置为扫描路径。
   也可手动在扫描设置中把 Trivy 路径填写为：~/.local/bin/trivy

程序「设置 → 企业部署 → 离线资源」会检测本目录是否存在 trivy 文件。

二、离线安装 Docker CE
----------------------------------------
Docker CE 安装默认走官方 apt 源。若内网无外网，请改用内网 apt 镜像源，
或在已 prepared 的 WSL 发行版中预先安装 Docker CE。
安装脚本 resources/install-environment.ps1 中的 Install-DockerCe 函数
可根据企业内网环境调整 apt 源地址。

三、批量部署
----------------------------------------
1. 在一台机器上完成所有设置（连接、上下文、AI 模型、定时任务等）。
2. 设置 → 企业部署 → 导出配置，得到 JSON 文件（内含明文 API Key，请妥善保管）。
3. 静默安装：
   WSL-Docker-Manager-Setup.exe /S /CONFIG="C:\deploy\config.json"
   安装程序只安装管理程序，不会检测或安装 WSL2 / Docker CE。
4. 程序首次启动会自动导入预置配置，并将配置文件改名为 wdm-bootstrap.json.applied。
