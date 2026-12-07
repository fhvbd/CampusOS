# CampusOS

AI Powered Campus Operating System

---

## 项目简介

CampusOS 是一个面向大学生的智能校园助手。

目标：

整合校园系统

统一信息入口

引入AI能力

提升学习效率

---

## 核心功能

- 校园通知中心
- 智能课表
- 作业管理
- 日程管理
- AI学习助手
- 奖学金雷达
- 实习雷达

---

## 技术栈

Frontend

Flutter

Backend

FastAPI

Database

SQLite

AI

DeepSeek、OpenAI 兼容接口、Gemini

---

## AI 网关配置

在仓库根目录将 `.env.example` 复制为 `.env`，填写所用提供方的配置。使用 Node.js 22 启动，修改配置后重启服务。

```sh
# 开发
node --env-file=.env --import tsx server.ts

# 生产
npm run build
node --env-file=.env -e "process.env.NODE_ENV='production'; require('./dist/server/server.cjs')"
```

如果已通过终端或进程管理器设置这些环境变量，可以直接使用 `npm run dev` 或 `npm start`。密钥只填服务端环境变量，请保持变量名原样并保管好 `.env`。

| `AI_PROVIDER` | 服务端变量 |
| --- | --- |
| `auto`（默认） | 按顺序选择有 `DEEPSEEK_API_KEY` 的 DeepSeek、同时有 `AI_API_KEY` 和 `AI_BASE_URL` 的兼容接口、最后有 `GEMINI_API_KEY` 的 Gemini。 |
| `deepseek` | `DEEPSEEK_API_KEY` 必填。`DEEPSEEK_BASE_URL` 默认 `https://api.deepseek.com/v1`，`DEEPSEEK_MODEL` 默认 `deepseek-chat`。 |
| `openai_compatible` | `AI_API_KEY`、`AI_BASE_URL`、`AI_MODEL` 必填。填写服务商提供的基地址（含所需版本路径）或完整 `/chat/completions` 地址，以及对应的模型 ID。 |
| `gemini` | `GEMINI_API_KEY` 必填。`GEMINI_MODEL` 默认 `gemini-2.5-flash`，也可填写账号可用的其他 Gemini 模型 ID。 |

- DeepSeek 官方公告停用 `deepseek-chat`。使用官方服务时，按示例填 `DEEPSEEK_MODEL=deepseek-flash`。[DeepSeek 更新日志](https://api-docs.deepseek.com/updates/)
- Gemini 示例配置使用 `gemini-3.5-flash-lite`。Google 已将旧 `gemini-2.5-flash` 的请求路由到替代模型。[Gemini 模型弃用说明](https://ai.google.dev/gemini-api/docs/deprecations)
- 通义千问、智谱、Kimi、硅基流动、OpenRouter 和 OpenAI 可用 `openai_compatible` 接入。本机 Ollama 可设置 `AI_BASE_URL=http://127.0.0.1:11434/v1`、`AI_API_KEY=ollama`，`AI_MODEL` 填已安装的模型名。[Ollama 兼容接口说明](https://docs.ollama.com/api/openai-compatibility)

每次请求只发给选中的提供方。缺密钥、上游失败或超时时返回服务端规则 `server_rule` 和相应降级原因。模型成功响应带有 `provider`，模型名与用量以上游实际返回为准。网关继续限制请求体 128 KiB、单次输入 12,000 字符、回复 8,192 字符、上游 8 秒及每分钟 30 次请求。

---

## 开发状态

Planning

---

## 项目路线

V0.1

基础框架

V0.2

通知中心

V0.3

课表系统

V0.4

日程管理

V0.5

AI助手

V1.0

正式发布
