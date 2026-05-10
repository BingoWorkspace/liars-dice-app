# 多人吹牛骰 Web App

一个基于 Node.js、Express 和原生 HTML/CSS/JavaScript 的轻量级多人网页骰子游戏。

## 功能概览

- 支持昵称创建房间和 4 位房号加入房间
- 每个房间最多 20 人
- 房主可开始游戏、切换模式、重置房间
- 支持 global 模式与 team 模式
- 房间与游戏状态全部保存在服务器内存中
- 前端通过 REST API + 轮询同步状态
- 后端保存最近 20 条事件，前端展示最近 5 条

## 运行方式

1. 进入项目目录

```bash
cd /home/admin/projects/liars-dice-app
```

1. 安装依赖

```bash
npm install
```

1. 启动服务

```bash
npm start
```

1. 浏览器访问

```text
http://localhost:3000
```

## 主要接口

- GET /health
- GET /api/state?roomId=xxxx&nickname=yyy
- POST /api/rooms
- POST /api/join
- POST /api/start
- POST /api/mode
- POST /api/action/bid
- POST /api/action/call
- POST /api/next-duel
- POST /api/reset
- POST /api/leave

## 说明

- 不使用数据库，服务重启后房间会清空
- team 模式下只显示自己和队友的骰子，揭示阶段显示当前对战相关骰子
- 当前实现优先保证结构清晰、易读和可直接运行
