# GachaLab · 1000亿分之一（1 in 100 Billion）

> 从地球历史上的 1000 亿人类中拆包抽卡，收录跨越纪元与大洲的普通人与历史群星。
>
> **原版出处声明**：本项目灵感与核心玩法源自原网站 **[100bcards.com (1 in 100 Billion)](https://100bcards.com)**，在此向原作者致敬，仅供学习交流与扩展体验使用。

基于零框架 TypeScript + Vite 8 + WebGL 3D 渲染构建，内置**三态自适应后端架构**：服务器默认开箱即用 **SQLite**（零外部数据库即可拥有登录、云存档、五维排行榜与 `/admin` 管理后台），兼容 **Supabase**，同时支持在 Cloudflare / Vercel 上零配置纯静态单机运行（与原网站 [100bcards.com](https://100bcards.com) 体验一致）。

---

## 核心特性

### 游戏玩法与单机体验
- **3D 拟真撕包与多卡平铺**：支持点击/拖拽撕开封口、十连平铺翻卡、快速模式与高稀有度（SSR/UR）庆典演出。
- **1000 亿人类档案图鉴**：覆盖五大时代与十大世界文明大区，内置**全部卡片 / 名人录 / 主题册 / 时间轴 / 文明地图**五种浏览视图与中英双语检索。
- **史料工坊与心愿共鸣**：重复人物与里程碑沉淀史料，定向兑换时代/文明主题包；选定心愿方向提升共鸣掉落。
- **个人档案与欧气统计**：实时对比 N/R/SR/SSR/UR 实测出率与理论概率，记录藏品时间跨度与最高评分卡牌。
- **程序化音效与多语言**：内置 Web Audio 合成音效、D 大调星河漫步循环 BGM，支持简体中文 / 繁體中文 / English 懒加载切换。

### 可选联机、实时同步、社交赠卡与管理后台
- **默认内置 SQLite（服务器极速部署）**：基于 Node 24 原生 `node:sqlite`，零 C++ 编译、零外部数据库依赖，启动即自动建表与增量迁移。
- **兼容 Supabase**：在 `.env` 填入 Supabase 配置并切换 `DB_DRIVER=supabase`（或 `auto`）即可平滑接入，仓库附带完整 RLS 迁移脚本 [`supabase/migrations/0001_gachalab_leaderboard.sql`](supabase/migrations/0001_gachalab_leaderboard.sql) 与 [`supabase/migrations/0002_social_gifts.sql`](supabase/migrations/0002_social_gifts.sql)、[0003_public_exhibitions.sql](supabase/migrations/0003_public_exhibitions.sql)。
- **纯单机自动降级**：`DB_DRIVER=none` 或静态托管不填数据库环境变量时，自动隐藏登录与排行入口、零加载数据库 SDK，纯 `localStorage` 本地游玩。
- **实时双向云同步**：SQLite 模式内置原生 SSE 推送中心，Supabase 模式接入 Realtime Channel；支持跨标签页/跨设备 500ms 秒级推拉合并、随机 16×16 像素史官头像与桌面 4:3 宽屏档案/账号弹窗。
- **玩家档案互看与社交赠卡 / 收件箱**：点击排行榜或搜索任意玩家可查看其 4:3 史官档案、个性签名与可筛选图鉴（支持「我未收录」高亮筛选与个人隐私开关）；支持好友间**拓片模式送图鉴**（送出不扣己卡、获赠卡不可二次转赠、服务端强制每日送/收次数上限），并在收件箱内提供实时到达提醒与**史官火漆信封拆封仪式动画**。
- **五维度全服排行榜**：综合档案榜 / 图鉴收藏榜 / 历史名人榜 / 单卡欧皇榜（支持点击瞻仰卡面档案）/ 欧气指数榜（满 20 张卡入榜）。
- **独立 `/admin` 管理后台**：独立轻量多页打包（SQLite 模式仅约 31 KB），支持玩家搜索与筛选、查看档案、**重置密码（自定义或生成随机临时密码并立即吊销旧会话）**、隐榜、封禁/解封、清榜/清存档、删除账号及操作审计日志。

---

## 快速部署

详细全平台部署与运维手册请查看 👉 **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**

### 1. Docker 极速启动（推荐，默认 SQLite 开箱即用）

使用 GitHub Actions 自动构建的多架构（`linux/amd64`、`linux/arm64`）镜像，10 秒上线完整联机版与 `/admin` 后台：

```bash
docker run -d \
  --name gachalab \
  --restart unless-stopped \
  -p 28100:3000 \
  -v $(pwd)/data:/app/data \
  -e DB_DRIVER=sqlite \
  -e ADMIN_USERNAMES=admin \
  ghcr.io/james-6-23/gachalab:latest
```

或使用 Docker Compose：

```bash
cp .env.example .env      # 可选：默认即为 SQLite，无需修改即可启动
docker compose up -d
```

- 游戏主页：`http://localhost:28100`
- 管理后台：`http://localhost:28100/admin`（先在首页注册 `ADMIN_USERNAMES` 中配置的用户名，默认 `admin`，即可直接登录后台）
- 健康检查：`http://localhost:28100/healthz`

### 2. Cloudflare Pages / Vercel 部署速查

| 模式 | 构建命令 | 输出目录 | 环境变量 |
| --- | --- | --- | --- |
| **纯静态单机版**（100bcards 风格） | `pnpm run build:client` | `dist` | 无需填写 |
| **联机排行榜版**（接入 Supabase） | `pnpm run build:client` | `dist` | `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`（需先在 Supabase 执行迁移 SQL 并关闭 Confirm Email） |

> 更多细节（含切换 Supabase 完整模式、关闭联机、SQLite 备份、Cloudflare Workers CLI 部署）请阅读 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)。

---

## 环境变量说明（`.env`）

完整模板见 [`.env.example`](.env.example)（或 JSON 配置模板 [`config.example.json`](config.example.json)）：

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `28100` | Docker 宿主机对外映射端口（容器内部固定监听 `3000`） |
| `DB_DRIVER` | `sqlite` | 数据库驱动：`sqlite`（默认内置）/ `auto`（填了 Supabase 用 Supabase，否则 SQLite）/ `supabase` / `none`（纯单机） |
| `SQLITE_PATH` | `./data/gachalab.db` | SQLite 文件路径（Docker 内默认 `/app/data/gachalab.db`） |
| `AUTH_SECRET` | 自动生成 | SQLite 会话 Token 签名密钥；留空时首次启动自动随机生成并持久化 |
| `ADMIN_USERNAMES` | `admin` | 首个管理员用户名白名单（英文逗号分隔），注册后自动授予管理员权限 |
| `GIFT_DAILY_SEND_LIMIT` | `5` | 每位玩家每日最多送出的图鉴次数（范围 `1–50`，服务端强制校验） |
| `GIFT_DAILY_RECEIVE_LIMIT` | `5` | 每位玩家每日最多领取的图鉴次数（范围 `1–50`，服务端强制校验） |
| `SUPABASE_URL` | 空 | Supabase Project URL（兼容 Supabase 时填写） |
| `SUPABASE_PUBLISHABLE_KEY` | 空 | Supabase Publishable Key（兼容旧版 `anon` key） |
| `SUPABASE_SECRET_KEY` | 空 | Supabase Secret Key（兼容旧版 `service_role` key，仅服务端读取，绝不下发浏览器） |
| `AUTH_EMAIL_DOMAIN` | `users.gachalab.app` | Supabase 用户名映射内部虚拟邮箱域名（不实际发信） |

---

## 本地开发

环境要求：**Node.js >= 24**、**pnpm 12+**

```bash
# 安装依赖
pnpm install

# 类型检查（前端 + 服务端）
pnpm run typecheck

# 运行全部单元测试与服务端集成测试
pnpm test

# 全量构建并启动本地服务（默认读取 .env，使用 ./data/gachalab.db）
pnpm run build
pnpm start

# 前后端分离开发（终端 1 启后端，终端 2 启 Vite 热更新）
pnpm run dev:server
pnpm run dev
```

---

## 项目结构

```text
GachaLab/
├── index.html                  # 主游戏入口
├── admin.html                  # 独立 /admin 管理后台入口
├── src/
│   ├── core/                   # 抽卡 RNG、评分公式、收集进度、存档合并、用户名校验
│   ├── cloud/                  # 双后端适配层（SQLite / Supabase / Standalone）
│   ├── ui/                     # 游戏界面、五维排行榜、账号与同步弹窗
│   ├── admin/                  # 独立管理后台前端代码
│   ├── render/                 # WebGL 3D 卡包、粒子特效、像素肖像、音频与 BGM
│   ├── data/                   # 历史人物库、卡包配置、心愿/天赋与多语言字典
│   └── styles/                 # 模块化样式表
├── server/                     # 零框架原生 Node HTTP 服务端 + node:sqlite + Supabase Admin API
├── supabase/migrations/        # Supabase PostgreSQL 建表、索引与 RLS 迁移 SQL
├── tests/                      # Vitest 单元测试与双后端 API 集成测试
├── docs/DEPLOYMENT.md          # 全平台部署与运维文档
├── Dockerfile                  # Node 24 Alpine 多阶段构建镜像
├── docker-compose.yml          # Docker Compose 编排
└── .github/workflows/docker.yml# GitHub Actions 自动测试与多架构 GHCR 构建
```

---

## 致谢与声明

- 本项目核心创意、世界观与基础玩法致敬并源自原网站 **[https://100bcards.com](https://100bcards.com)**。
- 如需体验官方原版，请直接访问 [https://100bcards.com](https://100bcards.com)。
- 本仓库仅作二次开发学习、功能扩展（图鉴检索、文明地图、工坊、可选排行榜与自托管部署）用途。
