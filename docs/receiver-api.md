# プレイ記録の受け口の仕様

囲碁ローグライト(仮)が、対局と挑戦の結果を匿名で送る先の Web API です。Google Apps Script のウェブアプリとして動き、受け取った記録を Google スプレッドシートに1行ずつ書き込みます。

- 受け取り側のコード:`go-rogue/Prototype/gas_receiver.gs`
- 送る側のコード:HTML試作の `sendLog`(`go-rogue/Prototype/ui.js`)
- この文書は、2026年12月09日時点の上の2つのコードから書き出したもの(12月10日に値の入れ方(文字を読み替えさせない)、12月11日に知っている種類の判定の変更を反映)。食い違いがあれば、コードを正とする

## 呼び出し方

| 項目 | 内容 |
|---|---|
| URL | ウェブアプリとして公開したときの URL(`https://script.google.com/macros/s/…/exec`)。本番用とテスト用で別の URL になる |
| メソッド | `POST`(記録を送る)、`GET`(動いているかの確認だけ) |
| Content-Type | `text/plain;charset=utf-8`(本文は JSON の文字列)。`application/json` にしないのは、ブラウザの事前確認(CORS のプリフライト)を避けるため |
| 本文 | JSON(下の「本文の形」) |

## 本文の形(POST)

```json
{
  "token": "合言葉",
  "kind": "battle",
  "from": "https://unityroom.com",
  "data": {
    "kind": "battle",
    "ver": "proto-0.2",
    "pid": "p7f3k9q",
    "device": "pc",
    "sent_at": "2026-12-09T13:07:00.123Z",
    "run_id": "p7f3k9q_20261209T130700123Z",
    "...": "記録の種類ごとの項目"
  }
}
```

| 項目 | 意味 |
|---|---|
| `token` | 合言葉。受け口の `TOKEN` と一致しないと書き込まない |
| `kind` | 記録の種類。`battle`(1局の結果)、`run`(挑戦の結果)、`consent`(送信の同意) |
| `from` | 送ったページの場所(`location.origin`)。知らない種類の記録のときだけ保存する |
| `data` | 記録の中身。`data.kind` があれば、上の `kind` より優先する |

### 記録の種類ごとの項目(スプレッドシートの列)

すべての種類に共通:`kind`、`ver`、`pid`、`device`、`sent_at`

| 種類 | 追加の項目 |
|---|---|
| `battle` | `run_id`、`chara`、`diff`、`ch`、`floor`、`node`、`cpu`、`size`、`komi`、`phase2`、`result`、`margin`、`p_score`、`c_score`、`p_moves`、`c_moves`、`hp_before`、`hp_after`、`sealed`、`passes`、`res_used`、`secs`、`deck`、`used` |
| `run` | `run_id`、`chara`、`diff`、`result`、`reach_ch`、`reach_floor`、`bosses`、`wins`、`hp_end`、`deck_end`、`rewards`、`rests`、`mins` |
| `consent` | `choice`、`when` |

## 受け口の動き

1. 本文を JSON として読む
2. `token` が合言葉と違えば、何も書かずに `{"ok": false, "error": "token"}` を返す
3. 記録の種類を `data.kind`、なければ `kind` から決める
4. 知っている種類(`battle`・`run`・`consent`)なら、その名前のタブに1行足す
   - タブがなければ作る。タブが空なら、1行目に見出し(`received_at` と項目名)を書いて固定する
   - 1列目は受け取った日時(`received_at`)。続けて、上の表の順に項目を並べる
   - 項目がない、または `null` なら空欄。中身がオブジェクトや配列(`deck`、`used` など)なら JSON の文字列にして1列に入れる
   - 値の入れ方は下の「値の入れ方」のとおり
   - 表にない項目は保存しない
5. 知らない種類(空の場合や、`toString`・`constructor`・`__proto__` のような JavaScript のオブジェクトがもともと持っている名前を含む。2026-12-11 から)なら、`log` タブに「受け取った日時、種類、`from`、`data` の JSON」の1行を足す(種類・`from`・JSON も、下の「値の入れ方」のとおり文字のまま入れる)
6. 途中でエラーが起きたら、`{"ok": false, "error": "エラーの文"}` を返す

### 値の入れ方(2026年12月10日から)

スプレッドシートは、手で入力したときと同じように文字を読み替える(`=1+1` を式として計算する、`0123` を `123` にする、`+81` を `81` にする、`2026-12-09` を日付にする など)。受け口はこれを避けるため、次のように入れる(関数 `toCell`)。

| 送った値 | シートに入る値 |
|---|---|
| 文字 | 送ったとおりの文字(先頭に `'` を付けて書き込む。`'` はシートの値には残らない) |
| 空の文字 | 空欄 |
| 数値・真偽値 | そのまま(数値・真偽値として入る) |
| オブジェクト・配列 | JSON の文字列(文字として入る) |
| ない・`null` | 空欄 |
| 1列目の `received_at` | 受け口の日時(日時として入る) |

2026年12月10日より前に書き込まれた行では、文字が読み替えられている場合がある(今ゲームが送る値は、影響を受けない見込み)。

## 返ってくるもの

Google Apps Script のウェブアプリは、成功しても失敗しても、HTTP のステータスはふつう **200** になる(POST のときは、いったん別の URL への転送(302)をはさんでから結果が返る)。成否は、返ってくる JSON の `ok` で判断する。

| 場面 | 返ってくる JSON |
|---|---|
| 知っている種類を書き込めた | `{"ok": true, "sheet": "battle", "row": 12}`(`row` は書き込んだ行の番号) |
| 知らない種類を `log` に書き込めた | `{"ok": true, "sheet": "log"}` |
| 合言葉が違う・ない | `{"ok": false, "error": "token"}` |
| 本文が JSON として読めないなど | `{"ok": false, "error": "SyntaxError: …"}` |
| GET で呼んだ | `{"ok": true, "msg": "alive"}` |

## テストで使うときの約束

- 本物の受け口(β版の記録を集めているもの)には、テストから送らない
- テストには、テスト用のスプレッドシートと、テスト用にデプロイした受け口(合言葉もテスト用)を使う
- テスト用の URL と合言葉は、テストのコードに直接書かず、Git で管理しないファイル(`.env`)に置く
