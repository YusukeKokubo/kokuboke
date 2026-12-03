#!/bin/sh
# agy の代わりに、記録しておいた出力をそのまま吐く。
# 会話の後始末（conversations clean）は何もせずに終わる。
# 標準入力は AGY_STDIN_OUT に写して、テストが渡した中身を確かめられるようにする。
if [ "$1" = "conversations" ]; then exit 0; fi
cat > "$AGY_STDIN_OUT"
exec cat "$AGY_FIXTURE"
