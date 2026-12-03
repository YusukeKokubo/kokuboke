# Antigravity CLI（agy）を足した記録

2026 年 12 月、Google AI Pro の契約で Antigravity CLI（`agy`）を二つ目のエンジンとして足した。
選べるのは `ANTIGRAVITY_USERS` に書いた人の個人スペースだけで、人が待っていない仕事は
トピックが Antigravity でも Claude Code に回す。CLI の振る舞いは 1.5.22 で確かめた。

## 個人スペースだけにした理由

Antigravity の追加規約（https://antigravity.google/terms ）は、公式のままの CLI を
ヘッドレスで起こすことや、よその画面でくるむことを認めている。一方で
「sharing, pooling, or reselling individual entitlements across multiple users」を禁じている。
家族の発言が一人の契約で流れる形はこれに近いので、契約した本人の個人スペースに限った。

無人で回す呼び出しについて、規約の本文は何も言っていない。ただ、Google のフォーラムでの返答として
「unattended/automatic background requests … are not supported on consumer plans」が引かれていた。
そのため目標の見回り、命名とタグ付けは `unattendedModel` / `lightModel` で Claude Code に落とす。
タグの下書きや整理は人が画面で待っている呼び出しなので、トピックのエンジンのまま使う。

違反したときに止まるのは Antigravity の利用だけで、Google アカウントには及ばない、と書かれている
（2026-11-30 の改定）。トークンを抜き出してよそのソフトで使うのは、はっきり禁止されている。
kokuboke は公式の実行ファイルを起こすだけで、トークンには触らない。

なお 5 条により、Google の人が会話の中身を読むことがある。

## 起こし方

- プロンプトは `--input-format stream-json` で標準入力から渡す。形は
  `{"event":"user","message":{"role":"user","content":"…"}}` の一行。このとき `-p` は空で渡す
  （`-p` に文字を渡すと弾かれる）。`-p` だけでは標準入力を読まない
- 出力は `--output-format stream-json`。`init`、`step_update`、`result` の三種類が来る。
  本文は `step_type: agent_response` の `text_delta` で、つなぐと `result.response` と一致する
  （cursor のような言い直しの二重は無い）。道具は `step_type: tool` の `state: ACTIVE` で、名前は `tool_name`
- `--model` は `gemini-4-neon` のような段の無い名前と、`--effort` の組で通る
- 人格の `AGENTS.md` は、作業ディレクトリから git のルートまでしか遡らない。会話のフォルダの
  一段上にある人格には届かないので、サーバーが `DATA_DIR` まで遡って集め、
  `<persona>` と `<instructions>` で包んで本文の先頭に積む
- 会話を一回ごとに `~/.gemini/antigravity-cli/conversations` へ残す（一回で 500KB ほど）。
  残さない指定は無いので、終わったら `agy conversations clean -y <id>` で消す

## 道具を絞る

既定のエージェントは、ヘッドレスでも承認を待たずにファイルを書き、`run_command` で curl や python も
走らせる。`--mode` に `default` は無い（`accept-edits` / `auto` / `plan` だけ）。

Markdown のカスタムエージェントで、frontmatter の `tools` に並べた道具だけを使わせる。
`--agent` はファイルのパスを受け付けず、`~/.gemini/antigravity-cli/agents/` から名前で探す。
そこはボリュームの中なので、エンジンが起動のたびに中身を確かめて書く。
`init` が出す道具の一覧は絞る前のままだが、実際には使わない（書き込みとコマンドを頼んで確かめた）。

`read_url_content`（ページを開く）は、ヘッドレスでは承認が通らないため使われない。Web は検索だけになる。

## 導入とログイン

公式の install スクリプトは版を選べない。Homebrew の cask（`antigravity-cli`）の中に、版ごとの tar の
URL と sha256 が四つの組み合わせ（mac / linux × arm / x64）で書いてあるので、Dockerfile はそれを留めて引く。
自動更新は `AGY_CLI_DISABLE_AUTO_UPDATE=true` で止まる。

ログインのサブコマンドは無い。ログインしていないまま `-p` で起こすと、認証の URL を出したあと
「Or, paste the authorization code here and press Enter:」で待つ。戻り先のページに出るコードを貼る形で、
Claude Code とほぼ同じ流れになる。癖は三つある。

- 標準入力が端末でないと URL を出さない。標準入力を読み切るまで待ってから
  「Run 'antigravity' to log in」で終わる。そのため `script` で擬似端末にくるんで起こす
- 端末越しなので、改行は `\r` で送る。貼った分はそのまま出力に返ってくる
- 待つのは 60 秒きり。延ばす指定は見つからなかった

ログインしているかは `agy usage --output-format json` で見る。ログインしていれば JSON
（アカウント名は出ない）、していなければ code 1 で終わる。Mac ではトークンがキーチェーンに入る。
Linux は D-Bus が無いとファイルに書き、置き場所は `~/.gemini/antigravity-cli/antigravity-oauth-token`。
コンテナでログインした直後の `docker diff` は空で、ボリュームは `~/.gemini` の一つで足りる。
ログに出る `~/.config/antigravity/plugin-secrets.json` はプラグイン用で、トークンではない
（そこを置き場所だと思い込んで、一度ボリュームを足しかけた）。

`agy models` はログインしていないと「Launch the CLI without arguments to sign in」で終わる。
