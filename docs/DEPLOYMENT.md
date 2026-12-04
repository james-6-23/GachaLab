# GachaLab（1000亿分之一）全平台部署说明文档

> **原版出处声明**：本项目创意与核心玩法源自原网站 **[https://100bcards.com](https://100bcards.com)**，本仓库在此基础上进行了模块化重构与可选联机/排行榜/自托管扩展。

GachaLab 采用**一套代码、多后端自适应**架构，可根据你的部署环境与配置自动在以下模式间切换：

| 运行模式 | 触发条件 | 支持平台 | 功能特性 |
| --- | --- | --- | --- |
| **SQLite 完整版（服务器默认推荐）** | `DB_DRIVER=sqlite`（或未填写 Supabase） | Docker / 自建服务器 / VPS | **零外部数据库**、10 秒启动；完整支持用户名注册登录、云端自动存档同步、五维全服排行榜、独立 `/admin` 管理后台（含重置密码/封禁/隐榜/审计日志） |
| **Supabase 完整版** | `DB_DRIVER=supabase`（或 `auto`）+ 填齐 `URL / PublishableKey / SecretKey` | Docker / 自建服务器 | 数据托管在 Supabase PostgreSQL，同样支持完整登录、云存档、排行榜与 `/admin` 管理后台 |
| **Supabase 轻量联机版** | 仅配置 `VITE_SUPABASE_URL` + `VITE_SUPABASE_PUBLISHABLE_KEY` | Cloudflare Pages / Vercel 静态托管 | 零自建服务器即可拥有排行榜、云端存档与玩家登录（玩家管理与密码重置可在 Supabase Dashboard 操作） |
| **纯单机静态版（100bcards 风格）** | `DB_DRIVER=none`，或静态部署时不填任何数据库环境变量 | Cloudflare Pages / Vercel / Docker | 隐藏登录与排行榜入口，不加载数据库 SDK，零网络请求，全部存档保存在浏览器 `localStorage` |

---

## 一、Docker / 服务器极速部署（推荐，默认内置 SQLite）

适合个人 VPS、云服务器、NAS 或任何安装了 Docker 的主机。无需注册任何外部数据库，启动后即可直接使用排行榜与 `/admin` 管理后台。

### 方式 A：使用 GitHub Actions 自动构建的 GHCR 镜像（最省事）

每次推送代码到 `main` 分支或打 `v*` 标签，`.github/workflows/docker.yml` 会自动运行测试并构建 `linux/amd64` + `linux/arm64` 双架构镜像推送到：

```text
ghcr.io/<你的GitHub用户名>/gachalab:latest
```

在服务器上新建目录并创建 `docker-compose.yml`（或直接克隆本仓库）：

```bash
# 1. 可选：复制 .env 模板按需修改（不创建也能直接按 SQLite 默认配置启动）
cp .env.example .env

# 2. 一键启动（自动在 ./data/gachalab.db 创建 SQLite 数据库并建表）
docker compose up -d
```

或者直接用单条 `docker run` 命令极速启动：

```bash
docker run -d \
  --name gachalab \
  --restart unless-stopped \
  -p 28100:3000 \
  -v $(pwd)/data:/app/data \
  -e DB_DRIVER=sqlite \
  -e ADMIN_USERNAMES=admin \
  ghcr.io/<你的GitHub用户名>/gachalab:latest
```

启动后验证：

```bash
curl http://localhost:28100/healthz
# 预期返回：{"ok":true,"mode":"full","backend":"sqlite"}
```

- 游戏主页：`http://<你的服务器IP>:28100`
- 管理后台：`http://<你的服务器IP>:28100/admin`

### 方式 B：在 Docker 中切换为 Supabase 或纯单机模式

只需编辑同目录 `.env` 文件并执行 `docker compose up -d`（无需重新构建镜像）：

#### 1. 切换为 Supabase 完整版
先在 Supabase 项目的 **SQL Editor** 中依次执行 [supabase/migrations/0001_gachalab_leaderboard.sql](../supabase/migrations/0001_gachalab_leaderboard.sql) 与 [supabase/migrations/0002_social_gifts.sql](../supabase/migrations/0002_social_gifts.sql)、[0003_public_exhibitions.sql](../supabase/migrations/0003_public_exhibitions.sql)，然后在 `.env` 中修改：

```dotenv
DB_DRIVER=supabase
SUPABASE_URL=https://你的项目ID.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_SECRET_KEY=sb_secret_...
ADMIN_USERNAMES=admin
```

> 兼容说明：`SUPABASE_PUBLISHABLE_KEY` 同样兼容旧版 `anon` key，`SUPABASE_SECRET_KEY` 同样兼容旧版 `service_role` key；`secretKey` 仅在服务端使用，绝不暴露给浏览器。如果将 `DB_DRIVER=auto`，则填了 Supabase 自动走 Supabase，清空后自动切回 SQLite。

#### 2. 切换为纯单机模式（100bcards.com 风格）

```dotenv
DB_DRIVER=none
```

### SQLite 数据备份与恢复

所有玩家账号、云端存档、排行榜和管理员审计日志均存储在宿主机 `./data/gachalab.db`（WAL 模式）：

```bash
# 热备份 SQLite 数据库
cp data/gachalab.db data/gachalab-backup-$(date +%F).db
```

---

## 二、Cloudflare 部署（支持纯静态单机 & 接入 Supabase 联机）

Cloudflare 属于边缘无状态静态/无服务器环境，不支持本地持久化的 SQLite 文件，因此适合**纯单机版**或**搭配 Supabase 的联机版**。

### 1. 纯静态单机部署（Cloudflare Pages，零配置）

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**，选择你的 `GachaLab` 仓库。
2. 配置构建参数：
   - **Framework preset**：`Vite`
   - **Build command**：`pnpm run build:client`
   - **Build output directory**：`dist`
   - **Node version**（环境变量）：`NODE_VERSION=24`
3. **不填写任何数据库环境变量**，点击 **Save and Deploy**。
4. 部署完成后自动以纯单机模式运行（无登录按钮与排行榜，与 `100bcards.com` 一致）。

### 2. 带数据库联机部署（Cloudflare Pages + Supabase）

1. 在 [Supabase Dashboard](https://supabase.com/dashboard) 创建免费项目，进入 **SQL Editor** 依次执行 [supabase/migrations/0001_gachalab_leaderboard.sql](../supabase/migrations/0001_gachalab_leaderboard.sql) 和 [supabase/migrations/0002_social_gifts.sql](../supabase/migrations/0002_social_gifts.sql)、[0003_public_exhibitions.sql](../supabase/migrations/0003_public_exhibitions.sql)。
2. 进入 Supabase **Authentication → Providers → Email**，**关闭 Confirm email**（因为本应用采用纯用户名免邮箱注册，静态站无后端 `secretKey` 代理确认）。
3. 在 Cloudflare Pages 项目的 **Settings → Environment variables** 添加：
   - `VITE_SUPABASE_URL` = `https://你的项目ID.supabase.co`
   - `VITE_SUPABASE_PUBLISHABLE_KEY` = `sb_publishable_...`（从 Supabase **Settings → API Keys** 复制，**切勿填 Secret Key**）
4. 重新触发一次部署（Retry deployment），页面即自动点亮「登录 / 注册」、云端存档同步与五维全服排行榜！

> **关于 Cloudflare 部署下的管理员操作**：纯静态站绝不能暴露 `SUPABASE_SECRET_KEY`，因此 Cloudflare Pages 上的 `/admin` 会提示未启用服务端后台。你可以通过以下任一方式管理玩家与重置密码：
> - 直接在 Supabase Dashboard 的 **Authentication → Users** 重置密码/删除用户，在 **Table Editor → `profiles`** 勾选 `is_banned` 或 `leaderboard_hidden`；
> - 或在任意小服务器用 Docker 指向同一个 Supabase 项目运行 `/admin` 管理端。

### 3. 命令行方式部署（Cloudflare Workers Static Assets）

如果你更习惯用 `wrangler` CLI，在项目根目录先构建前端：

```bash
pnpm run build:client
npx wrangler pages deploy dist --project-name gachalab
```

---

## 三、Vercel 部署（支持纯静态单机 & 接入 Supabase 联机）

### 1. 纯静态单机部署（零配置）

1. 登录 [Vercel](https://vercel.com/new)，导入你的 `GachaLab` GitHub 仓库。
2. 确认构建配置：
   - **Framework Preset**：`Vite`
   - **Install Command**：`pnpm install --frozen-lockfile`
   - **Build Command**：`pnpm run build:client`
   - **Output Directory**：`dist`
3. 不配置任何环境变量，直接点击 **Deploy** → 即可获得全球 CDN 加速的纯单机版。

### 2. 带数据库联机部署（Vercel + Supabase）

1. 按上方步骤在 Supabase SQL Editor 依次执行 [supabase/migrations/0001_gachalab_leaderboard.sql](../supabase/migrations/0001_gachalab_leaderboard.sql) 与 [supabase/migrations/0002_social_gifts.sql](../supabase/migrations/0002_social_gifts.sql)、[0003_public_exhibitions.sql](../supabase/migrations/0003_public_exhibitions.sql)，并在 Supabase **Authentication → Providers → Email** 关闭 **Confirm email**。
2. 打开 Vercel 项目的 **Settings → Environment Variables**，添加（勾选 Production / Preview）：
   - `VITE_SUPABASE_URL` = `https://你的项目ID.supabase.co`
   - `VITE_SUPABASE_PUBLISHABLE_KEY` = `sb_publishable_...`
3. 进入 **Deployments** 点击 **Redeploy**（注意：修改 `VITE_*` 构建期变量后必须重新构建才会注入前端包）。
4. 完成后即可开启玩家注册登录、云端自动同步存档与五维排行榜；玩家封禁/重置密码同样可在 Supabase Dashboard 或自建 Docker 节点完成。

---

## 四、初始化首个管理员账号（Docker SQLite / Supabase 完整版通用）

1. 确认 `.env`（或 `config.json`）中的 `ADMIN_USERNAMES` 包含你准备使用的管理员用户名（默认 `admin`）。
2. 打开游戏主页 `http://<你的域名>/`，点击右上角 **登录 → 快速注册**，注册用户名 `admin` 并设置密码。
3. 服务端会自动授予该账号管理员权限；登录态与后台互通，点击账号弹窗中的 **管理后台** 按钮或直接访问 `/admin` 即可进入：
   - **总览 KPI**：注册玩家、已上榜人数、封禁数、隐榜数、全服累计开包数；
   - **玩家搜索与筛选**：按用户名/昵称模糊搜索，按正常/封禁/隐榜/管理员筛选；
   - **重置密码**：指定新密码或一键生成 12 位随机临时密码，立即吊销该玩家旧会话；
   - **资料与治理**：修改昵称、授予/撤销管理员、隐藏异常榜单、封禁/解封、清榜/清空存档、二次确认永久删除账号；
   - **操作审计日志**：完整留存每次管理动作与操作人。

---

## 五、本地开发调试

```bash
# 安装依赖
pnpm install

# 全量构建并启动本地服务（默认读取 .env，无配置自动启用 ./data/gachalab.db）
pnpm run build
pnpm start

# 或前后端分离热更新开发（终端 1 跑后端，终端 2 跑 Vite，/api 自动代理到 3000）
pnpm run dev:server
pnpm run dev
```
