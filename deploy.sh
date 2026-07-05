#!/usr/bin/env bash
# deploy.sh vNN "コミットメッセージ"
# 相場帳 デプロイスクリプト(taskchute-ipad のものを流用)
#
#   使い方: ./deploy.sh v02 "月次リターンのバグ修正"
#
# 1. sw.js のキャッシュバージョン文字列を引数の vNN に更新
# 2. 変更を add / commit / push
set -euo pipefail

VER="${1:-}"
MSG="${2:-}"

if [[ -z "$VER" || -z "$MSG" ]]; then
  echo "usage: ./deploy.sh vNN \"message\"" >&2
  echo "  例:  ./deploy.sh v02 \"月次リターンのバグ修正\"" >&2
  exit 1
fi

if [[ ! "$VER" =~ ^v[0-9]+$ ]]; then
  echo "error: バージョンは vNN 形式で指定してください(例 v02)" >&2
  exit 1
fi

cd "$(dirname "$0")"

# sw.js のキャッシュ名を soubacho-<VER> に更新(cache-first のキャッシュ更新用)
if [[ -f sw.js ]]; then
  sed -i.bak -E "s/var CACHE = \"soubacho-v[0-9]+\";/var CACHE = \"soubacho-${VER}\";/" sw.js
  rm -f sw.js.bak
  echo "sw.js のキャッシュを soubacho-${VER} に更新しました"
fi

git add -A
git commit -m "${VER}: ${MSG}"

# push(失敗時は指数バックオフで最大4回リトライ)
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
DELAY=2
for i in 1 2 3 4 5; do
  if git push -u origin "$BRANCH"; then
    echo "push 成功 (${BRANCH})"
    exit 0
  fi
  if [[ $i -lt 5 ]]; then
    echo "push 失敗。${DELAY}s 後に再試行..." >&2
    sleep "$DELAY"
    DELAY=$((DELAY*2))
  fi
done

echo "error: push に失敗しました" >&2
exit 1
