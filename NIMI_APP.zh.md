# MediKeep 家庭健康档案

MediKeep 是一款隐私优先的本地个人与家庭医疗健康档案桌面应用，完整内置原版 MediKeep（Python FastAPI、SQLite 与 Alembic 架构版本管理、React/Mantine 界面以及 CornerstoneJS DICOM 医学影像阅片器）。你可以在本机安全管理家庭成员档案、化验指标与参考区间、用药、病症、过敏史、疫苗接种、体征、就诊记录、医疗文档与 DICOM 影像，并按需唤起仅限本机运行的 **健康档案助手**（`Alt+H`）。

## 快速开始

1. 从 Nimi Home 直接启动 MediKeep，无需登录 Nimi 云端账号（`guest-preview`）。本地 MediKeep FastAPI + SQLite 服务会自动在你的 Nimi 宿主配置目录中启动。
2. 登录本地健康档案库（首次初始化会创建默认 `admin` 账号，初始密码 `admin123` 并提示修改；你也可以直接注册属于自己的本地账号）。
3. 在原版 MediKeep 界面中创建或切换患者档案，录入化验结果、用药、病症、过敏、疫苗、体征、就诊记录、上传 PDF 报告或 DICOM 影像。
4. 需要辅助解读时，点击右下角浮动按钮 **Health Copilot**（或按快捷键 `Alt+H`），在严格本机模式下使用 **化验结果通俗解读**、**用药清单整理** 或 **就医沟通准备**，也可按需使用本地 OCR 识别化验单/处方图片文字。

## 模型与配置

所有 AI 模型路由由 Nimi PC 上的 Nimi Center 统一管理，MediKeep 不会索要云端 API Key，且默认禁用上游 GitHub 版本更新外连检查。

- **私密健康助手（`assistant`，AI 功能必需，仅限本机）：** 在清单中声明为 `local_only: true`（`allowed_routes: [local]`）。Nimi Runtime 强制要求包含本地 SQLite 健康档案上下文的请求仅在你本机的本地文本模型上运行，绝不发送到云端大模型。
- **检验单与处方 OCR 提取（`ocr`，可选，仅限本机）：** 声明为 `local_only: true`（`allowed_routes: [local]`），仅在你主动选择本地检验单或处方图片时运行本地 `document.ocr` 提取文本供你核对。
- **跨应用只读集成（`io.github.nimiplatform.medikeep.records.v1`）：** 向已获 Nimi Home 明确授权的其他应用提供隐私安全的实时 SQLite 只读摘要（`records.get_summary`、`records.list_medications`），绝不泄露账号凭证、密码哈希或令牌。

## 隐私说明、医疗免责声明与数据处理

- **仅供参考，不构成医疗诊断或处方建议：** MediKeep 及本机健康档案助手输出的内容仅用于个人健康资料整理、通俗化科普与就诊前提问准备，**不替代** 专业医师的诊断、治疗或用药指导。如有异常指标、症状或用药调整需求，请务必咨询专业医疗人员。
- **本机操作系统隔离存储：** 所有 SQLite 数据（`medikeep-data/medikeep.db`）、持久化本机密钥（`medikeep-data/.secret_key`）、上传的医疗 PDF 与 DICOM 影像文件（`medikeep-data/uploads/`）、本地备份（`medikeep-data/backups/`）及日志（`medikeep-data/logs/`）均保存在本机 Nimi 宿主配置目录内。
- **零发布方外部直连：** 托管的 FastAPI 服务端严格绑定本地回环地址（`127.0.0.1`）并强制单进程随机宿主密钥校验。
- **断连安全保护：** 当 Nimi PC 连接短暂中断时，仅会干净中止正在运行的 AI 流与 OCR 任务，本地 SQLite 医疗档案库继续安全可用。

## 已知限制

- **AI 与 OCR 必须配置本地模型：** 为保护敏感健康隐私，`assistant` 与 `ocr` 槽位均强制 `local_only: true`；在 Nimi Center 配置本地模型之前，纯云端模型将被拦截。
- **单机本地 SQLite 存储：** 本桌面版将数据持久化在当前电脑的 SQLite 文件中，而非远程多机 PostgreSQL 服务器；请定期使用内置导出或备份功能归档副本。
- **本地档案库会话边界：** 应用内健康档案助手仅在你登录本地 MediKeep 账号后才读取实时 SQLite 患者上下文。

## 帮助与源码

- Nimi 适配仓库：https://github.com/nimiplatform/MediKeep
- 上游 MediKeep 项目（Apache-2.0）：https://github.com/afairgiant/MediKeep
- 问题反馈与支持：[Nimi Issues](https://github.com/nimiplatform/nimi/issues)
