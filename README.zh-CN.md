# BoundHarness

一个契约驱动、故障默认阻断的 AI 软件工程 Harness。

[English](README.md) · [MIT](LICENSE) · 原生 Windows · [v1.0.0-rc.2](CHANGELOG.md)

![许可证 MIT](https://img.shields.io/badge/license-MIT-blue) ![平台 Windows](https://img.shields.io/badge/platform-Windows-0078d4) ![版本 1.0.0-rc.2](https://img.shields.io/badge/version-1.0.0--rc.2-orange)

> Agent 的声明需要执行证据支持。

BoundHarness 面向在 Windows 工作站上执行范围明确的软件工程任务的团队。GSD Core 提供原生规划和实施流程，Codex CLI 运行受监督的 Agent。BoundHarness 在 Agent 会话外记录批准、维护权威状态、执行验收，并控制文件交付。

## 核心设计

- **冻结批准契约。** 操作者确认范围、文件清单、可写路径、宿主工具和有限预算。SHA-256 将批准与输入和执行证据绑定。
- **确定性调度。** SQLite 状态机与单写者锁约束串行执行。输入漂移、越界变更、终态证据缺失或副作用不明都会阻断后续动作。
- **独立验证。** 审查与验证角色提供可核对的证据。控制域运行冻结的 JSON 用例，并由外置比较器判定结果。
- **人工治理交付。** 宿主只对批准的文件集建立本地 Git 提交。候选文件可以按事务记录晋升并在中断后继续，最终业务验收由项目负责人执行。

受信任的操作者控制域包括控制器、SQLite、外置判据和正式项目。实施角色在 Windows MXC 下使用独立候选工作区，验收进程使用只读工作区配置。完整流程为 **初始化 → 打开独立工作区 → 预检 → 批准 → 规划和实施 → 验证 → 准备并晋升本地文件 → 负责人验收**。参见[架构图](docs/architecture.md)和[执行生命周期](docs/execution-lifecycle.md)。

## 快速开始

准备原生 Windows、Node.js 24、PowerShell 7.5 或更新版本、Git for Windows，以及支持 MXC 权限配置的原生 `codex.exe`。只有使用 Python 验收适配器时才需要 Python。GSD Core 1.20.1 已固定在仓库归档中。

```powershell
git clone https://github.com/chituqionggui/bound-harness.git
Set-Location bound-harness
pwsh -NoProfile -NonInteractive -File ./tests/Check-Release.ps1
```

从[仅验证的报价示例](docs/getting-started.md)开始。使用虚构数据生成批次、创建独立工作区、安装固定 Core、检查 MXC 隔离并比较冻结用例。示例无需登录模型或调用模型。同一指南还介绍需另行授权的模型实施和本地交付。

| 任务 | 命令 |
| --- | --- |
| 准备和检查 | `init`、`workspace-open`、`inspect`、`init-profile`、`check-isolation`、`preflight` |
| 批准和执行 | `approve`、`verify-contract`、`context`、`run-one`、`run`、`watch`、`status` |
| 停止和恢复 | `stop`、`reconcile`、`resume`、`recover`、`clear-stop`、`restore-projection` |
| 本地交付 | `prepare`、`promote` |

命令参数见 [CLI 参考](docs/cli-reference.md)，按状态恢复的步骤见[恢复指南](docs/recovery.md)。

## 安全与验证范围

当前版本为 Windows 发布候选版，依赖可信宿主、受保护的控制和运行目录、Codex CLI 与 Windows MXC。检查覆盖批准的输入和已观测的执行证据。子角色调用采样可能滞后，逐文件晋升的中间状态可能被其他应用看到，真实模型端到端流程与宿主故障场景需要单独验证。运行时交付限于本地。[安全模型](docs/security-model.md) · [当前局限](docs/limitations.md) · [漏洞报告](SECURITY.md)

## 文档与贡献

- [接入指南](docs/getting-started.md)和[配置](docs/configuration.md)
- [架构](docs/architecture.md)、[生命周期](docs/execution-lifecycle.md)和[验证](docs/verification.md)
- [测试与贡献](CONTRIBUTING.md)、[工程约束](POLICY.md)和[变更记录](CHANGELOG.md)

BoundHarness 使用 [MIT 许可证](LICENSE)，是使用 GSD Core 和 Codex CLI 的独立项目。[第三方声明](THIRD_PARTY_NOTICES.md)列出归档内组件和适用许可证。
