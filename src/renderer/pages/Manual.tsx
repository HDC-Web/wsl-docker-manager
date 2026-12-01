import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Card, Col, Empty, Input, Row, Space, Tag, Typography } from 'antd'
import { PrinterOutlined, SearchOutlined } from '@ant-design/icons'

const { Text, Title } = Typography

interface ManualSection {
  id: string
  title: string
  keywords: string
  content: ReactNode
}

function P({ children }: { children: ReactNode }): React.JSX.Element {
  return <div className="manual-paragraph">{children}</div>
}

function Code({ children }: { children: string }): React.JSX.Element {
  return <pre className="manual-code mono">{children}</pre>
}

const sections: ManualSection[] = [
  {
    id: 'overview',
    title: '1. 认识 WSL Docker 管理',
    keywords: '简介 界面 导航 配置目录 保存位置',
    content: (
      <>
        <P>
          这是一款 Windows 桌面工具，用图形界面管理运行在 WSL 里的 Docker。默认通过
          <Text code>wsl.exe -d Ubuntu-24.04 -e docker ...</Text>
          调用 Docker，也可以在设置中切换为 TCP 模式连接 Docker 引擎。
        </P>
        <P>
          窗口左侧是功能导航，顶部显示当前 Docker 引擎版本和“连接检测”按钮。所有设置、镜像制作项目、
          构建记录和漏洞扫描记录都保存在应用配置目录：
        </P>
        <Code>{'%APPDATA%\\wsl-docker-manage\\wsl-docker-manager.json'}</Code>
        <P>
          常用模块包括总览监控、镜像管理、漏洞扫描、容器管理、网络管理、数据卷、Compose 项目、
          镜像制作、WSL 联动、操作历史、设置和使用手册。
        </P>
      </>
    )
  },
  {
    id: 'install',
    title: '2. 安装与首次启动',
    keywords: '安装 启动 便携版 安装包 首次运行 升级',
    content: (
      <>
        <P>应用提供两种分发方式：</P>
        <ul>
          <li>
            <Text strong>安装包</Text>：<Text code>WSL Docker Manager Setup 1.0.0.exe</Text>
            ，运行后按向导安装，可选择安装目录并创建桌面快捷方式。
          </li>
          <li>
            <Text strong>便携版</Text>：<Text code>WSL Docker Manager 1.0.0.exe</Text>
            ，无需安装，双击即可运行。
          </li>
        </ul>
        <P>
          首次启动时应用会检测 Docker 连接，并自动执行一次 <Text code>docker info</Text> 预热 WSL 与 dockerd。
          如果顶部显示“Docker 未连接”，请按下面顺序排查：
        </P>
        <ol>
          <li>确认 WSL 发行版里已安装 Docker，并且 <Text code>docker info</Text> 能正常返回。</li>
          <li>打开“设置”，检查“接入模式”和“WSL 发行版名称”是否与实际环境一致。</li>
          <li>点击顶部“连接检测”重新连接；冷启动阶段首次检测失败会自动重试一次。</li>
        </ol>
        <P>
          升级时建议先关闭旧版本窗口（包括托盘里运行的实例），再安装或运行新版，避免旧进程占用端口或配置。
        </P>
      </>
    )
  },
  {
    id: 'connect',
    title: '3. Docker 接入与保持连接',
    keywords: '连接 WSL TCP 保活 常驻会话 预热 发行版 冷启动',
    content: (
      <>
        <P>
          在“设置 → Docker 连接”中选择接入模式。默认 <Text strong>WSL 模式</Text> 直接调用发行版中的
          <Text code>docker</Text> 命令，不经过登录 shell，因此单条命令开销很小；切换到 TCP 模式时，
          应用会通过 <Text code>docker -H tcp://host:port</Text> 连接引擎。
        </P>
        <P>
          WSL 模式下的冷启动通常慢于命令本身。应用提供两层保持连接的机制：
        </P>
        <ul>
          <li>
            <Text strong>WSL 保活间隔</Text>：按 1 / 5 / 10 / 30 分钟周期执行
            <Text code>docker info</Text>，让发行版和 Docker 保持热状态；设为 0 表示关闭。
          </li>
          <li>
            <Text strong>WSL 常驻会话</Text>：开启后建立一个
            <Text code>wsl.exe -d &lt;发行版&gt; -e sleep infinity</Text>
            常驻会话，直到应用退出。手动执行 <Text code>wsl --shutdown</Text> 后约 1.5 秒会自动重连。
          </li>
        </ul>
        <P>
          这两项都只在 WSL 模式下生效；TCP 模式无需保活。想要登录 Windows 后尽快进入热状态，
          可同时开启“开机自动启动”和“启动时最小化到托盘”。
        </P>
      </>
    )
  },
  {
    id: 'dashboard',
    title: '4. 总览监控',
    keywords: '总览 仪表盘 CPU 内存 网络 磁盘 stats 图表',
    content: (
      <>
        <P>
          总览页展示当前 Docker 的整体状态：容器 CPU / 内存 / 网络 IO / 块 IO 曲线、镜像与容器等对象的磁盘占用、
          WSL 发行版内存和磁盘概况，以及最近操作记录。
        </P>
        <P>
          资源数据来自 <Text code>docker stats --no-stream</Text> 和 <Text code>docker system df</Text>。
          刷新频率由“设置 → 界面与刷新”控制，默认 3 秒；如果不需要自动更新，可关闭“自动刷新”。
        </P>
        <P>
          图表中的容器名称可点击，会跳转到“容器管理”对应模块。
        </P>
      </>
    )
  },
  {
    id: 'images',
    title: '5. 镜像管理',
    keywords: '镜像 拉取 导入 导出 删除 批量删除 推送 登录 悬空',
    content: (
      <>
        <P>
          镜像页可以搜索仓库 / 标签 / ID，刷新列表，拉取远端镜像，导入本地 tar 包，以及查看镜像详情
          （JSON 格式的 inspect 输出）。
        </P>
        <P>
          行操作包含“详情”“导出”“推送”“删除”：
        </P>
        <ul>
          <li>
            <Text strong>删除</Text>按 <Text code>repo:tag</Text> 精确删除，避免同 ID 多标签被误删；悬空镜像才使用 ID 强制删除。
            被容器占用的镜像会提示原因并跳过。
          </li>
          <li>
            <Text strong>批量删除</Text>先勾选多行，再点工具栏“批量删除”。被容器占用的镜像复选框会禁用，
            确认后只删除未被引用的镜像，并汇总成功 / 跳过 / 失败数量。
          </li>
          <li>
            <Text strong>推送</Text>只推送镜像的原始标签，不自动改名。优先使用 WSL 中已有的
            <Text code>docker login</Text> 凭证；如果未登录或推送失败，可在弹窗临时填写用户名和密码，
            通过 <Text code>--password-stdin</Text> 登录后重试。临时凭证不会保存到配置文件或操作历史。
          </li>
          <li>
            <Text strong>清理悬空镜像</Text>对应 <Text code>docker image prune</Text>，用于回收没有标签引用的镜像层。
          </li>
        </ul>
        <P>
          拉取和推送过程都有实时日志，可随时停止任务。
        </P>
      </>
    )
  },
  {
    id: 'containers',
    title: '6. 容器管理',
    keywords: '容器 创建 启动 停止 重启 暂停 日志 终端 批量',
    content: (
      <>
        <P>
          容器页支持搜索名称 / 镜像 / ID / 状态 / 端口，开关“显示所有容器”可以包含已退出的容器，
          并提供“创建容器”弹窗。
        </P>
        <P>
          勾选多行后可批量执行启动、停止、重启、暂停、继续和删除。单行操作通常包括：
        </P>
        <ul>
          <li><Text strong>日志</Text>：查看容器输出，可勾选跟随日志。</li>
          <li><Text strong>终端</Text>：在容器内打开交互式终端。</li>
          <li><Text strong>详情</Text>：查看 inspect 信息、状态、端口、挂载等。</li>
          <li>单个生命周期操作：启动、停止、重启、暂停、继续、删除。</li>
        </ul>
        <P>
          所有破坏性操作都会二次确认；执行结果会写入“操作历史”。
        </P>
      </>
    )
  },
  {
    id: 'scan',
    title: '7. 镜像漏洞扫描',
    keywords: '漏洞 扫描 Trivy CVE 危险等级 安装 报告 记录',
    content: (
      <>
        <P>
          “漏洞扫描”页使用本地扫描引擎 <Text strong>Trivy</Text>，镜像内容不会上传云端。
          页面顶部显示引擎状态、版本和路径：
        </P>
        <ul>
          <li>点击“一键安装 Trivy 到 WSL”会安装到当前 WSL 用户的 <Text code>~/.local/bin/trivy</Text>，无需管理员权限。</li>
          <li>如果已自行安装，可在输入框中填写 WSL 路径或 Windows 路径，再点“保存路径”。</li>
          <li>首次扫描会下载漏洞数据库，可能需要几分钟；后续扫描会复用本地数据库。</li>
        </ul>
        <P>
          扫描结果按{' '}
          <Tag color="error">CRITICAL</Tag> <Tag color="warning">HIGH</Tag>{' '}
          <Tag color="processing">MEDIUM</Tag> <Tag color="success">LOW</Tag> <Tag>UNKNOWN</Tag>{' '}
          五级统计。明细表列出 CVE 编号、软件包、当前版本、修复版本和漏洞描述，CVE 可点击跳转详情。
        </P>
        <P>
          镜像列表的“扫描”按钮后面有“结果”按钮：该镜像已有记录时可直接打开对应结果，没有记录时置灰。
          扫描记录最多保留 50 条，可在页面下方回看或清空。TCP 模式下会把 Docker 地址通过
          <Text code>DOCKER_HOST</Text> 传给 Trivy。
        </P>
      </>
    )
  },
  {
    id: 'networks',
    title: '8. 网络管理',
    keywords: '网络 network 详情 删除 驱动',
    content: (
      <>
        <P>
          网络页列出所有 Docker 网络的 ID、名称、驱动和 Scope，并提供“详情”和“删除”操作。
          删除前请确认没有容器正在使用该网络；执行结果会记录到操作历史。
        </P>
      </>
    )
  },
  {
    id: 'volumes',
    title: '9. 数据卷',
    keywords: '卷 volume 挂载点 详情 删除 大小',
    content: (
      <>
        <P>
          数据卷页展示卷名称、驱动、挂载点、创建时间和占用大小。每行可查看“详情”或“删除”。
          删除卷会永久移除其中数据，请先确认没有容器依赖该卷。
        </P>
      </>
    )
  },
  {
    id: 'compose',
    title: '10. Compose 项目',
    keywords: 'docker compose up down restart pull yml',
    content: (
      <>
        <P>
          Compose 页会扫描当前可识别的 Compose 项目，显示项目名、状态、配置文件和服务数。
          每行支持 <Text code>UP</Text>、<Text code>DOWN</Text>、<Text code>RESTART</Text>、
          <Text code>PULL</Text> 四个动作，执行结果在弹窗中显示完整输出。
        </P>
        <P>
          点击“部署项目”可以选择项目目录（自动发现 <Text code>compose.yaml</Text> / <Text code>docker-compose.yml</Text>）
          或多个配置文件，填写项目名、环境变量文件与 Profiles，并按需勾选 <Text code>--build</Text>、
          <Text code>--pull always</Text>、<Text code>--force-recreate</Text>。应用会先检查配置语法，再执行
          <Text code>docker compose up -d</Text>；Windows 路径会自动转换为 WSL 路径。部署完成后列表会刷新，
          后续可用 UP / DOWN / RESTART / PULL 管理该项目。
        </P>
        <P>
          如果列表为空，请确认 <Text code>docker-compose.yml</Text> 或 <Text code>compose.yaml</Text>
          存在，然后点“刷新”。
        </P>
      </>
    )
  },
  {
    id: 'builds',
    title: '11. 镜像制作项目',
    keywords: '构建 Dockerfile 脚本 build-arg .dockerignore 模板 日志 构建后动作',
    content: (
      <>
        <P>
          “镜像制作”页用于管理本机镜像构建项目。新建项目时填写项目名称、项目目录、目标镜像标签，
          并选择构建方式：
        </P>
        <ul>
          <li><Text strong>Dockerfile</Text>：使用项目目录里的 Dockerfile 构建，可编辑 Dockerfile 和 <Text code>.dockerignore</Text>。</li>
          <li><Text strong>自定义脚本</Text>：指定一个脚本文件由应用执行，适合已有构建流水线。</li>
        </ul>
        <P>
          项目支持填写 <Text code>build-arg</Text> 构建参数、快速填充 Node / Python / Go / Java / 前端静态站点等模板，
          以及配置构建后动作。点击“开始制作”后会打开实时日志抽屉，可查看构建输出并随时“停止构建”。
        </P>
        <P>
          每次构建都会记录时间、结果、耗时和目标镜像；可在“构建记录”中查看历史日志或清空记录。
        </P>
      </>
    )
  },
  {
    id: 'wsl',
    title: '12. WSL 联动',
    keywords: 'wsl 发行版 启动 停止 资源 .wslconfig 内存 磁盘',
    content: (
      <>
        <P>
          “WSL 联动”页列出本机 WSL 发行版、状态、WSL 版本和是否为默认发行版。
          每行可以启动 / 停止发行版，或查看该发行版的内存、磁盘资源详情。
        </P>
        <P>
          页面下方是 <Text code>%USERPROFILE%\.wslconfig</Text> 编辑器。修改并保存后，需要执行
          <Text code>wsl --shutdown</Text> 才会生效；如果已开启“WSL 常驻会话”，应用会自动重连。
        </P>
      </>
    )
  },
  {
    id: 'settings',
    title: '13. 设置',
    keywords: '设置 主题 刷新 保活 常驻 自启 最小化 托盘',
    content: (
      <>
        <P>设置页按类型拆分为 6 个标签页，右上角按钮会随当前标签页切换：</P>
        <ul>
          <li><Text strong>Docker 连接</Text>：接入模式（WSL / TCP）、WSL 发行版名称、TCP 主机与端口。</li>
          <li><Text strong>界面与刷新</Text>：刷新间隔、自动刷新、主题。</li>
          <li><Text strong>WSL 保活</Text>：保活间隔、WSL 常驻会话。</li>
          <li><Text strong>桌面集成</Text>：开机自动启动、关闭窗口时最小化到托盘、启动时最小化到托盘。</li>
          <li><Text strong>AI 服务商</Text>：添加服务商、获取模型列表、勾选接入模型、测试连接。</li>
          <li><Text strong>AI 参数</Text>：默认模型、temperature、单次回复上限、系统提示词。</li>
        </ul>
        <P>
          非 AI 标签页使用右上角“保存设置”，AI 标签页使用“保存 AI 配置”。主题切换保存后立即生效；
          自启状态以 Windows 系统实际状态为准，保存时会同步到登录项。
        </P>
      </>
    )
  },
  {
    id: 'tray',
    title: '14. 系统托盘与后台运行',
    keywords: '托盘 右下角 图标 右键 自启 退出 隐藏 预热',
    content: (
      <>
        <P>
          应用图标位于 Windows 任务栏右下角通知区域。左键单击图标显示 / 隐藏窗口；右键菜单包含：
        </P>
        <ul>
          <li>Docker 状态、WSL 状态（点击 WSL 状态可刷新）</li>
          <li>预热 Docker</li>
          <li>开机自动启动、关闭窗口时最小化、启动时最小化</li>
          <li>WSL 常驻会话开关、WSL 保活间隔</li>
          <li>退出</li>
        </ul>
        <P>
          点击窗口右上角关闭按钮时，如果开启了“关闭窗口时最小化到托盘”，程序只是隐藏窗口，
          保活和常驻会话仍在后台运行。只有右键菜单选择“退出”才会真正结束应用并清理后台会话。
        </P>
      </>
    )
  },
  {
    id: 'history',
    title: '15. 操作历史',
    keywords: '历史 记录 审计 结果 详情',
    content: (
      <>
        <P>
          操作历史记录每次删除、推送、构建、容器操作、网络 / 卷变更等动作的时间、操作类型、目标、结果和详情。
          可点“刷新”重新读取，失败记录也会保留，便于排查。
        </P>
        <P>
          推送镜像时输入的临时账号和密码不会写入历史或配置文件。
        </P>
      </>
    )
  },
  {
    id: 'faq',
    title: '16. 常见问题',
    keywords: 'FAQ 排查 慢 未安装 删除无反应 推送失败 不生效 冷启动',
    content: (
      <>
        <P>
          <Text strong>Q：点击镜像 / 容器管理，首次加载要等十几秒？</Text>
          <br />
          A：通常是 WSL 冷启动或刚好有 <Text code>docker stats</Text> 在执行。应用已对列表查询做高优先级排队，
          并缩短重试等待；建议开启保活或常驻会话，让 WSL 保持 Running。
        </P>
        <P>
          <Text strong>Q：漏洞扫描页提示未检测到 Trivy？</Text>
          <br />
          A：当前 WSL 里还没有安装扫描器。点“一键安装 Trivy 到 WSL”，或在输入框填写已安装的可执行文件路径。
        </P>
        <P>
          <Text strong>Q：镜像删除点击后没反应？</Text>
          <br />
          A：请确认镜像是否被容器占用。单个删除和批量删除都会跳过占用镜像；悬空镜像使用 ID 删除，
          普通镜像使用 <Text code>repo:tag</Text> 精确删除。
        </P>
        <P>
          <Text strong>Q：推送镜像失败？</Text>
          <br />
          A：先在 WSL 中执行 <Text code>docker login</Text>，或在推送弹窗填写临时用户名 / 密码。
          应用只推送原始标签，不会自动修改 tag；私有仓库地址需要包含在镜像标签里。
        </P>
        <P>
          <Text strong>Q：修改 .wslconfig 后没有生效？</Text>
          <br />
          A：在 WSL 联动页保存配置后，执行 <Text code>wsl --shutdown</Text> 再启动发行版。
          开启常驻会话时应用会自动重连。
        </P>
        <P>
          <Text strong>Q：托盘图标不见了？</Text>
          <br />
          A：检查 Windows 通知区域的“显示图标”设置。只要没有在托盘菜单里选择“退出”，程序仍在后台运行。
        </P>
      </>
    )
  },
  {
    id: 'commands',
    title: '17. 常用命令速查',
    keywords: '命令 速查 wsl docker trivy 运维',
    content: (
      <>
        <P>以下命令可直接在 PowerShell 或 WSL 中运行，便于核对应用显示的状态：</P>
        <Code>{`# 查看 WSL 发行版与运行状态
wsl.exe -l -v

# 手动预热 Docker
wsl.exe -d Ubuntu-24.04 -e docker info

# 查看镜像 / 容器 / 资源占用
wsl.exe -d Ubuntu-24.04 -e docker images
wsl.exe -d Ubuntu-24.04 -e docker ps -a
wsl.exe -d Ubuntu-24.04 -e docker stats --no-stream

# 重启 WSL（会使常驻会话暂时中断后自动重连）
wsl.exe --shutdown

# 检查扫描器版本
wsl.exe -d Ubuntu-24.04 -e trivy --version`}</Code>
        <P>
          注意：<Text code>wsl --shutdown</Text> 会终止所有 WSL 发行版和 WSL2 轻量 VM，
          正在运行的容器也会停止，请谨慎使用。
        </P>
      </>
    )
  },
  {
    id: 'ai',
    title: '18. AI 助手与日志分析',
    keywords: 'AI 大模型 助手 日志分析 漏洞分析 DeepSeek 通义 Kimi Ollama API 密钥 报错 token 复制 命令 停止 工具',
    content: (
      <>
        <P>
          应用右下角有一个蓝色的 AI 悬浮按钮，<Text strong>在任何页面都可以点击弹出对话框</Text>，
          无需先切换到 AI 助手页。左侧菜单的“AI 助手”是同一套对话功能的完整页面版本，两者共享会话记录。
        </P>
        <P>
          支持同时配置<Text strong>多个服务商</Text>，包括同一厂家的多个账号。进入“设置 → AI 服务商”，
          从预设添加 DeepSeek、通义千问、Kimi、OpenAI、本地 Ollama，或选择自定义接口。
        </P>
        <ul>
          <li>填写 API 地址（根路径，例如 <Text code>https://api.deepseek.com/v1</Text>）与密钥；Ollama 可留空密钥。</li>
          <li>点击“获取模型列表”会从 <Text code>/models</Text> 接口自动拉取可用模型，再勾选需要接入的模型。</li>
          <li>接口不支持列表时，可在“手动填写模型名”输入框中逐个添加。</li>
          <li>开关可临时停用某个服务商；停用后其模型不再出现在选择列表中。</li>
          <li>密钥仅保存在本机配置文件；重新填写时留空表示保留原密钥。</li>
          <li>“测试连接”会用该服务商的模型发一条最小请求，验证地址、密钥与模型名是否正确。</li>
          <li>在“默认模型”中指定全局使用的模型；temperature 越低回答越稳定，maxTokens 控制回复长度。</li>
        </ul>
        <P>
          模型切换框位于<Text strong>输入框内的右下角</Text>（发送按钮左侧），可随时切换已接入的模型，切换后立即生效。
          输入框内的 <Text code>+</Text> 按钮可<Text strong>勾选当前要讨论的功能模块</Text>（可多选），例如“镜像管理”“漏洞扫描”，
          模型会据此给出更贴合该模块的回答。从某个页面打开对话框时，会自动勾选该页面对应的模块；如需更换，点击 + 取消或勾选即可。
        </P>
        <P>
          输入框左侧还可新建会话、切换历史会话（悬浮面板）与打开模型设置，右侧的圆形按钮发送问题（Enter 发送，Shift+Enter 换行）。
        </P>
        <P>
          聊天记录按模块独立保存：在容器管理里的对话不会出现在漏洞扫描的历史中。切换到另一个模块时会自动开启新对话；
          切回原模块仍可查看该模块此前的会话。“清空会话”也只清空当前模块的记录，不影响其它模块。
        </P>
        <P>
          勾选模块后，提问时会<Text strong>自动附带该模块的实时数据快照</Text>，让模型基于真实数据回答，而非凭空猜测。例如勾选“容器管理”后问“当前运行的容器有多少、资源占用如何”，
          模型会收到容器总数、运行状态，以及每个容器的 CPU、内存、网络、磁盘占用；勾选“总览监控”会附带引擎版本、镜像/容器数量与磁盘汇总；勾选“镜像管理/网络/数据卷/Compose/WSL/漏洞扫描/操作历史”也会附带对应列表或统计。
          数据来自本机 Docker / WSL 的实时查询，采集需要一点时间；若某项数据暂时不可用，模型会如实说明。不勾选任何模块则只按你的问题文本回答。
        </P>
        <P>
          在“镜像漏洞扫描”结果卡片点击“AI 分析”，会把漏洞等级统计与明细带入对话框；
          在“镜像制作 → 构建日志”点击“AI 分析日志”，或在“容器管理 → 实时日志”点击“AI 分析”，
          会把对应日志内容带入。这些内容会就地弹出右下角对话框，不会打断当前页面，并自动填入引导问题。
          带有分析材料时，模型会优先依据材料中的错误原文回答，不会额外拉取模块实时快照，也不会为分析已有错误而调用命令工具。
        </P>
        <P>
          AI 的回答按 Markdown 渲染，标题、表格、代码块、加粗都会正确显示；代码块右上角有“复制”按钮，
          每条回答底部也有“复制”按钮可复制整段文本，并显示本次调用消耗的 token（提示 / 补全 / 合计）。
        </P>
        <P>
          当模型需要核实时况时，会<Text strong>自动调用只读 Docker 命令工具</Text>（如 <Text code>docker ps</Text>、
          <Text code>docker stats --no-stream</Text>、<Text code>docker logs</Text> 等）。对话中会出现命令卡片，
          实时显示命令内容、执行状态与输出。工具<Text strong>仅允许查询类命令</Text>，所有删除、启停、构建、推送等修改操作都会被拒绝；
          含 Shell 特殊符号的命令也会被拦截。若命令用于持续获取实时数据（如 <Text code>docker logs -f</Text>、
          不带 <Text code>--no-stream</Text> 的 stats），卡片会展示滚动输出并提供<Text strong>停止</Text>按钮，
          点击后立即终止命令进程并结束本轮对话，模型不会再继续生成。
        </P>
        <P>
          会话会保存在本地，并按日期自动归类（今天 / 昨天 / 具体日期），同一会话内跨天也会显示日期分隔线；
          可在 AI 助手页的会话列表中切换、删除或清空。对话内容会发送到所选模型服务商，
          请勿在问题中粘贴密钥、密码等敏感信息。本地 Ollama 模式下数据不会离开本机。
        </P>
      </>
    )
  },
  {
    id: 'cleanup',
    title: '19. 磁盘清理与定时任务',
    keywords: '磁盘 清理 回收 悬空镜像 构建缓存 定时 计划任务 自动',
    content: (
      <>
        <P>
          <Text strong>磁盘清理中心</Text>聚合展示悬空镜像、停止的容器、未使用网络 / 数据卷与构建缓存的可回收空间。
          勾选需要清理的类型后可一键执行，预计可回收容量会实时汇总；仅清理 Docker 判定为未使用的资源，
          运行中的容器与正在使用的镜像不受影响。执行前有二次确认，结果逐项显示成功或失败原因。
        </P>
        <P>
          <Text strong>定时任务</Text>支持按间隔（最小 1 分钟）重复执行四类动作：磁盘清理、镜像漏洞扫描、容器启停重启、系统通知。
          任务由应用主进程调度，仅在应用运行时执行，执行结果通过 Windows 系统通知显示；
          可随时启停、编辑、立即执行或删除任务。需要长期后台调度时请让应用保持运行（可配合托盘最小化）。
        </P>
      </>
    )
  },
  {
    id: 'customize',
    title: '20. 多环境与界面定制',
    keywords: '上下文 多环境 发行版 远端 主题 跟随系统 语言 英文 国际',
    content: (
      <>
        <P>
          <Text strong>连接上下文</Text>可为不同的 WSL 发行版或远端 Docker 引擎分别建立配置，一键切换。
          切换后所有 Docker 操作、实时数据快照与 AI 分析都会指向新环境；不启用任何上下文时使用“Docker 连接”中的默认设置。
        </P>
        <P>
          <Text strong>界面定制</Text>支持浅色、深色与<Text code>跟随系统</Text>三种主题；语言可选简体中文、English 或跟随系统，
          修改后保存即生效。界面语言影响导航与全局文案，主题会随系统配色自动切换。
        </P>
        <P>
          <Text strong>容器增强</Text>包括：容器详情页的<Text code>文件管理</Text>标签（基于 docker cp 浏览目录、上传与下载文件）、
          <Text code>提交镜像</Text>按钮（将容器当前状态保存为新镜像）、端口映射一键在浏览器打开、实时日志的关键词过滤 / 高亮 / 导出，
          以及运行中容器的健康状态标签。
        </P>
      </>
    )
  }
]

export default function ManualPage(): React.JSX.Element {
  const [keyword, setKeyword] = useState('')
  const filtered = useMemo(() => {
    const query = keyword.trim().toLowerCase()
    if (!query) return sections
    return sections.filter((section) =>
      `${section.title} ${section.keywords}`.toLowerCase().includes(query)
    )
  }, [keyword])

  const jumpTo = (id: string): void => {
    const container = document.querySelector('.ant-layout-content')
    const target = document.getElementById(`manual-${id}`)
    if (!container || !target) return
    const top =
      target.getBoundingClientRect().top -
      container.getBoundingClientRect().top +
      container.scrollTop -
      16
    container.scrollTo({ top, behavior: 'smooth' })
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h2 className="page-title">使用手册</h2>
          <Text type="secondary" className="muted">
            从安装到高级功能的完整说明 · 版本 1.0.0
          </Text>
        </div>
        <Space>
          <Tag color="blue">离线可用</Tag>
          <Button icon={<PrinterOutlined />} onClick={() => window.print()}>
            打印手册
          </Button>
        </Space>
      </div>

      <Row gutter={16}>
        <Col xs={24} md={8} lg={6}>
          <Card size="small" title="目录" style={{ position: 'sticky', top: 16 }}>
            <Space direction="vertical" style={{ width: '100%' }} size={10}>
              <Input
                allowClear
                prefix={<SearchOutlined />}
                placeholder="搜索章节关键词"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
              {filtered.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未找到匹配章节" />
              ) : (
                filtered.map((section) => (
                  <Button
                    key={section.id}
                    type="link"
                    style={{ textAlign: 'left', paddingLeft: 0, whiteSpace: 'normal', height: 'auto' }}
                    onClick={() => jumpTo(section.id)}
                  >
                    {section.title}
                  </Button>
                ))
              )}
            </Space>
          </Card>
        </Col>

        <Col xs={24} md={16} lg={18}>
          {filtered.length === 0 ? (
            <Card size="small">
              <Empty description="换个关键词试试，例如“推送”“扫描”或“托盘”" />
            </Card>
          ) : (
            filtered.map((section) => (
              <Card
                key={section.id}
                id={`manual-${section.id}`}
                size="small"
                style={{ marginBottom: 16, scrollMarginTop: 16 }}
                title={
                  <Title level={4} style={{ margin: 0 }}>
                    {section.title}
                  </Title>
                }
              >
                {section.content}
              </Card>
            ))
          )}
        </Col>
      </Row>
    </div>
  )
}
