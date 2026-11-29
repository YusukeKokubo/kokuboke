# kokuboke

家族それぞれの AI と話すための、自宅 NAS で動く PWA チャットアプリ。

応答は Anthropic API を直接叩くのではなく、コンテナ内の CLI をヘッドレスで起動して得る。
CLI は **Claude Code** で、会話ごとに使うモデルを選べる。
以前は cursor-agent でも動いたが、使わなくなったので外した（戻すときは git の履歴と `docs/` を見る）。

## 構成

- フロント: Vite + React + TypeScript + Tailwind v4（PWA は `vite-plugin-pwa`）
- サーバー: Hono（静的配信と API を同一プロセスで持つ）
- 実行環境: Docker 一コンテナ、UGREEN NAS（Intel N100 / x86_64）
- 公開: Cloudflare Tunnel と Access（ログインは Cloudflare が受け持つ）。Tailscale の `tailscale serve` でもよい

## データの置き場所

コンテナの `/data` に、compose ファイルの隣の `data/` をマウントする。

```
/data
├── .logs/                     サーバーのログ（server.jsonl）と CLI の時間（agent-runs.jsonl）。診断の画面が見る
├── _family/                   家族共有スペース（予約名。FAMILY_DIR で変えられる）
│   ├── AGENTS.md              家族みんなの秘書役の設定（手書き）
│   ├── profile.md             家族の覚え書き（手書き）
│   ├── organize.md            個人と同じ
│   ├── revisions.jsonl        個人と同じ
│   ├── tags.json              個人と同じ
│   ├── tags/                  個人と同じ
│   └── topics/
└── taro/
    ├── AGENTS.md              人物の設定（手書き。どの会話でも効く）
    ├── profile.md             人物像の覚え書き（手書き。週に一度、日記から直し案が届く）
    ├── organize.md            分類の方針（人が採用したときだけ書く）
    ├── revisions.jsonl        人が直した見出し・タグ・整理の対
    ├── devices.json           Android 端末の FCM トークン（その人の返答完了を飛ばす先）
    ├── diary/                 「いまなにしとる」。会話とは分けて置く
    │   ├── settings.json      聞くかどうか・時間帯・回数（管理画面が書く）
    │   ├── plan.json          今日聞く時刻と、聞いたかどうか。日付が変わると作り直す
    │   ├── profile-proposal.json   profile.md の直し案。採用か見送りで消える
    │   ├── profile-revisions.jsonl 直し案の採用と見送り。次の案づくりに渡す
    │   └── 2026/
    │       └── 10-11.md       一日分の日記。本人の答えと AI の記録を併記
    ├── news/                  朝のニュースのまとめ
    │   ├── settings.json      毎朝届けるか・届ける時（棚の画面が書く）
    │   ├── interests.json     関心の帳面（重み・検索語）と、手で足した RSS
    │   ├── revisions.jsonl    AI が帳面を直した記録。一件ずつ戻せる
    │   └── shelves/
    │       └── 2026-11-29.json  一日分の棚。カードへの反応もここに書く
    ├── watch/                 見張り（頼んだことを Web で定期的に見て、合う変化を知らせる）
    │   ├── watches.json       見張りの一覧（頼みごと・AI が決めた見に行くページ・間隔）
    │   ├── hits.jsonl         知らせた記録
    │   └── state/
    │       └── {id}.json      最後に拾い出したものと、一件ごとの値段の覚え（30 日見なければ忘れる）
    ├── tags.json              タグ名 → 絵文字と棚
    ├── tags/
    │   └── 秋の旅行.md         タグの本文。ファイル名がタグ名
    └── topics/
        └── 26-08-15-夕食の相談/
            ├── topic.json     id（uuid）・見出し・エンジン・タグ
            ├── logs/          YYYYMMDD.md（閲覧用） / YYYYMMDD.jsonl（読み戻し用）
            ├── images/        YYYYMMDD_HHMMSS.jpg
            └── files/         YYYYMMDD_HHMMSS_xxxx_名前.pdf（テキスト・PDF）
```

会話の URL は uuid。フォルダは `YY-MM-DD` または `YY-MM-DD-見出し` で、
NAS で見たときに日付順になる。見出しを付け直すとフォルダ名も合わせる。

整理はタグ。結びは `topic.json` の `tags` 配列で、本文は `tags/{タグ名}.md`。
会話に付いているタグの本文は、話すたびにプロンプトへ入る。タグが無ければ覚え書きは無い。
タグは大分類だけを使う。一覧の見出しは `tags.json` の棚（`group`）で、会話には付かない。
人は雑な名前でよく、3 回目と「付け直す」と一覧の「整理する」が大分類と棚へ寄せる。
確定は人。人／家族直下の `AGENTS.md` と `profile.md` は人格と人の事実のまま残す。
分類の学びは `revisions.jsonl`（フロー）と `organize.md`（ストック）へ。会話ごとの
`CLAUDE.md` と `summary.md` は置かない。

起動時に、昔の二段（器の下に子）があれば一段へ移す。器名をタグにし、子を
`topics/{id}/` へ動かす。`untitled-` で始まっていればそれを id に使い、そうでなければ
新しい id を振る。

## 名前とタグは後から付く

「追加」で始めた会話には名前がない。`topic.json` の `name` は空で、フォルダは
`26-08-15` のような日付だけになる。本人が 1, 3, 5 回話したところで会話を読ませ、
短い名前を付け、フォルダも `26-08-15-夕食の相談` に合わせる。1 回目で付けるので、
「まだ名前のない話」のまま置きっぱなしにはならない。URL の uuid は動かない。

本人が 2 回話したところで、タグも一度付ける。タグは大分類だけを使う。会話の見出しや
一度きりの出来事は付けない。「大英博物館展予習」なら「美術館博物館巡り」で、
「大英博物館展」は作らない。既にある大分類で足りるならそれを使う。新しいタグを
足すのは、これから何度も話しそうな大分類がまだ無いときだけ。無いタグなら空の
`tags/{タグ名}.md` を作り、絵文字と棚を `tags.json` に残す。
人が雑な名前を付けていても、付け直すと大分類へ置き換えてよい。日常の自動 1 回では、
人が直した棚は戻さない。自動のタグ付けは `tagTried` で一度だけ。気に入らなければ、
チャット画面のタイトルやタグからいつでも変えられる。付け直すボタンは何度でも走る。
一覧の「整理する」は寄せ・棚・削除の提案までで、どれを書くかは人が選ぶ。
人が直した対は `revisions.jsonl` に残し、次の命名・タグ付け・整理に見せる。
同じ直しが繰り返されたら、方針ページの下書きが `organize.md` へまとめる案を出す。
保存するまではファイルは変わらない。

命名にもタグ付けにも、その会話のエンジン・モデルを使う。

人格の定義は人／家族直下の `AGENTS.md` 1 枚。Claude Code（2.1.277 以降）は
作業ディレクトリから親を遡って `AGENTS.md` を読むので、会話フォルダには何も置かない。
Claude Code は作業ディレクトリかその上に `CLAUDE.md` が一つでもあると `AGENTS.md` を
読まないため、`/data` の下に `CLAUDE.md` を置かないこと。以前の形（`CLAUDE.md` が実体で
`AGENTS.md` はそれへのリンク、会話フォルダにも `AGENTS.md` → `../../CLAUDE.md`）が残っていれば、
起動時に中身を `AGENTS.md` へ移してリンクと `CLAUDE.md` を消す。手で書かれた別内容の
`AGENTS.md` があれば残し、`CLAUDE.md` は `CLAUDE.md.bak` に退ける。

タグ名の文字規則は、以前のトピック名と同じ。パスの区切りになる文字と、
SMB で扱えない文字（`: * ? " < > |`）だけを弾く。

## いまなにしとる

kokuboke の方から話しかける。管理画面でオンにした人の Android 端末へ、時間帯の中の
でたらめな時刻（既定は 9〜21 時に 3 回、互いに 2 時間以上空ける）に「いまなにしとる？」を
push する。問いかけは CLI が WebSearch でその日のニュースを一つ選んで書く。手がかりは
強い順に、直近三つの会話の終わりのやり取り、この一週間の会話の見出しとタグ、`profile.md`。
つながるニュースが無ければ触れずに、いまの様子だけを短く聞く。

答えは穴埋めで返せる。問いかけに「どこで・だれと・なにを・きぶん」の候補を CLI が添え、
画面は答えられていない最後の問いかけの下にそれを出す。押した分は「どこで: 家」の行に
なって普通の発言として積まれるので、日記の側は文字の答えと同じに読む。自由に書いてもいい。

一日一つの会話（「10月11日のいまなにしとる」、タグは `日記`）に積むので、二回目からは
前の答えを踏まえて聞ける。前の問いに答えが無くても次の時刻には聞く。

日記の一日は 4 時で区切る。4 時を過ぎた最初の見回りで、前の日の本人の答えを
`diary/YYYY/MM-DD.md` の「答え」に写し、AI の「記録」を添える。答えが無い日は書かない。
人が記録を直した日は、画面の「書き直す」を押したときだけ書き直す。

日曜の朝は続けて、この一週間の答えから `profile.md` の直し案（足す・直す・消す）を作る。
書き込むのは人がプロフィールの画面で選んだ分だけで、入れたあとが 2,000 字を超える
組み合わせは選べない。答えのある日が二日に満たない週は作らない。

見回りはサーバーの中で一分ごと。予定を `plan.json` に残すので、差し替えで再起動しても
続きから聞く。止まっていた間に過ぎた時刻は、30 分以上遅れていたら捨てる。
手元の dev は本番の写しを見ていて家族の端末も入っているので、見回りは本番だけで動く。
手元で動かしたいときは `DIARY_SCHEDULER=1`。確かめるだけなら、管理画面の
「今すぐ聞く」「直し案を作る」で予定を待たずに走らせられる。

## ニュース

毎朝、本人の好みに合わせたニュースを数枚の「棚」にまとめて、一通だけ push する。
棚の画面で本人がオンにした人だけで、既定は止めてある。届ける時刻は 5〜11 時から選ぶ（既定 7 時）。

候補は RSS で集める。関心の帳面の検索語ごとに Bing ニュースの検索を引き、本人が手で足した
RSS（RSS 2.0・RSS 1.0・Atom）も丸ごと候補にする。古い記事と前に出した記事を落とした候補に番号を振り、
CLI には番号と並べ方だけを返させる。URL はサーバーが番号から引き直す。この仕事では
WebSearch / WebFetch を塞ぐ。選ばれた数枚だけ、サーバーが元記事を開いて OGP の画像と見出しを取る。

帳面が空なら、最初の棚の前に、日記の問いかけと同じ手がかりから CLI が種を作る。
カードへの反応（この話をする・もっと・もういい・開いた）は棚に残し、日曜の朝に一週間分を CLI に渡して
帳面の重みと検索語を直させる。確認は待たずに入れ、直した中身は帳面の画面から一件ずつ戻せる。

棚は 4 時の締めの後に作り、届けるのは設定の時刻。作るのに失敗したら 30 分空けて 3 回まで作り直す。
見回りは日記と同じ `DIARY_SCHEDULER` の旗で動く。手元で確かめるだけなら、棚の画面の
「今日の棚を作り直す」で裏で作れる（push はしない）。考えた筋と捨てた案は `docs/202611-news-digest.md`。

### 見張り

本人が言葉で書いた頼みごとを、間隔（3・6・12・24 時間）ごとに Web に見に行き、合う変化があれば push で知らせる。
個人だけで、共有スペースの経路は 404 を返す。本人は URL を入れない。

見に行くページは、作ったときに CLI が WebSearch / WebFetch で探して決める。そのあとはサーバーがそのページを取ってきて本文にし、
前と変わっていれば CLI（Web は塞ぐ）に読ませて、頼みごとに合うものを拾い出させる。知らせるのは、前に見たものの覚えに無いものと
安くなったものだけで、同じ値段のものはサーバーが止める。特定のサイトに合わせたコードは持たない。夜（22〜7 時）は見に行かない。
見回りは日記と同じ `DIARY_SCHEDULER` の旗で動く。考えた筋は `docs/202611-watch.md`。

## 開発

```sh
mise install          # Node 22
npm install
cp .env.example .env
npm run dev           # http://localhost:5173（API は 3000 で並走）
```

その他のコマンド。

```sh
npm run typecheck
npm run lint          # 警告ひとつで落ちる（--max-warnings 0）
npm test              # server/store/ の読み書きと server/agent/ の出力の解釈
npm run build         # dist/client と dist/server を吐く
npm start             # ビルド済みを本番モードで起動
npm run android:sync  # Capacitor Android へ同期（CAPACITOR_SERVER_URL 必須）
npm run android:sdk   # cmdline-tools に platform / build-tools を入れる（初回）
npm run android:apk   # sync して debug APK を作る
node scripts/generate-icons.mjs   # public/favicon.svg から PWA アイコンを再生成
```

## 手元で Docker として動かす

```sh
cp .env.example .env    # CPUS と MEM_LIMIT を手元の値に下げる
docker-compose build
docker-compose up -d
curl localhost:3000/api/health
```

`.env` はコンテナにそのまま渡している。機械ごとの値（`CPUS` `MEM_LIMIT`
`MAX_CONCURRENT` `BIND_ADDR`）は雛形の後半にまとめてあり、前半はアプリの設定。
コンテナでの置き場所など、`.env` で上書きされては困るものは compose 側で押さえてある。

colima 環境では `docker compose`（プラグイン版）が解決されないことがある。
その場合は `docker-compose` を使う。

## NAS へのデプロイ

置き場所は NAS の `docker` 共有の下。Mac からは SMB で `/Volumes/docker/kokuboke`
として見える。

**ビルドは GitHub Actions が行う**。main に push すると x86_64 のイメージを作って
`ghcr.io/yusukekokubo/kokuboke:latest` に置く。NAS はそれを引っ張るだけで、
N100 で数分かけてビルドすることはない。Mac は arm64 なので手元で作ったイメージは
NAS では動かず、クロスビルドには buildx と QEMU が要る。ランナーは元から
amd64 なので、そこを借りるのがいちばん速い。

まず Mac 側で共有へ複製し、`.env` を用意する。

```sh
git clone https://github.com/YusukeKokubo/kokuboke.git /Volumes/docker/kokuboke
cd /Volumes/docker/kokuboke
cp .env.example .env    # USERS、ADMIN_TOKEN、WATCHTOWER_TOKEN を埋める
mkdir -p data
```

鍵は二つとも `openssl rand -hex 24` で作る。`ADMIN_TOKEN` は更新の画面を開くため、
`WATCHTOWER_TOKEN` はその画面から Watchtower に頼むためのもの。

続いて NAS 側で起動する。SSH は常時開いていないので、コントロールパネルで
期限付きに開けるか、Docker アプリの端末から実行する。ここを通るのは初回と、
`docker-compose.yml` を直したときだけ。

```sh
ssh <nas>
cd <docker 共有>/kokuboke
sudo ./scripts/deploy.sh
```

`scripts/deploy.sh` は、取り込み・イメージの取得・起動確認・古いイメージの
片付けをまとめてある。`USERS` か `WATCHTOWER_TOKEN` が空のままなら先に止まる。

`sudo` を付けるのは、この NAS では一般ユーザーが `/var/run/docker.sock` に
届かないため。

コンテナは UID 1000 で動く。`ls -n data` の所有者がそれと違うとログを書けないので、
ずれていたら `sudo chown -R 1000:1000 data` で合わせる。
イメージ側は固定にしてある。機械ごとの値を焼き込むと、同じイメージを別の機械へ
持っていけなくなるため。

リポジトリは公開なので、NAS 側に GitHub の認証情報を置かなくても取り込める。
接続は HTTPS を使う（NAS に SSH 鍵を置かずに済む）。

GHCR のイメージも同じで、Actions が `GITHUB_TOKEN` で押したパッケージは
リポジトリに紐づき、公開リポジトリなら匿名で引ける。NAS に GHCR への
ログインは要らない（2026-08 に、認証なしでマニフェストが取れることを確認）。

Watchtower のログに 403 が出るときは、まだ一度もビルドが通っていないか、
パッケージが非公開になっている。GitHub のパッケージのページで visibility を
確かめる。

### 更新するとき

push して、`https://<公開の URL>/admin?key=<ADMIN_TOKEN>` を開いて
ボタンを押す。SSH は要らない。

画面には動いている版と main のずれ、間のコミット、更新のボタンがある。鍵は
一度開けばその端末に残る。合わない鍵では画面ごと 404 になる。押すと同居している
Watchtower が GHCR から引っ張って、同じ設定・同じボリュームでコンテナを作り直す。

手元からは `npm run prod -- deploy` でも同じことができる。main の先頭のビルドが
済むのを待ってから更新を頼み、動いている版が main に追いつくまで見届ける。
`status`（版のずれ）、`logs`（サーバーのログ）、`runs`（CLI の記録）、`api`（そのほかの API）もある。

入口の Cloudflare Access は、人のログインの代わりにサービストークンで通す。
Zero Trust の画面の Access → Service credentials でトークンを作り、kokuboke のアプリの
ポリシーに Action が Service Auth で、そのトークンを Include に入れたものを足す。
鍵は `.env` ではなく `.env.prod` に書く（gitignore）。`.env` は手元の dev が読み込み、
そこから起こす Claude Code にも環境変数として渡るので、本番の鍵を混ぜない。

```sh
PROD_URL=https://<公開の URL>        # 省くと .env の CAPACITOR_SERVER_URL
PROD_ADMIN_TOKEN=<本番の ADMIN_TOKEN>
CF_ACCESS_CLIENT_ID=<…>.access
CF_ACCESS_CLIENT_SECRET=<…>
```

定期の見回りはさせていない。話している最中に入れ替わると返事の流れが切れるので、
いつ入れ替えるかは人が決める。押すまでは古いまま動き続けるだけで、放っておいて
困ることはない。

文書だけを直した回は、ワークフローがビルドを飛ばすのでイメージは変わらない。
画面もそう出してボタンを出さない。無視する範囲を変えるときは、ワークフローの
`paths-ignore` と `server/routes/admin.ts` の判定を揃える。

自分で自分を入れ替えることはできない（止める処理ごと死ぬ）ので、差し替える役は
Watchtower に任せている。アプリには `docker.sock` を渡さず、「今見に行け」と
頼む口だけを通す。押したあと画面は少しつながらなくなり、別のコミットで
戻ってきたら成功と分かる。

**`docker-compose.yml` を直した回だけは SSH が要る。** Watchtower が差し替えるのは
イメージだけで、環境変数やメモリの上限といったコンテナの設定は今のものを
引き継ぐ。設定を変えた回は見た目は正常に上がってくるので、更新の画面が
「compose の変更が入っている」と出したときは `sudo ./scripts/deploy.sh` を叩く。

CLI の版は Dockerfile で固定してある（`CLAUDE_VERSION`）。
CI は毎回まっさらな環境でビルドするので、固定しないと push のたびに CLI が
上がり、そのたびにサブスクリプションのログインが切れる。上げたいときは
Dockerfile を書き換えて、下の「ログイン」をやり直す。

## 初回だけ必要なこと

### ログイン

会話も要約の更新も Claude Code で走るので、その認証を通しておく。

```sh
sudo docker exec -it kokuboke claude
```

表示された URL をブラウザで開いて認証する。認証情報は名前付きボリュームに残るので、
コンテナを作り直しても再ログインは要らない。ボリュームごと消した場合はやり直し。

管理画面（`/admin`）の「Claude Code のログイン」からも通せる。
押すとサーバーが `claude auth login` を起こして認証の URL を出すので、
それをどの端末で開いてもよい。認証の最後にコードが出るので、画面の欄に
貼って送る。済むと画面がログイン中のアカウントに変わる。
版を上げてログインが切れたときも、SSH は要らない。

### 外から届くようにする

アプリ自身はログインを持たない。誰の画面かは `/user/名前` という URL でしか区別して
いないので、入口で人を選ぶのは前段の仕事になる。前段は二通り用意してある。

#### Cloudflare Tunnel（使う側に何も入れなくてよい）

NAS の cloudflared が Cloudflare へ繋ぎに行き、外からの要求はその管に乗って届く。
ルーターのポートは開けず、自宅の IP も外に出ない。入口では Cloudflare Access が
ログインを求め、許可したメールアドレスの人だけを通す。計算もデータも NAS のまま。

要るのは Cloudflare にネームサーバーを預けたドメイン。Cloudflare Registrar で
取るとはじめから預けた状態になる。

1. Zero Trust の管理画面で Networks → Tunnels からトンネルを作り、トークンを控える。
   Public hostname に `kokuboke.<ドメイン>` を足し、行き先を `http://kokuboke:3000` にする
   （compose の中のコンテナ名で届く）
2. Access → Applications で同じホスト名のアプリを作る。ポリシーは家族のメール
   アドレスを並べた Allow、ログインの手段は One-time PIN（メールに届くコード）。
   Google ログインは Android の殻（WebView）で弾かれるので使わない。
   セッションの長さは 1 か月にしておくと、入り直しの手間がほぼ無い
3. NAS の clone にトークンを置いて、cloudflared を立てる

```sh
mkdir -p secrets
printf '%s' '<トークン>' > secrets/cloudflared-token
chmod 644 secrets/cloudflared-token   # cloudflared は root 以外で動く
echo 'COMPOSE_PROFILES=tunnel' >> .env
sudo ./scripts/deploy.sh
```

トークンを `.env` に書かないのは、`.env` がアプリに渡り、そこから会話の CLI の
環境変数にまで入るため。

Cloudflare は 100 秒ほど何も流れない応答を切る。返事の SSE は黙っている間も
25 秒ごとに空の注釈行を打って、考え込んでいる途中で切られないようにしてある。
ただし同時に走れる数（`MAX_CONCURRENT`）が埋まって順番を待つ間は、まだ応答を
始めていないので打てない。そこで 100 秒を超えると切れる。

ログインが切れると、API は Access のログイン画面へ飛ばされる。画面はそれを
見つけたら `/login` を通して入り直す。そのまま開き直すと service worker が
手元の index.html を返し、Access まで届かずに同じところで詰まるため。

#### Tailscale（tailnet の端末からだけ）

Tailscale はホストネットワークで動いているので、ループバックの 3000 番に前段を張るだけ。

```sh
tailscale serve --bg 3000
```

`https://<マシン名>.<tailnet>.ts.net` で届くようになる。マシン名は Tailscale
コンテナの `hostname` に設定したもの。正規の証明書が付く。

tailnet に入れた端末しか届かないので、それ自体が入口の鍵になる。
誰の画面かを分けるのは URL だけなので、誰がいるかを答える API は置いていない。名前の一覧も出さない。入口では自分の名前を
手で入れるか、名前入り URL を直接開く。

Android で Chrome を時間制限したまま使いたいときは、下の Capacitor シェルを使う。
ブラウザの「ホーム画面に追加」（PWA）でも見た目はアプリになるが、実体は Chrome の
ままなので画面時間の制限を一緒に受ける。

### Android アプリ（Capacitor）

別パッケージ `app.kokuboke` の WebView で、上の公開 URL を開く薄い殻。
UI と API は NAS 上のままなので、サーバーを更新すればアプリも追従する。
Android Studio は不要。JDK と command line tools だけで APK を出す。

一度だけ入れるもの:

```sh
brew install openjdk@21 android-commandlinetools
# Java を macOS に認識させる（案内に出る通り）
sudo ln -sfn /opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk \
  /Library/Java/JavaVirtualMachines/openjdk-21.jdk

# platform / build-tools / ライセンス
mise exec -- npm run android:sdk
```

`.env` に家庭の URL を書く（末尾スラッシュなし）:

```
CAPACITOR_SERVER_URL=https://kokuboke.<ドメイン>
```

APK を作る:

```sh
mise exec -- npm run android:apk
# → android/app/build/outputs/apk/debug/app-debug.apk
```

端末へは `adb install -r` か、ファイルを渡してサイドロード。初回起動で名前を
入れると、その端末の localStorage に残る。アイコンを差し替えるときは
`mise exec -- npm run android:icons` のあと、もう一度 `android:apk`。

Chrome の Digital Wellbeing / ファミリーリンクでは Chrome だけ制限し、kokuboke は
制限なしにする。

#### 返答が終わったときの push

アプリを閉じたあとも CLI は書き上げる。終わったら、発言した本人の Android へ
知らせる。本文は載せない（「返答が届いたよ」だけ）。前面にいるときは出さない。
共有スペースも、飛ばす先は発言した人。ブラウザや PWA には飛ばない。

Firebase のプロジェクトを家庭用に一つ作り、次を揃える。

1. Firebase で Android アプリを足す。パッケージ名は `app.kokuboke`。
2. `google-services.json` を `android/app/` に置く（リポジトリには入れない）。
3. サービスアカウントを作り、Cloud Messaging を使えるようにする。
   JSON を `.env` の `FCM_SERVICE_ACCOUNT` に書くか、`FCM_SERVICE_ACCOUNT_PATH`
   でファイルを指す。コンテナから読むなら `/data` の下に置く。
4. APK を作り直して入れ直す。サーバーは `.env` を足せば、イメージの差し替えは要らない。

初回起動で通知の許可を聞く。許可した端末のトークンは `data/{名前}/devices.json` に残る。

環境変数の既定（Homebrew 前提）:

- `JAVA_HOME` … 未設定なら `openjdk@21` か `java_home -v 21`
- `ANDROID_HOME` … 未設定なら `/opt/homebrew/share/android-commandlinetools`

ただし Android の Chrome で PWA をホーム画面に貼るときも manifest の `start_url` を
採るので、貼った URL のうち `/user/名前` が落ちて `/` から始まってしまう。そこで、
一度開けた名前だけをその端末の localStorage に残しておいて、`/` に着いたらそこへ
送り返している（アプリの名前入力も同じ仕組み）。

## API

| メソッド | パス | 内容 |
| --- | --- | --- |
| GET | `/api/health` | 稼働確認と同時実行の状況 |
| GET | `/api/engines` | 選べるエンジンとモデルの一覧 |
| GET | `/api/users/:user/topics` | 会話一覧（最後に話した順） |
| POST | `/api/users/:user/topics` | 会話の作成。URL は uuid、フォルダは日付 |
| GET | `/api/users/:user/topics/:id` | 会話の取得 |
| PATCH | `/api/users/:user/topics/:id/model` | エンジンとモデルを変える |
| PATCH | `/api/users/:user/topics/:id/name` | 見出しを変える。フォルダ名も合わせる |
| POST | `/api/users/:user/topics/:id/name` | 会話を読ませて名前を付ける |
| PATCH | `/api/users/:user/topics/:id/tags` | 人がタグを付け外しする |
| POST | `/api/users/:user/topics/:id/tags` | 会話を読ませてタグを付ける |
| DELETE | `/api/users/:user/topics/:id` | 会話の削除 |
| GET | `/api/users/:user/topics/:id/messages` | 保存されている会話すべて |
| POST | `/api/users/:user/topics/:id/messages` | 送信。SSE で返答を流す |
| POST | `/api/users/:user/devices` | Android の FCM トークンを付ける |
| DELETE | `/api/users/:user/devices` | トークンを外す |
| GET | `/api/users/:user/tags` | タグ一覧 |
| POST | `/api/users/:user/tags` | タグの新規 |
| POST | `/api/users/:user/tags/organize` | 一覧の整理案。SSE で流す（保存はしない） |
| POST | `/api/users/:user/tags/organize/apply` | 選んだ整理案を書く。提案全部も渡し、見送りをログする |
| GET | `/api/users/:user/tags/:tag` | タグ本文を読む |
| PUT | `/api/users/:user/tags/:tag` | タグ本文を保存する |
| PATCH | `/api/users/:user/tags/:tag` | タグの改名・絵文字・棚。会話の配列も付け替える |
| DELETE | `/api/users/:user/tags/:tag` | タグの削除。会話からは外す |
| POST | `/api/users/:user/tags/:tag/draft` | タグ本文の下書き。SSE で流す（保存はしない） |
| POST | `/api/users/:user/tags/:tag/consult` | タグ本文の相談。JSON で `turns`（やり取り）と `current`（書きかけ）を送り、SSE で返事を流す。案は `<proposal>` で囲む（保存はしない） |
| GET | `/api/users/:user/profile` | プロフィール（`profile.md`）を読む |
| PUT | `/api/users/:user/profile` | プロフィールを保存する |
| GET | `/api/users/:user/agents` | ユーザーの `AGENTS.md`（人格）を読む |
| PUT | `/api/users/:user/agents` | ユーザーの `AGENTS.md` を保存する |
| GET | `/api/users/:user/organize` | 整理の方針（`organize.md`）を読む |
| PUT | `/api/users/:user/organize` | 整理の方針を保存する |
| POST | `/api/users/:user/organize/draft` | 方針の下書き。SSE で流す（保存はしない） |
| GET | `/api/users/:user/profile/proposal` | `profile.md` の直し案 |
| POST | `/api/users/:user/profile/proposal/apply` | 選んだ案（`picked` に id）を書く。選ばなかった案は見送り |
| GET | `/api/users/:user/diary` | 日記の一覧。答えの無かった日も、会話が残っていれば並ぶ |
| GET | `/api/users/:user/diary/:date` | 一日分の日記と元の会話 |
| PUT | `/api/users/:user/diary/:date` | 記録を人が直す（`record`） |
| POST | `/api/users/:user/diary/:date/write` | 会話から書き直す。直した記録も書き直す |
| GET | `/api/users/:user/news` | 朝のまとめ。今日の棚（無ければいちばん新しい棚）・設定・棚のある日。共有スペースは 404 |
| GET | `/api/users/:user/news/shelves/:date` | 一日分の棚 |
| POST | `/api/users/:user/news/shelves/:date/viewed` | 棚を開いた印 |
| POST | `/api/users/:user/news/shelves/:date/cards/:card/reaction` | 「もっと」「もういい」（`reaction` が `more` / `less` / `null`） |
| POST | `/api/users/:user/news/shelves/:date/cards/:card/opened` | リンクを開いた印 |
| POST | `/api/users/:user/news/shelves/:date/cards/:card/talk` | カードを置いた会話を作る。`{ topic }` |
| POST | `/api/users/:user/news/build` | 今日の棚を裏で作り直す（202）。終わりは GET の `building` で見る |
| PUT | `/api/users/:user/news/settings` | `{ enabled, hour }` |
| GET / PUT | `/api/users/:user/news/interests` | 関心の帳面と AI の直しの記録 |
| POST | `/api/users/:user/news/revisions/:id/revert` | AI の直しを一件戻す |
| GET / POST | `/api/users/:user/watch` | 見張りの一覧と知らせた記録 / 見張りを足す（`request` など。足すとすぐページを探して一回見る）。共有スペースは 404 |
| GET / PUT / DELETE | `/api/users/:user/watch/:id` | 一件と、最後に拾い出したもの / 直す（頼みごとを変えたらページを探し直す） / 消す |
| POST | `/api/users/:user/watch/:id/check` | 裏で今すぐ見る（202）。ページが未定なら先に探す。終わりは GET の `working` で見る |
| POST | `/api/users/:user/watch/:id/find` | 裏で見に行くページを探し直す（202）。覚えは消える |
| GET | `/api/admin/diary` | 人ごとの「いまなにしとる」の設定と今日の予定。管理画面の鍵が要る |
| PUT | `/api/admin/diary/:user` | 設定を変える。今日のまだ来ていない時刻を選び直す |
| POST | `/api/admin/diary/:user/ask` | 予定を待たずに一通送る |
| POST | `/api/admin/diary/:user/profile` | 日曜を待たずに直し案を作る |
| GET | `/media/:user/:id/:file` | 保存済み画像・添付ファイル |
| GET | `/api/family/activity` | 共有スペースの直近の一行（個人の一覧に出す入口） |
| GET | `/api/diagnostic/logs` | サーバーのログ。管理画面と同じ鍵が要る |
| GET | `/api/diagnostic/runs` | CLI を走らせるごとの時間。同じ鍵が要る |
| POST | `/api/diagnostic/ask` | 診断の AI に聞く。JSON で `turns` を送り、SSE で返事を流す（保存はしない） |

家族共有スペースは、上の表の `/api/users/:user` を `/api/family` に、
`/media/:user` を `/media/family` に置き換えた経路で、同じハンドラが応える。
違いは送信に `author`（`USERS` にある名前）が必須なことと、順番待ちの粒度。
個人は人ごとに一つずつだが、共有スペースは会話ごとなので、
別の話なら家族が同時に話せる。
`/devices` だけは人に紐づくので、共有スペースの経路は持たない。
`/diary` は経路だけ両方に載せ、共有スペースでは 404 を返す（push で一人に聞く仕組みのため）。

送信は `multipart/form-data` で、本文が `text`、画像が `images`、テキストと PDF が `files`（合わせて 4 つまで）。
家族共有スペースでは `author` も付ける。

## モデルの選び方

会話ごとに「どのモデルで話すか」を持つ。チャット画面のタイトル下に
出ている名前を押すと変えられる。会話の記録はそのまま引き継がれる。

選べるのは Opus 5.5 / Sonnet 5.5 / Haiku 5.5 で、新しい会話の既定は Haiku 5.5
（`CLAUDE_MODEL` で変えられる）。人格は `AGENTS.md` を親まで遡って読ませ、役割の指示は
`--append-system-prompt` で渡す。道具はツール単位の許可リストで読み取り系だけを通す。

エンジンを選ぶ仕組み自体は残してある。cursor-agent を使っていたころのトピックは
エンジンに `cursor` を持ったままだが、開くと既定のモデルに落ちて Claude Code で話す。

Claude Code のモデルは、どれも選択で考える深さ（`--effort`）も選べる。
浅めからいちばん深くまでの五段と、おまかせ（`CLAUDE_EFFORT`、空なら CLI の既定）。
選んだ深さはトピックに残り、段の無いモデルに移ると落ちる。

会話もタグ本文の整理も読み取りだけで走る。タグの下書きは、その会話で使っている
エンジン・モデルをそのまま使う。命名とタグ付けはモデルだけ軽いもの
（`CLAUDE_LIGHT_MODEL`、既定は Haiku 5.5）に差し替える。
走っているあいだはトピックの枠を握るので、重いモデルだと次の発言が弾かれる。

## 安全側に倒してあるところ

- AI に渡すのはファイルの読み取りだけ。会話でもタグ本文の整理でも、書き込みもシェル実行もできない。
- タグ本文を整理させても、返ってくるのは新しい本文の案だけ。人が確かめて保存を押したときに、
  サーバーが `tags/{タグ名}.md` を書き換える。承認しなければ何も起きない。
- ユーザー名は `USERS` に列挙したものだけ。会話 id とタグ名は、パスの区切りと
  SMB で扱えない文字を弾く。組み立てたパスがデータディレクトリの外に出ていないかを
  最後にもう一度確かめる。
- 同じ人からの多重送信は待たせずに 409 で返す。全体の同時実行数は `MAX_CONCURRENT` で頭打ちにする。

## 開発時の注意

Mac で `npm run dev` すると、Claude Code が開発者自身の `~/.claude/CLAUDE.md` も読み込む
（ホームの CLAUDE.md は `AGENTS.md` を読む条件の妨げにはならず、両方読まれる）。
`/data` 側の設定だけを効かせたい場合は、その内容が混ざっていないか確認すること。
コンテナでは `HOME=/home/app` になるのでこの混入は起きない。

本番のデータで試すときは、`npm run data:pull` で NAS から手元へ写してから、写しの方を
`DATA_DIR` に向ける。写し元は `.env` の `DATA_PULL_FROM`。SMB の先を直接 `DATA_DIR` に
すると、CLI が作業ディレクトリを SMB 越しに探るので、一文字目まで数十秒かかる。
写しは片方向で、手元で作った会話や直したファイルは次に写したときに消える（本番には出ない）。
取り違えて本番を消さないよう、写し先は目印の `.kokuboke-pull` があるか空のフォルダに限る。

写しがリポジトリの中や、上の階層に clone（compose を置いている `kokuboke/`）がある場所だと、
そこのプロジェクト用 `AGENTS.md` も一緒に読まれ、人格と開発の指示が混ざる。
clone に `CLAUDE.md` があった頃はそちらだけが読まれて人格が効かなかった。
コンテナでは `/data` に直接マウントされるので起きない。

Claude Code が `AGENTS.md` を読むのは、Anthropic からフィーチャーフラグを取れるセッションだけ。
更新直後の最初の一回も読まない。人格が効いていないと感じたら、コンテナで
`claude --version` が 2.1.277 以上か、`/data` の下に `CLAUDE.md` が残っていないかを見る。

## 実装の進み具合

- [x] Step 1 構成・ディレクトリ・Docker の設計
- [x] Step 2 パッケージと基本セットアップ
- [x] Step 3 ファイルベースの読み書きと Claude Code 実行
- [x] Step 4 チャット UI

## 画面

- `/user/:user` — 新しい会話を始める入口。一覧は左の Sidebar（狭い幅では引き出し）。
- `/user/:user/tags` — その人のタグ一覧。
- `/user/:user/tags/:tag.md` — タグ本文。ファイルは `tags/{tag}.md`。
- `/user/:user/profile.md` — プロフィール。ファイルは `profile.md`。
- `/user/:user/AGENTS.md` — その人の `AGENTS.md`（人格）。
- `/user/:user/organize.md` — 整理の方針。ファイルは `organize.md`。
- `/user/:user/:id` — チャット。日付の区切り、画像付きの吹き出し、
  返答が届くにつれて伸びていく表示、見出しの下のタグ。
- `/family` / `/family/tags` / `/family/tags/:tag.md` / `/family/profile.md` / `/family/AGENTS.md` / `/family/organize.md` / `/family/:id` — 家族共有スペースの同じ画面。
- `/admin` — イメージの差し替えと、Claude Code のログイン。
- `/diagnostic` — サーバーのログと、CLI の返事の速さ（組み合わせごとの中央値と最近の回）。
  AI に聞く欄もあり、最近のログと時間を渡した Claude Code が、ソースとログのファイルを
  読んで答える（読むだけで、書き換えもコマンドもしない）。鍵は `/admin` と同じ。

返答を作っているあいだは、ファイルを開いたりウェブを見に行ったりしていることを
吹き出しの下に一言で出す。一文字目が届くまで数十秒かかる回があり、
点が三つ弾んでいるだけでは止まって見えるため。

タグの本文は `/user/:user/tags/:tag.md` と `/family/tags/:tag.md` から開く。
そのまま手で直せるし、AI に整理させることもできる（使うモデルは、そのタグが
付いているいちばん新しい会話のもの）。
プロフィールと `AGENTS.md` も専用画面から直す。
AI が返すのは案で、保存を押すまでファイルは変わらない。
気に入らなければ「元に戻す」で開いたときの内容に戻る。

返答は Markdown として組む。数式は LaTeX で書かれていれば KaTeX で描画する。
`$…$` と `$$…$$` のほか、`\(…\)` と `\[…\]` も受け付ける。KaTeX は重いので、
数式が出てきた返答でだけ読み込む。

入力欄は文字数に合わせて伸び、写真は 4 枚まで添えられる。送信は送信ボタン、
またはキーボードのある環境なら Ctrl / ⌘ + Enter。スマホでの改行を潰さないよう、
Enter 単独では送らない。
