#!/usr/bin/env bash
# 从备份恢复：会先停掉网页和 Worker，用备份覆盖当前数据库（和文件），再重新启动。
#   ./restore.sh backups/feiai-db-20260101-030000.dump [backups/feiai-files-20260101-030000.tar.gz]
# 加 -y 跳过确认。恢复到另一台服务器时，记得用同一个 FEIAI_SECRET，否则后台保存的模型 Key 无法解密。
set -euo pipefail

yes=0
if [ "${1:-}" = "-y" ]; then yes=1; shift; fi
db=${1:-}
files=${2:-}
if [ -z "$db" ]; then
  echo "用法：$0 [-y] <数据库备份 .dump> [文件备份 .tar.gz]" >&2
  exit 2
fi
db=$(cd "$(dirname "$db")" && pwd)/$(basename "$db")
[ -f "$db" ] || { echo "找不到 $db" >&2; exit 1; }
if [ -n "$files" ]; then
  files_dir=$(cd "$(dirname "$files")" && pwd)
  files_name=$(basename "$files")
  [ -f "$files_dir/$files_name" ] || { echo "找不到 $files" >&2; exit 1; }
fi
cd "$(dirname "$0")"

if [ "$yes" != 1 ]; then
  echo "将用 $(basename "$db")${files:+ 和 $files_name} 覆盖当前的数据库${files:+和文件}，当前数据会丢失。"
  read -r -p "输入 yes 继续：" answer
  [ "$answer" = "yes" ] || { echo "已取消"; exit 1; }
fi

echo "停止网页和 Worker…"
docker compose stop web worker
docker compose up -d --wait postgres

echo "恢复数据库…"
docker compose exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" --if-exists --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --exit-on-error' < "$db"

if [ -n "$files" ]; then
  echo "恢复文件…"
  docker compose run --rm --no-deps -T --user root -v "$files_dir:/backup:ro" --entrypoint sh web \
    -c "rm -rf /data/storage && tar xzf '/backup/$files_name' -C /data && chown -R node:node /data/storage"
fi

echo "启动…（迁移会自动执行，备份来自旧版本时会升级到当前版本）"
docker compose up -d
echo "恢复完成"
