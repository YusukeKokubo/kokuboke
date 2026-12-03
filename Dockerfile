# syntax=docker/dockerfile:1

# ---- deps -----------------------------------------------------------------
# 実行時に要る依存だけをここで揃える。ソースを見ないステージにしておくと、
# コードを直しただけのビルドではまるごとキャッシュに当たる。
# build ステージの npm ci とは同時に走るので、待ち時間は増えない。
FROM node:22-slim AS deps

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- build ----------------------------------------------------------------
FROM node:22-slim AS build

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY . .
RUN npm run build

# ---- runtime --------------------------------------------------------------
FROM node:22-slim AS runtime

# Claude Code が git を前提にする場面があるため入れておく。
# ca-certificates はログイン時の HTTPS 通信に必要。
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git \
  && rm -rf /var/lib/apt/lists/*

# npm のキャッシュはここで捨てる。--mount=type=cache は BuildKit が要り、
# buildx の無い機械（手元の colima）でビルドできなくなる。
#
# 版を固定するのは、CI が毎回まっさらな環境でビルドするため。最新を取りに行かせると
# 押すたびに CLI の版が変わり、いま何が入っているかが履歴から読めなくなる。
# 上げるのは .github/workflows/bump-claude.yml が毎週やる（npm の stable に寄せて
# コミットし、ビルドを流す）。急ぐときや下げたいときはここを手で書き換える。
# 人格ファイルは AGENTS.md なので、直接読める 2.1.277 より前には戻せない。
ARG CLAUDE_VERSION=2.1.332
RUN npm install -g "@anthropic-ai/claude-code@${CLAUDE_VERSION}" \
  && npm cache clean --force

# Antigravity CLI（agy）。Google AI Pro の契約で、契約した本人の個人スペースだけが使う。
# 公式の install スクリプトは版を選べないので、Homebrew の cask（antigravity-cli）と同じ tar を
# 版と sha256 で留めて引く。上げるときは cask の version と sha256 を写す。中身は実行ファイル一つ
# （260MB ほど）。勝手に上がらないよう自動更新は止める。
# アーキテクチャは dpkg に聞く。BuildKit の TARGETARCH は手元の colima（buildx 無し）では入らない。
# ログインを端末越しに通すのに script（bsdutils）を使う。node:22-slim に元から入っている。
ARG AGY_VERSION=1.5.22-5241614164164608
ARG AGY_SHA256_AMD64=20bb40340b92eaa59adac40b4b7afa02da0d10eed87faeac46d89bea009c648b
ARG AGY_SHA256_ARM64=e30a9c3967d83cbd133db82270f2f594cecf2d69b015d233687c0b9554478df1
RUN set -eu; \
  case "$(dpkg --print-architecture)" in \
    amd64) dir=linux-x64; file=cli_linux_x64.tar.gz; sum="$AGY_SHA256_AMD64" ;; \
    arm64) dir=linux-arm; file=cli_linux_arm64.tar.gz; sum="$AGY_SHA256_ARM64" ;; \
    *) echo "agy はこのアーキテクチャに無い" >&2; exit 1 ;; \
  esac; \
  curl -fsSL -o /tmp/agy.tar.gz \
    "https://storage.googleapis.com/antigravity-public/antigravity-cli/${AGY_VERSION}/${dir}/${file}"; \
  echo "${sum}  /tmp/agy.tar.gz" | sha256sum -c -; \
  mkdir -p /opt/antigravity; \
  tar -xzf /tmp/agy.tar.gz -C /opt/antigravity; \
  rm /tmp/agy.tar.gz; \
  test -x /opt/antigravity/antigravity; \
  ln -s /opt/antigravity/antigravity /usr/local/bin/agy
ENV AGY_CLI_DISABLE_AUTO_UPDATE=true

# 実行ユーザーは 1000 に固定する。機械ごとの値をイメージに焼き込むと、
# 所有者の違う機械へ同じイメージを持っていけなくなる。合わせるのは data 側。
# node イメージには UID 1000 の node ユーザーが既にいるので、先にどかしてから作る。
RUN userdel -r node 2>/dev/null || true; \
  groupadd -g 1000 app 2>/dev/null || true; \
  useradd -u 1000 -g 1000 -m -d /home/app -s /bin/bash app

WORKDIR /app

ENV NODE_ENV=production
ENV HOME=/home/app

# /app は読めれば足りるので所有者を変えない。
# ここで chown すると同じ内容のレイヤーがもう一つ増えてイメージが太る。
# ボリュームを載せる場所はここで作っておく。イメージに無いパスに載せると
# Docker が root 持ちで作ってしまい、app ユーザーが書けなくなる。
RUN mkdir -p /data /home/app/.claude /home/app/.gemini \
  && chown -R 1000:1000 /data /home/app

USER app

# 毎回変わるものはいちばん下に置く。ここから下だけが作り直される。
# package.json は type=module の宣言のために要る（dist は ESM）。
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY --from=build /app/dist ./dist

# 診断の AI が読むソースと経緯の文書。動いているものと同じコミットを読ませたいので、
# GitHub から引かせずにここへ写す。読めれば足りるので root 持ちのまま。
# 文書だけの変更では CI がイメージを作らないので、docs はその分だけ遅れることがある。
COPY --from=build /app/server ./source/server
COPY --from=build /app/src ./source/src
COPY --from=build /app/shared ./source/shared
COPY --from=build /app/docs ./source/docs
COPY --from=build /app/AGENTS.md /app/README.md /app/Dockerfile /app/docker-compose.yml /app/package.json ./source/

# どのコミットから作ったイメージかを焼き込む。管理画面がこれと GitHub 側の main を
# 見比べて、更新があるかを出す。毎回変わるのでいちばん下に置く。
ARG GIT_SHA=""
ENV APP_COMMIT=$GIT_SHA

EXPOSE 3000

CMD ["node", "dist/server/index.js"]
