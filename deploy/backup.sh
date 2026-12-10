#!/usr/bin/env bash
# 备份数据库和上传/生成的文件到 ./backups（或第一个参数指定的目录）。可以放进 crontab 每天执行：
#   0 3 * * * cd /opt/feiai && ./backup.sh >> backups/backup.log 2>&1
# 环境变量：KEEP_DAYS=14 保留最近多少天的备份（0 表示不删除旧备份）
# 字体和抠图模型不备份（会自动重新下载）。STORAGE_DRIVER=s3 时文件在对象存储里，请用对象存储自带的备份/版本功能。
set -euo pipefail
cd "$(dirname "$0")"

dir=$(mkdir -p "${1:-backups}" && cd "${1:-backups}" && pwd)
stamp=$(date +%Y%m%d-%H%M%S)
keep=${KEEP_DAYS:-14}

echo "[$(date '+%F %T')] 开始备份到 $dir"

# 数据库：pg_dump 自定义格式（压缩，恢复时可以选择性恢复）
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$dir/feiai-db-$stamp.dump.part"
mv "$dir/feiai-db-$stamp.dump.part" "$dir/feiai-db-$stamp.dump"
echo "  数据库：feiai-db-$stamp.dump（$(du -h "$dir/feiai-db-$stamp.dump" | cut -f1)）"

# 文件：data 卷里的 storage 目录。用 web 镜像里的 tar，不需要额外的镜像
driver=$(docker compose exec -T web printenv STORAGE_DRIVER 2>/dev/null || echo local)
if [ "$(echo "$driver" | tr -d '\r')" = "s3" ]; then
  echo "  文件：STORAGE_DRIVER=s3，跳过（文件在对象存储里）"
else
  docker compose run --rm --no-deps -T --user root -v "$dir:/backup" --entrypoint sh web \
    -c "mkdir -p /data/storage && tar czf /backup/feiai-files-$stamp.tar.gz.part -C /data storage && mv /backup/feiai-files-$stamp.tar.gz.part /backup/feiai-files-$stamp.tar.gz && chown $(id -u):$(id -g) /backup/feiai-files-$stamp.tar.gz"
  echo "  文件：feiai-files-$stamp.tar.gz（$(du -h "$dir/feiai-files-$stamp.tar.gz" | cut -f1)）"
fi

if [ "$keep" -gt 0 ]; then
  find "$dir" -maxdepth 1 -name 'feiai-*' -mtime "+$keep" -print -delete | sed 's/^/  删除旧备份：/'
fi
echo "[$(date '+%F %T')] 备份完成"
