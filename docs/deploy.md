# Docker 部署

用 Docker Compose 在一台服务器上跑起 feiAI：Postgres、网页（含管理后台、开放接口、远程 MCP）、Worker（生成任务和自动抠图）。
数据库迁移和管理员账号在启动时自动完成，升级只需要换镜像版本。

- [准备](#准备)
- [第一次部署](#第一次部署)
- [HTTPS 和反向代理](#https-和反向代理)
- [升级](#升级)
- [备份与恢复](#备份与恢复)
- [内网 / 离线部署](#内网--离线部署)
- [多 Worker 与资源](#多-worker-与资源)
- [从源码部署迁移过来](#从源码部署迁移过来)
- [自己构建镜像](#自己构建镜像)
- [常见问题](#常见问题)

## 准备

- Docker 24+ 和 Docker Compose v2.20+（`docker compose version` 查看）
- 2 核 CPU、2GB 内存起步（Worker 自动抠图默认的 U²-Net 模型多占约 0.45GB；内存紧张时用 `CUTOUT_MODEL=u2netp`，约 0.1GB）
- 磁盘：web、worker 镜像各约 110MB（下载大小，压缩后），抠图模型第一次用到时下载到 `data` 卷（默认的 U²-Net 约 176MB），再加上生成的图片和视频。文件多了以后可以改用对象存储（`STORAGE_DRIVER=s3`）
- 镜像支持 `linux/amd64` 和 `linux/arm64`

镜像发布在 GitHub Container Registry：

| 镜像 | 内容 |
|---|---|
| `ghcr.io/began-zhao/feiai-web` | 网页和接口；也带着初始化脚本（迁移、创建管理员） |
| `ghcr.io/began-zhao/feiai-worker` | 生成任务、自动抠图、音频处理与高清成片 |

标签：`0.4.0` 这样的具体版本、`0.4`（这个小版本的最新补丁）、`latest`（最新正式版）、`edge`（master 分支的最新代码，只有 amd64，不建议生产使用）。

## 第一次部署

```bash
mkdir -p /opt/feiai && cd /opt/feiai
# 部署文件在仓库的 deploy/ 目录，建议把 master 换成你要部署的版本标签（如 v0.4.0）
base=https://raw.githubusercontent.com/began-zhao/feiAI/master/deploy
curl -fsSL -O $base/docker-compose.yml -O $base/.env.example -O $base/backup.sh -O $base/restore.sh
chmod +x backup.sh restore.sh
cp .env.example .env
```

编辑 `.env`，至少填两项：

```bash
FEIAI_SECRET=$(openssl rand -base64 32)    # 加密保存模型 API Key，设置后不要再改
POSTGRES_PASSWORD=$(openssl rand -hex 16)  # 数据库密码（用十六进制，避免特殊字符破坏连接串）
```

建议同时把 `FEIAI_VERSION` 改成具体版本号（如 `0.4.0`），升级时心里有数。然后启动：

```bash
docker compose up -d
docker compose ps              # migrate 显示 Exited (0)，web 显示 healthy 就好了
docker compose logs migrate    # 没设 ADMIN_PASSWORD 时，这里有自动生成的管理员密码（只生成一次）
```

默认只监听本机：`http://127.0.0.1:3000`。内网直接访问（不经过反向代理）时，在 `.env` 里设置 `FEIAI_BIND=0.0.0.0`。

登录后在「管理后台 → 模型渠道」里添加模型（火山方舟、阿里云百炼、OpenAI 兼容接口……）。还没有配置真实模型时，可以用内置的 Mock 演示模型体验完整流程。

**`FEIAI_SECRET` 要单独保存一份**（密码管理器里）。数据库备份里的模型 Key 是用它加密的，丢了只能在后台重新填写所有 Key。

### 服务说明

| 服务 | 说明 |
|---|---|
| `postgres` | Postgres 17，数据在 `pgdata` 卷 |
| `migrate` | 一次性任务：建库、执行迁移、创建管理员和默认模板，完成后退出。每次 `up` 都会跑一遍，已经执行过的不会重复 |
| `web` | 网页、接口、远程 MCP，端口 3000。等 `migrate` 成功后才启动 |
| `worker` | 生成任务和自动抠图。停止时最多等 2 分钟，让正在执行的任务做完 |

上传的图片、生成结果、排版字体和抠图模型都在 `data` 卷的 `/data` 目录下（`storage`、`fonts`、`models`）。

### 配置项

`.env.example` 里每一项都有说明，常用的：

| 变量 | 说明 |
|---|---|
| `FEIAI_VERSION` | 镜像版本，默认 `latest` |
| `FEIAI_REGISTRY` | 镜像仓库，默认 `ghcr.io/began-zhao`。拉取慢时换成内部仓库（见[内网部署](#内网--离线部署)） |
| `FEIAI_BIND` / `FEIAI_PORT` | 监听地址和端口，默认 `127.0.0.1:3000` |
| `FEIAI_PUBLIC_URL` | 对外地址，如 `https://feiai.example.com`。开放接口返回的文件链接、接口文档、MCP 配置会用它 |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | 初始管理员。账号已存在时不会修改 |
| `STORAGE_DRIVER` 和 `S3_*` | 文件存储：`local`（`data` 卷）或 `s3`（S3 兼容的对象存储） |
| `CUTOUT_MODEL` | 自动抠图模型：`u2net`、`u2netp`、`birefnet-lite`、`off` |
| `HF_ENDPOINT` | 抠图模型的下载镜像，国内服务器可以用 `https://hf-mirror.com` |
| `WORKER_CONCURRENCY` | 每个 Worker 同时执行的任务数，默认 4 |
| `WORKER_FILM` | v0.6.0 起 Compose 默认开启。每个 Worker 额外串行合成一条高清成片。设为 `off` 可关闭高清队列 |
| `SPEECH_*` | 可选。未保存后台配音配置时使用。Web 和 Worker 须配置一致，详见[音频模型与队列](audio-film.md) |
| `VISION_CHAT_URL`、`VISION_API_KEY`、`VISION_MODEL`、`VISION_PRICE` | 可选，仅 Web 使用。接入前核对[采样图外发、报价和素材迁移说明](creative-tools.md) |
| `MOCK_PROVIDER` | Mock 演示模型：`auto`（还没有真实模型时显示）、`on`、`off` |
| `TZ` | 时区，默认 `Asia/Shanghai` |

改了 `.env` 之后执行 `docker compose up -d` 生效（只会重建配置变了的容器）。

## HTTPS 和反向代理

生产环境放在 HTTPS 反向代理后面，并在 `.env` 里设置 `FEIAI_PUBLIC_URL`。代理需要：

- 传 `X-Forwarded-Proto`（会话 cookie 才会带 `Secure`）和 `X-Forwarded-Host`
- 请求体上限 64MB 以上（批量导入一次最多约 40MB）
- 读超时 60 秒以上（开放接口的 `?wait=` 长轮询最长 30 秒）

Caddy（自动申请证书，默认就满足上面几条）：

```
feiai.example.com {
    request_body {
        max_size 64MB
    }
    reverse_proxy 127.0.0.1:3000
}
```

Nginx：

```nginx
server {
    listen 443 ssl http2;
    server_name feiai.example.com;
    # ssl_certificate ... ;

    client_max_body_size 64m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 120s;
        # 视频支持拖动进度条（Range 请求），不要缓冲大文件
        proxy_buffering off;
    }
}
```

## 升级

升级到 v0.6.0 时先暂停新任务并排空队列。保留原有 `FEIAI_SECRET`，更新部署目录的 Compose 文件，核对新增配置。恢复旧版本前须处理新增音色和成片草稿，详见[升级与回退](audio-film.md#升级与回退)。

```bash
cd /opt/feiai
./backup.sh                          # 先备份
# 修改 .env 里的 FEIAI_VERSION，比如 0.4.0 → 0.4.1；用 latest 的话这一步跳过
docker compose pull
docker compose up -d                 # migrate 会自动执行新版本的迁移，然后重启 web 和 worker
docker compose logs migrate          # 确认迁移成功
```

升级前看一眼对应版本的发布说明，`docker-compose.yml` 有变化时一起更新（重新下载 `deploy/` 下的文件，`.env` 不用动）。

迁移只能向前执行。要退回旧版本：把 `FEIAI_VERSION` 改回去，再用升级前的备份恢复（见下一节）。

### 画布分组工作流升级

迁移 `0011_canvas_scopes` 将工作流唯一索引改为画布 ID 与发布范围的组合。原工作流保留原 ID 和版本，空范围表示整张画布。旧画布的同名节点组在首次编辑保存时获得分组 ID，重命名不会改变发布范围。已提交批次继续读取原有快照。

先备份数据库和文件，暂停旧版的画布写入，执行迁移，再切换 Web 和 Worker。用同一画布分别发布两个分组，更新其中一个，检查另一个版本与旧批次保持不变。回退时停写并恢复升级前的备份，避免旧应用把多份工作流当作同一份覆盖。备份之后创建的分组和任务需在回退前单独留存。

## 备份与恢复

### 备份

```bash
./backup.sh                 # 备份到 ./backups
./backup.sh /mnt/nas/feiai  # 或者指定目录
```

每次生成两个文件：

- `feiai-db-<时间>.dump`：数据库（`pg_dump` 自定义格式，已压缩）
- `feiai-files-<时间>.tar.gz`：上传和生成的文件（`/data/storage`）。`STORAGE_DRIVER=s3` 时跳过，请用对象存储自带的版本或备份功能

字体和抠图模型不备份，用到时会重新下载。默认删除 14 天前的备份（`KEEP_DAYS=30 ./backup.sh` 改天数，`KEEP_DAYS=0` 不删）。

每天凌晨自动备份（`crontab -e`）：

```
0 3 * * * cd /opt/feiai && ./backup.sh >> backups/backup.log 2>&1
```

备份目录最好再同步到另一台机器或对象存储（`rclone`、`rsync` 都可以）。**`FEIAI_SECRET` 不在备份里**，要单独保存。

### 恢复

```bash
./restore.sh backups/feiai-db-20260101-030000.dump backups/feiai-files-20260101-030000.tar.gz
```

会停掉 `web` 和 `worker`，用备份覆盖当前数据库和文件，再重新启动（需要输入 `yes` 确认，加 `-y` 跳过）。只恢复数据库时省略第二个参数。

备份来自旧版本时，启动时的 `migrate` 会自动把数据库升级到当前镜像的版本。恢复到另一台服务器时，`.env` 里要用同一个 `FEIAI_SECRET`。

## 内网 / 离线部署

**镜像**：在能联网的机器上拉取并导出，再导入到服务器：

```bash
v=0.4.0
docker pull ghcr.io/began-zhao/feiai-web:$v && docker pull ghcr.io/began-zhao/feiai-worker:$v && docker pull postgres:17-alpine
docker save ghcr.io/began-zhao/feiai-web:$v ghcr.io/began-zhao/feiai-worker:$v postgres:17-alpine | gzip > feiai-$v.tar.gz
# 服务器上
docker load < feiai-$v.tar.gz
```

也可以推到公司内部的镜像仓库，然后在 `.env` 里设置 `FEIAI_REGISTRY=registry.example.com/feiai`。

**抠图模型**：Worker 第一次抠图时从 Hugging Face 下载。不能访问外网时，先在别处下载好（源码仓库里执行 `pnpm --filter @feiai/cutout model:download`，或者直接下载 `.onnx` 文件），再拷进 `data` 卷：

```bash
docker compose cp u2net.onnx worker:/data/models/u2net.onnx
```

也可以用 `CUTOUT_MODEL_URL` 指向内部的下载地址，或者 `HF_ENDPOINT` 换镜像站。

**排版字体**：第一次用到时依次从 `FONT_BASE_URL`、jsDelivr、npmmirror 下载。内网可以设置 `FONT_BASE_URL` 指向内部镜像，或者在源码仓库里执行 `pnpm fonts:download`，再把 `data/fonts` 目录拷进去：

```bash
docker compose cp ./data/fonts/. web:/data/fonts/
```

## 多 Worker 与资源

任务通过 Postgres 行锁分配，Worker 可以起多个，不会重复执行：

```bash
docker compose up -d --scale worker=3
```

抠图很吃 CPU 和内存。多个 Worker 时可以只让一个抠图：复制一份 worker 服务、设置 `WORKER_CUTOUT=off`，或者用 `docker-compose.override.yml` 覆盖。

开放接口的限流（每个 Token 每分钟 300 次）是单进程内存计数。只有一个 `web` 实例时就是准确的；起多个 `web` 时每个实例各算各的。

## 从源码部署迁移过来

之前用 `pnpm db:setup` + `pnpm --filter @feiai/web start` 部署的，可以把数据搬进 Docker：

```bash
# 1. 在旧环境导出数据库和文件
pg_dump -Fc "$DATABASE_URL" > feiai-db-migrate.dump
tar czf feiai-files-migrate.tar.gz -C data storage      # STORAGE_DIR 默认是 ./data/storage

# 2. 新环境按「第一次部署」准备好 .env（FEIAI_SECRET 用旧环境的），启动一次
docker compose up -d

# 3. 恢复
./restore.sh feiai-db-migrate.dump feiai-files-migrate.tar.gz
```

用的是对象存储（`STORAGE_DRIVER=s3`）时，第 1 步不用打包文件，`.env` 里填同样的 S3 配置即可。

## 自己构建镜像

```bash
git clone https://github.com/began-zhao/feiAI.git && cd feiAI
docker build --target web    -t local/feiai-web:dev    --build-arg FEIAI_VERSION=dev .
docker build --target worker -t local/feiai-worker:dev --build-arg FEIAI_VERSION=dev .
```

compose 里的镜像名是 `${FEIAI_REGISTRY}/feiai-web:${FEIAI_VERSION}`，所以构建时按这个格式打标签，比如 `-t local/feiai-web:dev` 和 `-t local/feiai-worker:dev`，再在 `deploy/.env` 里设置 `FEIAI_REGISTRY=local`、`FEIAI_VERSION=dev`。

镜像构建过程：`pnpm install` → `next build`（standalone 输出，只带上运行时用到的依赖）→ 用 esbuild 把 Worker 和初始化脚本各打包成一个文件（`scripts/bundle.mjs`）。Worker 镜像只额外安装 sharp 和 onnxruntime-node 两个原生模块。

## 常见问题

**`migrate` 失败，`web` 没有启动**：`docker compose logs migrate` 查看原因。最常见的是 `POSTGRES_PASSWORD` 改过——Postgres 的密码只在第一次初始化数据卷时生效，之后改 `.env` 不会改数据库里的密码。改回原来的，或者进数据库改：`docker compose exec postgres psql -U feiai -c "ALTER USER feiai PASSWORD '新密码'"`。

**忘了管理员密码**：其他管理员可以在「管理后台 → 成员」里重置。唯一的管理员也忘了时：

```bash
docker compose exec postgres psql -U feiai -c "UPDATE users SET password_hash = NULL WHERE email = 'admin@feiai.local'"
docker compose run --rm migrate      # 会重新生成一个密码并打印出来（或者用 .env 里的 ADMIN_PASSWORD）
```

**想把文件目录放到宿主机上**：把 `docker-compose.yml` 里 `web` 和 `worker` 的 `data:/data` 换成宿主机目录，比如 `/srv/feiai-data:/data`，并让容器里的 `node` 用户（uid 1000）能写：`sudo chown -R 1000:1000 /srv/feiai-data`。

**健康检查**：`GET /api/health` 不需要登录，数据库连得上时返回 `{"ok":true,"version":"0.4.0"}`，否则返回 503。可以给负载均衡或监控用。

**部署后自检**：仓库里的 `scripts/smoke.mjs` 会登录、建一个临时 Token、通过开放接口生成一张 Mock 图并下载、调用一次远程 MCP（需要 Mock 模型可用，会消耗 8 点额度）：

```bash
node scripts/smoke.mjs https://feiai.example.com admin@feiai.local '密码'
```
