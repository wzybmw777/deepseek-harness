---
description: "企业版登录、管理控制台与 Harness 工作区入口。"
kind: "package-reference"
---

# @deepseek-ai/dsh-enterprise-web

[English](README.md) | 中文

## 概述

DSH 企业部署的浏览器外壳。它渲染登录页、管理控制台，以及把已登录成员送进所属团队 Harness 工作区的入口。

本应用只负责呈现。账户、团队、角色、套餐、渠道、用量与审计的每一项判断都属于 Host 插件 [`@deepseek-ai/dsh-enterprise-console`](../../packages/experimental/enterprise-console)，租户网关也由该插件提供。外壳携带插件签发的会话 Cookie 调用其 `/enterprise/api/*` 路由，自身不保存凭据，也不做任何授权判断。

## 目录

- [使用方式](#use-this-app)
- [本应用包含什么](#what-lives-here)
- [本应用不包含什么](#what-does-not-live-here)
- [开发](#development)
- [已知限制与延后事项](#known-limitations-and-deferred-work)

## 使用方式

在已经运行控制台插件的部署中构建：

```bash
pnpm --filter @deepseek-ai/dsh-enterprise-web build
```

构建产出的静态资源由控制台插件从其配置的 `distRoot` 提供。独立开发服务器只适合调整布局：它背后没有 API，在接入真实控制台之前，每个需要登录的视图都将是空的。

## 本应用包含什么

- `src/pages/` —— 登录页、控制台各分区与工作区入口。
- `src/layouts/` —— 控制台框架与导航。
- `src/components/` —— 跨页面复用的控件。
- `src/lib/` —— 调用控制台路由的 API 客户端与会话辅助函数。

## 本应用不包含什么

- 认证与会话签发，属于控制台插件。
- 租户容器生命周期与 `/t/<team-slug>/harness/` 网关。
- 任何管理授权规则。外壳会隐藏它认为成员无权使用的控件，但隐藏只是体验优化，不是权限校验；服务端会对每个请求重新判定。

## 开发

```bash
pnpm --filter @deepseek-ai/dsh-enterprise-web dev
pnpm --filter @deepseek-ai/dsh-enterprise-web typecheck
```

React 的类型声明由工作区根提供。本清单刻意不声明 `@types/react` 与 `@types/react-dom`：包内本地副本会拖慢 TypeScript 的 JSX 检查，`verify-package-dependencies` 也会将其判为违规。

## 已知限制与延后事项

- 本应用没有自己的测试套件。其行为通过控制台插件的 API 测试与线上部署检查端到端覆盖，两者调用的正是本应用所调用的路由。
- 布局固定为控制台的桌面断点，窄视口下暂无紧凑导航。
