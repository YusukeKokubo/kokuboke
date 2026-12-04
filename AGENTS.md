# kokuboke

家族向けの AI チャット PWA。返答は Claude Code をヘッドレスで起動して得る。
契約した本人の個人スペースだけ Antigravity CLI（agy）も選べる（`docs/202612-antigravity.md`）。
cursor-agent は外した（経緯と、戻すときの落とし穴は `docs/202610-cursor-removal.md`）。

## 環境

- Node は mise 管理。`node` `npm` は PATH にない → `mise exec -- npm run ...`
- Docker は colima。`docker compose`（プラグイン版）は解決されない → `docker-compose` を使う
- colima の VM は aarch64 で buildx もない。NAS 向け（x86_64）のイメージはここでは作れない。
  ただし手元の `docker-compose build` は通る。層の並びやマウント点の所有者の確認はこれで足りる。
  逆に BuildKit 前提の書き方（`RUN --mount=type=cache` など）は入れない。
  NAS では通るが手元のビルドが丸ごと落ちて、確認の手段がなくなる
- 手元の `npm run dev` は本番のデータの写しを見る。`mise exec -- npm run data:pull` で
  NAS（`.env` の `DATA_PULL_FROM`、SMB マウント）から `DATA_DIR` へ片方向に写す。
  写す前の NAS は開いとく必要があるが、dev そのものは NAS 無しで上がる。
  手元で作った会話は本番に出ず、次に写すと消える。SMB の先を直接 `DATA_DIR` に
  すると CLI が一文字目まで数十秒待たされる。写し先は目印 `.kokuboke-pull` があるか
  空のフォルダでないと写さない（取り違えて本番を消さんため）。
  具体的な場所は `.env` にだけ書く（gitignore）。無ければ `.env.example` から作る

## よく使う

すべて `mise exec --` を頭に付けて実行する。

- `mise exec -- npm run dev` — Vite 5173 + API 3000。`.env` を読む（`USERS` は必須）
- `mise exec -- npm run prod -- <status|deploy|logs|runs|api>` — 本番の管理 API を手元から叩く。
  Access はサービストークンで通り、鍵は `.env.prod`（`.env` に書くと dev から起こす CLI に渡る）。
  本番の画面を目で見るのは hanectl（WebKit）。普段使いのブラウザを触るので、使う前に一声かける
- `mise exec -- npm run typecheck` / `... npm run lint` / `... npm test` / `... npm run build`
- テストは `server/store/` と `server/agent/`、`server/lib/`、`server/goal/`、`server/news/`。`node --test` を tsx 経由で走らせる。
  それ以外の確認は typecheck と build、あとは実際に動かして見る
- テストは環境変数を差し込んでから `await import` する。`config` は読み込んだ時点で
  環境変数を見るため。`process.loadEnvFile` は既にある値を上書きしないので `.env` には負けない
- 更新まわりの確認は、手元で compose を上げて中から叩く。ホストの 3000 は
  開発中のサーバーが握っているので、ポートと `DATA_PATH` を上書きする別の
  compose ファイルを scratchpad に置いて `-f` で重ねる。ただし `DATA_PATH` は
  colima が VM に見せている場所（ホーム配下）にする。`/tmp` の下は共有されず、
  コンテナからは空の root 持ちに見えて `EACCES` になる
- 端から端までの確認は API を直に叩く。トピック作成 → `messages`（multipart の `text`）
  → `summary` で SSE が流れる。CLI を起動する経路はこれでしか確かめられない
- UI の確認は agent-browser。`agent-browser set viewport 390 844` でスマホ幅にし、
  URL は `http://` を明示する（省略すると https になって失敗する）
- ドロップや貼り付けの確認は、ブラウザで `DragEvent` / `ClipboardEvent` を合成して流す。
  OS から実際に引きずってくる経路そのものは踏めないので、最後は手で一度試す

## どこに何があるか

- `server/agent/` — CLI をヘッドレスで起動して SSE に流す部分。エンジンは
  `claude-code.ts` と `antigravity.ts`、共通の実行と待ち行列が `process.ts` `queue.ts`
- `server/diagnostic/` — サーバーが自分のログと CLI の時間を残す部分と、診断の AI への指示。
  console を包んで `DATA_DIR/.logs` に書く。コンテナからは `docker logs` が読めないため。
  診断の AI が読むソースは、イメージでは Dockerfile が `/app/source` に写す（`SOURCE_DIR`）
- `server/goal/` — 目標とアイデアと見張り（目標とアイデアは Meta の Muse の Goals と Ideas にあたる）。計画は会話のフォルダの
  `goal.json`、進めた中身は会話の発言。見回り（`scheduler.ts`）が間隔の来た目標を一回分ずつ進めて push する。
  「いまなにしとる」（日記）はこれに置き換えて消した。考えた筋は `docs/202612-goals.md`
- `server/lib/` — 裏方の仕事が共有する部品。4 時区切りの日付（`day.ts`）と、本人の手がかり（`clues.ts`）
- `server/news/` — 朝のニュースのまとめ。RSS で候補を集め（`rss.ts`）、CLI に番号で選ばせて
  棚を作り、日曜に反応から関心の帳面を直す。手元の dev では
  `SCHEDULER=1` を立てないと見回らない（本番の写しには家族の端末も入っとるため）。
  考えた筋は `docs/202611-news-digest.md`
- `server/watch/` — 見張りの中身。入れ物は目標と同じ会話＋`goal.json`（`kind: 'watch'`）で、一覧・画面・経路・見回りは
  `server/goal/` の側にある。言葉の頼みごとから、見に行くページを CLI が Web で探して決め（作ったときだけ）、
  あとはサーバーが取ってきて CLI に読ませ、覚えに無いもの・安くなったものを会話に積んで push する。
  覚えは会話のフォルダの `watch.json`（`server/store/watch.ts`）。
  特定のサイトに合わせたコードは置かない（本人の希望）。サイトの名前は頼みごとの中とテストの例にだけ出す。
  考えた筋は `docs/202611-watch.md`
- `server/routes/` — API。`server/store/` — data 配下の読み書き。パスの検査は `store/paths.ts` に集約
- 個人のスペースと家族共有スペースは同じハンドラ・同じ画面で応える。違いは
  `server/routes/space.ts` と `src/lib/space.tsx` の記述子に集めてある。
  片方だけの経路や画面を新しく作らない（前にそれで片方だけ直る事故が起きた）
- `server/config.ts` — 環境変数と既定値はここに集約。増やすときもここ
- `shared/types.ts` — フロントとサーバーで共有する型。`Message.images` に入るのは
  ファイル名だけ。URL は返すときに `withImageUrls` で組み立てる（保存しない）
- `shared/date.ts` — 日付の整形。`server/agent/engines.ts` — エンジンとモデルの一覧
- `src/pages/` — 画面。`src/lib/api.ts` が API 呼び出しと SSE の受けの入口。
  スペースに縛った面は `spaceApi(base)` が作るので、画面は ref だけ渡す
- `src/components/markdown/` — Markdown と数式の描画。`src/components/ui/` は shadcn だが
  style が `base-nova` で中身は `@base-ui/react`。Radix 前提の書き方は通らない
- `android/` — Capacitor の WebView 殻。`CAPACITOR_SERVER_URL` 先の NAS UI を開く。
  Chrome の時間制限を避けるため。Studio 不要で `android:sdk` → `android:apk`

- `docs/` — 詰まって長く調べた話の記録。当てが外れた筋も残してある

データの構造・デプロイ・API 一覧は README.md にある。イメージや層の並び、
Watchtower の選び方の理由は `Dockerfile` と `docker-compose.yml` のコメントに書いてある。

## 間違えやすいところ

- `data/**/AGENTS.md` はアプリが読むユーザー人格ファイル。プロジェクトへの指示ではない。
  `data/` の下に `CLAUDE.md` を置くと Claude Code が `AGENTS.md` を読まなくなる（起動時に移して消す）
- `DATA_DIR` の先は本番の写しで、家族の実際の会話が入っとる。コミットやログに中身を出さない
- フロントの経路は `/user/` から始まる。`/:user` は 404 になる
- トピック名はそのままフォルダ名で、日本語が入る。URL に埋めるときは
  `encodeURIComponent` を通す。比較と保存の前に `normalizeTopicName` で NFC に寄せる
- `package.json` の `dependencies` はサーバーが実行時に読むものだけ。画面側は
  `devDependencies`（vite が `dist` に畳み込む）。理由は `package.json` の `"//"` に
- Antigravity を選べるのは `ANTIGRAVITY_USERS` の人の個人スペースだけ（規約が契約を何人かで
  分けるのを禁じている）。スペースの会話は `spaceModel` を、人が待っていない仕事（目標の見回り、
  命名やタグ付け）は `unattendedModel` / `lightModel` を通す。素の `resolveModel` に
  トピックのエンジンを渡す道を新しく作ると、共有スペースや無人の仕事に Antigravity が漏れる
- `DATA_DIR` と `DATA_PATH` は別物。前者は手元で直接動かすときの保存先、
  後者は compose がマウント元に使う。`.env` に両方あるで取り違えやすい
- Android 殻は `server.url` で NAS を開く。APK に焼かれる URL は
  `android:sync` 時の `CAPACITOR_SERVER_URL`。PWA の「ホーム画面に追加」は
  実体が Chrome のままなので、画面時間の切り分けには使えない
- APK は debug 鍵で署名していて、鍵は焼いた機械の `~/.android/debug.keystore`。
  別の機械で焼いた APK は上書きで入らず（`INSTALL_FAILED_UPDATE_INCOMPATIBLE`）、
  アンインストールが要る。端末に覚えさせた名前と通知の許可も消えるので、焼く機械は変えない
- Android ビルドは cmdline-tools + JDK。`ANDROID_HOME` の既定は
  `/opt/homebrew/share/android-commandlinetools`。Studio は開けても使わない
- 差し替えたのに古い画面が出る（スーパーリロードだけ通る）なら `vite.config.ts` の
  workbox。`registerType: 'autoUpdate'` だけでは回らない
- 画面から API を叩くときは `src/lib/api.ts` の `call` を通す。素の `fetch` だと、
  前段の Cloudflare Access のログインが切れたときに CORS の失敗にしか見えず、
  入り直しの `/login` へ抜けられない
- 差し替えた直後に画面が真っ白なら `server/index.ts` の SPA フォールバック。
  古い画面が頼むハッシュ付きのファイルはもう無く、`/assets/` の取りこぼしは 404 で返す

## 進め方

CLI のフラグと出力形式は推測で書かず、実際に叩いて確かめてから実装する。
このプロジェクトで実際に踏んだ落とし穴:

- Claude Code が `AGENTS.md` を直接読むのは 2.1.277 以降で、作業ディレクトリとその上に
  `CLAUDE.md` / `CLAUDE.local.md` が無いときだけ（ホームの `~/.claude/CLAUDE.md` は数えない）。
  直接読んだ分は `/context` に出ないので、確認は起動時の `AGENTS.md loaded` の行か、
  ヘッドレスで指示の中身を聞く
- `DATA_DIR` の上の階層にリポジトリや compose 用の clone があると、手元から起こした
  Claude Code はそこのプロジェクト用 `AGENTS.md` も一緒に読む（コンテナでは読まない）。
  写しはリポジトリの外に置く。clone が古くて `CLAUDE.md` のままだと、それだけが読まれて人格が効かない
- 途中の様子（何を読んでいるか）は Claude Code の `content_block_start` の
  `tool_use` で分かる。札の文言は
  `server/agent/activity.ts` に集約。道具は増えるので、知らない名前は丸める
- remark-math が独立した式として扱うのは `$$` が行頭と行末に来た形だけ
- CLI の認証をコンテナで永続化するときは、書かれている置き場所を信じる前に、
  ログインした直後の `docker diff` を見る。cursor のときは二か所に分かれとった
  （`docs/202608-cli-auth-persistence.md`。当てが三回外れた経緯もそこに）
- Watchtower のログの 403 は、たいてい非公開ではなくイメージがまだ無いだけ。
  引けるかどうかは `ghcr.io/token` で匿名トークンを取ってマニフェストを叩けば分かる
- NAS の clone は compose を上げるためだけにある。動いているのは Watchtower が引いた
  ghcr のイメージで、clone の Dockerfile はビルドに使われない（pull し忘れて古いまま
  でも中身は新しい）。中の版は `sudo docker exec kokuboke ...` で確かめる
- 本番の入口は Cloudflare Tunnel と Access（`docker-compose.yml` の `cloudflared`）。
  外から curl しても Access のログインへ 302 されるだけで、トンネルの先が生きているかは
  分からない。つながりは NAS の `sudo docker logs kokuboke-cloudflared` に
  `Registered tunnel connection` が出ているかで見て、画面はユーザーにブラウザで開いてもらう。
  公開のホスト名はリポジトリに書かない（`.env` の `CAPACITOR_SERVER_URL` にだけある）
- `deploy.sh` は自分の取り込みより先に読まれている。`deploy.sh` を直した回は、
  直した分が効くのは次に流したときから。取り込みが `.git/index.lock` で止まると
  古い compose のまま「完了」まで進むので、`git pull` の行が失敗していないか見る
- NAS の管理画面が `docker-compose.yaml` を横に作ることがある。`.yml` と両方あると
  Compose がファイルを決められずに止まる
