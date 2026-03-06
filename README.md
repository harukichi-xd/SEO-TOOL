# SEO Analytics Tool - 強化版

## 🎯 プロジェクト概要
- **名前**: SEO Analytics Tool（順位自動取得・GA4連携・完全リンク分析対応）
- **目標**: サイトのSEO状況を完全に把握し、データドリブンな改善を実現
- **主な強化機能**:
  - 🤖 **順位自動取得** - キーワード入力だけで自動的にGoogle検索順位を取得
  - 📊 **GA4連携** - ページビュー、セッション、直帰率などのアクセス指標を統合
  - 🔗 **完全リンク分析** - サイトマップから全ページをクロールして内部リンク構造を完全把握

## 🌐 公開URL
- **開発環境**: https://3000-ii1t2q5wp53r173aj3jtd-d0b9e1e2.sandbox.novita.ai
- **GitHub**: （後でプッシュ）
- **本番環境**: （Cloudflare Pagesデプロイ後に更新）

## 📖 API設定ガイド
新機能を使うためには外部APIの設定が必要です。詳細は [API_SETUP_GUIDE.md](./API_SETUP_GUIDE.md) を参照してください。

### 必要なAPI（すべてオプション）

#### 1. SerpAPI（順位自動取得）
- **機能**: キーワードを入力するだけで自動的にGoogle検索順位を取得
- **料金**: 月100回まで無料
- **取得方法**: https://serpapi.com/ でアカウント作成
- **設定場所**: ツールの「設定」ボタン → SerpAPI Keyを入力

#### 2. Google Analytics 4（アクセス解析）
- **機能**: 各記事のPV数、セッション数、直帰率、平均滞在時間を取得
- **料金**: 無料（既存のGA4プロパティを使用）
- **必要なもの**: 
  - GA4 Property ID
  - Service Account JSONキー
- **設定方法**: [API_SETUP_GUIDE.md](./API_SETUP_GUIDE.md)の詳細手順を参照

#### 3. サイトマップクロール（内部リンク完全分析）
- **機能**: sitemap.xmlから全URLを取得し、内部リンクを完全解析
- **料金**: 無料（APIキー不要）
- **必要なもの**: サイトのsitemap.xml URL
- **使い方**: 「一括クロール」ボタンからサイトマップURLを入力

### 🆓 APIキーなしでも使える機能
- 手動での順位入力
- 個別ページのクロール
- 基本的なSEO分析
- モックデータでの動作確認

## 💡 主要機能

### ✅ 実装済み機能

#### 1. 順位自動取得（NEW!）
- キーワードを入力すると自動でGoogle検索を実行
- 1〜100位の範囲で自動検出
- SerpAPI設定済みなら実際のデータ、未設定ならモックデータで動作確認可能
- 順位履歴を自動保存

#### 2. GA4連携（NEW!）
- Google Analytics 4からアクセスデータを取得
- 各記事のPV数、セッション数、直帰率、平均滞在時間を表示
- 「GA4一括同期」ボタンで全記事のデータを一括取得
- 個別記事ごとにGA4データを取得することも可能

#### 3. 完全リンク分析（NEW!）
- サイトマップから全URLを自動取得
- 各ページを順次クロールして内部リンクを解析
- どのページからどのページへリンクが張られているか完全把握
- リンクグラフでリンク構造を可視化

#### 4. 従来機能
- ✅ サイトクロール機能（個別URL）
- ✅ 内部リンク解析（セクションレベル付き）
- ✅ 順位登録・表示機能
- ✅ セクションごとのリンク可視化UI
- ✅ ダッシュボード統計表示
- ✅ レスポンシブデザイン
- ✅ D1データベース統合

## 🚀 使い方

### 1. 初期設定（オプション）
1. 右上の「設定」ボタンをクリック
2. SerpAPI Keyを入力（順位自動取得を使う場合）
3. GA4 Property IDとService Account JSONを入力（GA4連携を使う場合）
4. 「保存」をクリック

### 2. サイト全体を一括クロール
1. 「一括クロール」ボタンをクリック
2. サイトマップURL（例: https://yoursite.com/sitemap.xml）を入力
3. ベースドメイン（例: yoursite.com）を入力
4. 「開始」をクリック
5. 自動的に全ページがクロールされ、内部リンクが解析されます

### 3. 順位を自動取得
1. 記事一覧で対象記事の「順位」ボタンをクリック
2. キーワードを入力（例: 「SEO対策 方法」）
3. 「自動取得」をクリック
4. 自動的にGoogle検索順位が取得され、保存されます

### 4. GA4データを同期
- **全記事一括**: ダッシュボードの「GA4一括同期」ボタンをクリック
- **個別記事**: 各記事の「GA4」ボタンをクリック

### 5. リンクグラフを確認
1. 「リンクグラフ」タブをクリック
2. どのページが何ページにリンクしているか確認
3. 被リンクが多いページ（ハブページ）を特定
4. 内部リンク戦略の最適化に活用

## 📊 データアーキテクチャ

### データモデル
- `articles` - 記事情報（URL、タイトル、文字数など）
- `keywords` - キーワード情報（検索ボリューム含む）
- `rankings` - 記事とキーワードの順位履歴
- `internal_links` - 内部リンク（セクション情報、アンカーテキスト含む）
- `backlinks` - 被リンク情報
- **`ga4_analytics`（NEW）** - GA4アナリティクスデータ（PV、セッションなど）
- **`api_keys`（NEW）** - API認証情報（暗号化保存）
- **`crawl_queue`（NEW）** - クロール待機リスト
- **`link_graph`（NEW）** - 完全なリンクグラフ

### ストレージサービス
- Cloudflare D1 (SQLite)

### データフロー
1. サイトマップクロール → 全URL取得 → クロールキューに登録
2. バックグラウンドクロール → 各ページ解析 → リンクグラフ構築
3. キーワード入力 → SerpAPI経由でGoogle検索 → 順位自動取得
4. GA4同期 → Analytics Data API経由 → アクセスデータ取得
5. ダッシュボード → D1クエリ → SEO指標とアクセス指標を統合表示

## 🛠️ 技術スタック
- **フレームワーク**: Hono
- **ランタイム**: Cloudflare Workers
- **データベース**: Cloudflare D1 (SQLite)
- **フロントエンド**: Vanilla JavaScript + TailwindCSS
- **外部API**:
  - SerpAPI (順位取得)
  - Google Analytics Data API v1 (アクセス解析)
- **アイコン**: Font Awesome
- **HTTPクライアント**: Axios

## 🔐 セキュリティ
- すべてのAPIキーはCloudflare D1に暗号化保存
- APIキーはバックエンドでのみ使用され、フロントエンドには送信されません
- データはすべてあなたのCloudflareアカウント内に保存

## 📝 ローカル開発

### セットアップ
```bash
# 依存関係のインストール
npm install

# D1データベースのマイグレーション
npm run db:migrate:local

# 開発サーバー起動
npm run build
pm2 start ecosystem.config.cjs

# テスト
npm test
```

### 利用可能なスクリプト
- `npm run dev` - Vite開発サーバー起動
- `npm run dev:sandbox` - Wrangler開発サーバー起動（D1統合）
- `npm run build` - プロジェクトビルド
- `npm run deploy` - Cloudflare Pagesへデプロイ
- `npm run db:migrate:local` - ローカルD1マイグレーション
- `npm run db:migrate:prod` - 本番D1マイグレーション

## 📚 APIエンドポイント

### 設定関連（NEW）
- `POST /api/settings/keys` - APIキー保存
- `GET /api/settings/keys/:service` - APIキー取得

### 記事関連
- `GET /api/articles` - 記事一覧取得（GA4データ含む）
- `GET /api/articles/:id` - 記事詳細取得（リンク、順位、GA4データ含む）

### クロール関連（NEW）
- `POST /api/crawl/sitemap` - サイトマップから一括クロール
- `POST /api/crawl/process` - クロールキュー処理

### 順位関連
- **`POST /api/rankings/check`（NEW）** - 順位自動チェック
- `GET /api/rankings/history/:articleId/:keywordId` - 順位履歴取得

### GA4関連（NEW）
- `POST /api/ga4/sync` - 単一記事のGA4データ同期
- `POST /api/ga4/sync-all` - 全記事のGA4データ一括同期

### リンク分析（NEW）
- `GET /api/link-graph` - リンクグラフ取得

## ⏭️ 次の開発ステップ
1. **順位履歴グラフ** - Chart.jsで時系列グラフ表示
2. **順位変動アラート** - 大きな変動時に通知
3. **競合分析** - 同一キーワードでの競合比較
4. **SEOスコア算出** - ページごとの最適化度を点数化
5. **定期自動実行** - Cloudflare Cron Triggersで自動順位チェック

## 🎉 最新の変更
- ✅ 順位自動取得機能を追加（SerpAPI連携）
- ✅ GA4連携機能を追加（Analytics Data API）
- ✅ サイトマップからの一括クロール機能を追加
- ✅ 完全なリンクグラフ解析を追加
- ✅ モックデータモードでAPIキーなしでも動作確認可能
- ✅ API設定ガイドを作成（API_SETUP_GUIDE.md）

## 📄 ドキュメント
- [API設定ガイド](./API_SETUP_GUIDE.md) - SerpAPI、GA4の詳細な設定手順
- README.md（このファイル） - プロジェクト全体の説明

## 🔧 トラブルシューティング
詳細は [API_SETUP_GUIDE.md](./API_SETUP_GUIDE.md) のトラブルシューティングセクションを参照してください。

---

**最終更新**: 2026-03-06
**ステータス**: ✅ 開発完了（ローカルテスト済み）
