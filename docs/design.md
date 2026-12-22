# 設計

状態: 方針は決定(2026-12-23)。「実装前に確かめること」が済むまで実装しない。名前は仮。

## 目的

**Foundry VTT のモジュールとシステムを、本物の Foundry で E2E テストする。** 機能を入れるか迷ったら「E2E テストを走らせるのに必要か」で決める。

| | 位置づけ | 入れるもの | 入れないもの |
|---|---|---|---|
| E2E テスト | 目的 | ワールドの用意、ログイン、複数ユーザー、エラーの検出 | 検査の中身 |
| Foundry の管理 | 手段 | 本体の展開、バージョンの選択、起動と停止 | 遊ぶ環境、ワールドの保管、モジュールの更新 |
| スクリーンショット | 副産物 | 失敗時の自動撮影(Playwright の機能) | 紹介用や見た目の一覧を作る専用機能 |

例外は型参照用ソースの展開(`source`)。テストには要らないが、同じ zip からテストと型のバージョンを揃えられるので持つ。

いまは backstage・bcdice・declutter・force-player-settings・emoklore・regrid が、同じ役割のコードを別々に持っている。最初の 4 つは Chrome の操作(174 行)が 1 行しか違わず、起動と待機もほぼ同じ。

### やらないこと

- 本体の再配布と、foundryvtt.com への自動ログイン・ダウンロード。zip は利用者が自分のライセンスで用意する
- モックを使った単体テスト
- 翻訳キーや CSS の検査、lint の設定、リリース登録
- 遊ぶためのサーバーの運用

## 責任の分け方

請け負うのは、Foundry 固有で、どのパッケージでも同じになり、間違えやすいこと。

| 場面 | 中身 | 担当 |
|---|---|---|
| 本体の用意 | zip の展開、バージョンの選択、ライセンスの署名 | このツール |
| 環境を作る | 空の data path、`world.json`、空のシステム、対象パッケージの接続と有効化 | このツール(核) |
| 起動と停止 | 空きポート、ワールドが開いたかの判定、失敗理由の説明、終了時の片付け、Docker との差 | このツール(核) |
| ログイン | ビルドで変わる入力欄、`game.ready` までの待機、権限別のユーザー作成、同時ログイン | このツール(核) |
| 異常の検出 | 本物のエラーと、console に流れた通知との区別 | このツール |
| 操作、待機、比較、撮影、レポート、並列実行 | | Playwright |
| シートの操作、ルールの検証、テスト用の Actor | | 各 repo |

「シートを開く」「チャットカードを押す」のような画面部品の操作は、最初は持たない。Foundry の更新で壊れやすく、保守の負担が一番増える。2 つ以上の repo で同じものが要ると分かってから足す。

Playwright の `webServer` はコマンドを実行して URL の応答を待つ機能なので、環境作りとワールドの作り直しは別に要る。

## 中心になる考え方

**data path は実行のたびに新しく作り、終わったら捨てる。** 永続させるのは、展開した本体とライセンスの署名だけ。

- 前回の残りに影響されない。検査が途中で落ちても掃除が要らない
- バージョンごとにデータを分ける必要がない。v14 で開いたワールドを v13 で開く事故も起きない
- 同時に何本でも走らせられる。data path のロックもポートも取り合わない
- 普段遊ぶ環境の data path を指定する欄がないので、壊しようがない

2026-12-23 に直接起動で確かめた。`Config/license.json` と空のシステムと `world.json` だけを置いた data path で、14.371 を 2 つと 13.351 を 1 つ同時に起動し、どれも `/join` まで到達した(14.371 は 1.7 秒、13.351 は 0.6 秒)。

使い捨てにしても遅くならない。14.371 の直接起動で、同じ data path を使い回す場合と比べた(中央値、各 3〜4 回)。ワールドの中身はほぼ空。Gamemaster 1 人のログインまで通った。

| システム | 方式 | 起動 → `/join` | ログイン → `game.ready` |
|---|---|---|---|
| 空 | 使い捨て | 1.38 秒 | 2.04 秒 |
| 空 | 使い回し | 1.39 秒 | 2.04 秒 |
| dnd5e 5.3.3(132 MB、symlink) | 使い捨て | 1.72 秒 | 1.68 秒 |
| dnd5e 5.3.3 | 使い回し | 1.72 秒 | 1.66 秒 |

時間を決めるのは起動の回数で、起動とログインを合わせて 1 回約 3.5 秒かかる。

## 先行例から借りるもの

2026-12-23 に各プロジェクトの README と文書を読んだ。

| 先行例 | 借りるもの |
|---|---|
| [Playwright](https://playwright.dev/docs/browser-contexts) | 隔離は「後で掃除する」より「まっさらから始める」。準備と後片付けは fixture に持たせる。固定の待ち時間を書かず、条件で待つ |
| [wdio-obsidian-service](https://github.com/jesse-r-s-hines/wdio-obsidian-service)(Obsidian のプラグイン) | 目的が一番近い。複数バージョンでの実行、普段の環境からの隔離、並列実行。本体の起動とテストの統合を別パッケージに分けている |
| [@vscode/test-electron](https://github.com/microsoft/vscode-test) と [test-cli](https://github.com/microsoft/vscode-test-cli)(VS Code の拡張) | 起動だけの低い層と、設定ファイルで動かす CLI の 2 段。バージョンは設定で指定する |
| [@wordpress/env](https://github.com/WordPress/gutenberg/tree/trunk/packages/env) と [e2e-test-utils-playwright](https://github.com/WordPress/gutenberg/tree/trunk/packages/e2e-test-utils-playwright) | 同じ設定のまま、Docker と Docker なしを切り替える。Playwright の `test` を拡張して渡す |
| [@grafana/plugin-e2e](https://github.com/grafana/plugin-tools/tree/main/packages/plugin-e2e)(Grafana のプラグイン) | 書き味が一番近い。Playwright を拡張し、ログインの fixture と専用の判定を足している。画面部品のモデルは真似しない |

環境は Obsidian 型、書き方は Grafana 型を目指す。Obsidian のツールは「アプリごと再起動して完全に初期化する」と「データだけ素早く戻す」の 2 つを持つ。

本体を自動でダウンロードする点だけは真似できない。Foundry は有償で、利用者のライセンスが要る。

### 検査の書き方の目安

Playwright は、内部の実装ではなく利用者に見える動作を確かめるよう勧めている。Foundry では次のように分ける。

- 画面の動作は、locator で押して、見える結果を確かめる
- 準備(Actor や設定を作る)は、`evaluate` で Foundry の API を呼ぶ
- 画面に出ないもの(サーバーの拒否、保存されたデータ)は、`evaluate` で直接確かめてよい

## 使い方の案

```ts
// foundry.config.ts
export default defineConfig({
  foundry: ["14"],                    // "13" を足すと両方で走る
  packages: [{ path: "." }],          // module.json / system.json から種類と id を読む
  // system: 省略すると空のシステムを作る。実物を使うなら { path } で渡す
});
```

```ts
// tests/live/lockout.test.ts
import { test, expect } from "foundry-live-test";

test("a player is sent back to the join screen", async ({ foundry }) => {
  const gm = await foundry.join("Gamemaster");
  const player = await foundry.join({ name: "Player", role: "PLAYER" });

  await gm.evaluate(() => game.settings.set("backstage", "locked", true));

  await expect(player).toHaveURL(/\/join$/);
});
```

| コマンド | すること |
|---|---|
| `install <zip>` | 本体を展開して登録する。同じメジャーの古いビルドは置き換える(`--keep` で残す) |
| `license` | 署名を用意する。既存の `license.json` を取り込むか、起動してブラウザで EULA に同意してもらう |
| `test` | 検証を走らせる |
| `up` | テストと同じ環境を起動し、手で開いて調べる。既定は使い捨てで、`--keep` のときだけデータを残す |
| `source [dir]` | 型参照用に `client/` と `common/` を展開する |
| `init` | 設定ファイルと最初の検査 1 本を作る |

## 構成

| 層 | 受け持ち | 依存 |
|---|---|---|
| store | 本体と署名の置き場、バージョンの解決(`"14"` → 14.371)、ソースの展開 | なし |
| server | 使い捨て data path の作成、起動、待機、停止、再起動。起動方法は 2 つ | store |
| browser | ログイン、複数ユーザー、エラーの収集 | server |

store と server はブラウザに依存させない。emoklore のように検査を大量に持つ repo が、起動だけを使えるようにするため。

### 起動方法

| | 直接起動(既定) | Docker |
|---|---|---|
| 要るもの | Node | Docker と `felddy/foundryvtt` |
| 向く場面 | 普段の検証 | 本体が求める Node を手元に入れたくない、Linux で確かめたい |
| 本体の渡し方 | 展開済みのもの | zip をキャッシュとして渡す |
| 署名 | そのマシンのホスト名 | コンテナのホスト名を固定し、全 repo で 1 つを共有する |

署名はホスト名に結びつく。いまは repo ごとに `hostname` が違うため、そのたびに EULA の同意が要る。固定すれば 1 回で済む。

Docker は必須にしない(`--docker` で切り替え)。少し試すだけの人に導入を求めることになり、Mac では VM が常駐し、新しい Foundry を試すのにイメージの更新を待つことになるため。一方で Node を揃えられ、Linux で確かめられるので、最初のリリースまでには対応する。

直接起動では、手元の Node が本体の要求より古ければ警告する。14.371 は 24.22.3 以上を求めるが、24.18.1 でも上の測定は通った。

どちらでも同じ検査が通ることを条件にする。Docker は共有フォルダ越しだとファイルの変更通知が届かないので、`up` ではポーリングに切り替える(regrid の `use-polling.cjs` と同じ方法)。

### 置き場所

```
~/.local/share/foundry-live-test/
├── app/14.371/          展開した本体
├── app/13.351/
├── license/             署名(直接起動用と Docker 用)
└── worlds/<パッケージ id>/  `up --keep` で残すデータ
```

使い捨ての data path は OS の一時領域に作る。zip は `install` が読むだけで、既定では `~/.cache/foundry/` を探す。

型参照用のソースは各 repo の `foundry/` に展開し、git からは除外する。本体は再配布できない。`source` は、展開先が git の除外対象でなければ止まる。

### 検証するパッケージの渡し方

直接起動では symlink を張り、Docker ではマウントする。リポジトリは一時領域の外なので、symlink がループしない。

コンペンディウム(LevelDB)を持つパッケージは、複数のサーバーが同じファイルを開くと衝突するおそれがある。その場合だけコピーにする案を、実装前に確かめる。

### ログイン

- ユーザー欄は 14.366 が自由入力、14.370 が選択式と、ビルドで変わる。両方を受ける
- 1 人ごとにブラウザのコンテキストを分ける。セッションが Cookie に結びつくため
- `game.ready` まで待って返す
- ページの例外と `console.error` を集め、検査の終わりに残っていれば失敗にする。`ui.notifications.error()` も console に流れるので、通知で説明がつくものは除く(emoklore と同じ)

## バージョンの方針

- 最新メジャーの最新ビルドを保証する。1 つ前のメジャーは動く範囲で保つ
- それより古い本体も `install` はできる。動かなくても直す約束はしない
- 自動テストに本物の本体は使えない(公開 CI に置けない)。リリース前に手元で v13 と v14 を通す

## 作者個人への依存を小さくする

- 検証するパッケージの配布物には入らない。`devDependencies` だけ
- 各 repo では `tests/live/` を独立した `package.json` にし、通常の CI とリリースはこのツールなしで通す
- 独自の書き方を増やさない。検査は一般的なテストの書き方のままにし、このツールをやめても検査の大半が残るようにする

## 決めたこと(2026-12-23)

### ブラウザの操作は Playwright Test に載せる

自前の CDP(いまの `cdp.ts`)は依存がなく、既存の検査をほぼそのまま移せる。それでも Playwright にするのは、失敗時の記録と自動の待機が付き、知っている人が多く、このツールが持つコードが減るため。代わりに依存ゼロは諦め、既存の検査は書き換える(`evaluate` に渡せる引数は 1 つ)。

### ワールドは共有を基本にし、必要なところで作り直す

- ブラウザのコンテキストは検査ごとに新しくする
- ワールドはテストファイルごとに新しくする。検査の多い repo 向けに、複数のファイルで共有する設定を持つ
- 検査の途中で初期化したいときは `foundry.reset()` で作り直す

Playwright の worker の fixture は複数のファイルで使い回されるので、ファイルが変わったら作り直す処理が要る。

## まだ決めていないこと

名前。公開する前に決める。`foundry-live-test`、`fvtt-live`、`playwright-foundryvtt` は npm で未使用(2026-12-23)。Foundry という名前は Ethereum の開発ツールと重なるので、`fvtt` か `foundryvtt` を含むほうが探しやすい。

## 実装前に確かめること

1. 使い捨ての data path で、複数ユーザーの同時ログインと操作が通るか(1 人のログインは確認済み)
2. Docker で、ホスト名を固定した署名を別の data path に使い回せるか(同じ data path の写しでは 2026-11-24 に確認済み)
3. コンペンディウムを持つパッケージを、symlink のまま 2 つのサーバーで開けるか
4. 1 つのライセンスで検証用サーバーを同時に複数動かすことが、利用規約の範囲か。だめなら直列を既定にする
5. Safari で落とした zip から展開した本体が、Gatekeeper に止められないか

## 進め方

1. 上の「確かめること」を終え、結果をこの文書に反映する
2. 直接起動、使い捨てワールド、ログインを作り、backstage と declutter の検証を載せる。いまと同じ結果で通ることを完成条件にする
3. `source` と Docker を足し、regrid と emoklore で使う
4. 残りの repo に広げ、`~/FoundryVTT` への参照をなくす
5. 公開するかを決める
