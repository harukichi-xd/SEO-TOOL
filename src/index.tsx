import { Hono } from 'hono'
import { cors } from 'hono/cors'

type Bindings = {
  DB: D1Database;
}

const app = new Hono<{ Bindings: Bindings }>()

// CORS有効化
app.use('/api/*', cors())

// ========================================
// API Routes
// ========================================

// 記事一覧取得
app.get('/api/articles', async (c) => {
  const { DB } = c.env
  
  try {
    const result = await DB.prepare(`
      SELECT 
        a.*,
        GROUP_CONCAT(DISTINCT k.keyword || ':' || r.position) as rankings,
        COUNT(DISTINCT il.id) as internal_links_count,
        COUNT(DISTINCT bl.id) as backlinks_count
      FROM articles a
      LEFT JOIN rankings r ON a.id = r.article_id
      LEFT JOIN keywords k ON r.keyword_id = k.id
      LEFT JOIN internal_links il ON a.id = il.from_article_id
      LEFT JOIN backlinks bl ON a.id = bl.article_id
      GROUP BY a.id
      ORDER BY a.last_crawled_at DESC
    `).all()
    
    return c.json({ success: true, articles: result.results })
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500)
  }
})

// 記事詳細取得（内部リンク情報含む）
app.get('/api/articles/:id', async (c) => {
  const { DB } = c.env
  const articleId = c.req.param('id')
  
  try {
    // 記事情報
    const article = await DB.prepare(`
      SELECT * FROM articles WHERE id = ?
    `).bind(articleId).first()
    
    if (!article) {
      return c.json({ success: false, error: 'Article not found' }, 404)
    }
    
    // 内部リンク情報（セクションレベル付き）
    const internalLinks = await DB.prepare(`
      SELECT 
        il.*,
        a.url as to_url,
        a.title as to_title
      FROM internal_links il
      JOIN articles a ON il.to_article_id = a.id
      WHERE il.from_article_id = ?
      ORDER BY il.link_position
    `).bind(articleId).all()
    
    // 被リンク情報
    const backlinks = await DB.prepare(`
      SELECT * FROM backlinks WHERE article_id = ?
      ORDER BY discovered_at DESC
    `).bind(articleId).all()
    
    // 順位情報
    const rankings = await DB.prepare(`
      SELECT 
        r.*,
        k.keyword,
        k.search_volume
      FROM rankings r
      JOIN keywords k ON r.keyword_id = k.id
      WHERE r.article_id = ?
      ORDER BY r.checked_at DESC
    `).bind(articleId).all()
    
    return c.json({
      success: true,
      article,
      internal_links: internalLinks.results,
      backlinks: backlinks.results,
      rankings: rankings.results
    })
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500)
  }
})

// サイトクロール & 記事登録
app.post('/api/crawl', async (c) => {
  const { DB } = c.env
  const { url } = await c.req.json()
  
  try {
    // 外部サイトをフェッチ
    const response = await fetch(url)
    const html = await response.text()
    
    // 簡易的なHTML解析（本来はHTMLParserが必要だがCloudflare Workersでは制限あり）
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i)
    const h1Match = html.match(/<h1[^>]*>([^<]+)<\/h1>/i)
    const metaDescMatch = html.match(/<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i)
    
    const title = titleMatch ? titleMatch[1] : 'No Title'
    const h1 = h1Match ? h1Match[1] : ''
    const metaDescription = metaDescMatch ? metaDescMatch[1] : ''
    const wordCount = html.replace(/<[^>]*>/g, '').trim().split(/\s+/).length
    
    // 記事を保存
    const insertResult = await DB.prepare(`
      INSERT OR REPLACE INTO articles (url, title, h1, meta_description, word_count, last_crawled_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
    `).bind(url, title, h1, metaDescription, wordCount).run()
    
    // 記事IDを取得
    const articleResult = await DB.prepare(`
      SELECT id FROM articles WHERE url = ?
    `).bind(url).first()
    
    const articleId = articleResult?.id
    
    // 内部リンクを解析
    const linkRegex = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([^<]*)<\/a>/gi
    const headingRegex = /<h([1-6])[^>]*>([^<]+)<\/h\1>/gi
    
    let linkMatch
    let currentHeading = ''
    let currentHeadingLevel = 0
    let linkPosition = 0
    
    const htmlLines = html.split('\n')
    
    for (const line of htmlLines) {
      // 見出しを検出
      const headingMatch = line.match(/<h([1-6])[^>]*>([^<]+)<\/h\1>/i)
      if (headingMatch) {
        currentHeading = headingMatch[2]
        currentHeadingLevel = parseInt(headingMatch[1])
      }
      
      // リンクを検出
      const links = [...line.matchAll(linkRegex)]
      for (const link of links) {
        const linkUrl = link[1]
        const anchorText = link[2]
        
        // 内部リンクかチェック（同一ドメインまたは相対パス）
        if (linkUrl.startsWith('/') || linkUrl.includes(new URL(url).hostname)) {
          const absoluteUrl = linkUrl.startsWith('http') ? linkUrl : new URL(linkUrl, url).href
          
          // リンク先記事を取得または作成
          let toArticle = await DB.prepare(`
            SELECT id FROM articles WHERE url = ?
          `).bind(absoluteUrl).first()
          
          if (!toArticle) {
            // 新しい記事として登録
            await DB.prepare(`
              INSERT INTO articles (url, title, last_crawled_at)
              VALUES (?, ?, datetime('now'))
            `).bind(absoluteUrl, anchorText || 'Untitled').run()
            
            toArticle = await DB.prepare(`
              SELECT id FROM articles WHERE url = ?
            `).bind(absoluteUrl).first()
          }
          
          // 内部リンクを保存
          if (toArticle && articleId) {
            await DB.prepare(`
              INSERT INTO internal_links 
              (from_article_id, to_article_id, anchor_text, section_heading, section_level, link_position)
              VALUES (?, ?, ?, ?, ?, ?)
            `).bind(
              articleId, 
              toArticle.id, 
              anchorText, 
              currentHeading, 
              currentHeadingLevel, 
              linkPosition++
            ).run()
          }
        }
      }
    }
    
    return c.json({ 
      success: true, 
      message: 'Crawl completed',
      article_id: articleId,
      links_found: linkPosition
    })
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500)
  }
})

// キーワード順位登録
app.post('/api/rankings', async (c) => {
  const { DB } = c.env
  const { article_id, keyword, position, search_volume } = await c.req.json()
  
  try {
    // キーワードを登録または取得
    await DB.prepare(`
      INSERT OR IGNORE INTO keywords (keyword, search_volume)
      VALUES (?, ?)
    `).bind(keyword, search_volume || 0).run()
    
    const keywordResult = await DB.prepare(`
      SELECT id FROM keywords WHERE keyword = ?
    `).bind(keyword).first()
    
    // 順位を登録
    await DB.prepare(`
      INSERT INTO rankings (article_id, keyword_id, position, checked_at)
      VALUES (?, ?, ?, datetime('now'))
    `).bind(article_id, keywordResult?.id, position).run()
    
    return c.json({ success: true, message: 'Ranking saved' })
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500)
  }
})

// 順位履歴取得
app.get('/api/rankings/history/:articleId/:keywordId', async (c) => {
  const { DB } = c.env
  const articleId = c.req.param('articleId')
  const keywordId = c.req.param('keywordId')
  
  try {
    const result = await DB.prepare(`
      SELECT 
        r.position,
        r.checked_at,
        k.keyword,
        k.search_volume
      FROM rankings r
      JOIN keywords k ON r.keyword_id = k.id
      WHERE r.article_id = ? AND r.keyword_id = ?
      ORDER BY r.checked_at ASC
    `).bind(articleId, keywordId).all()
    
    return c.json({ success: true, history: result.results })
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500)
  }
})

// ========================================
// Frontend
// ========================================

app.get('/', (c) => {
  return c.html(`
    <!DOCTYPE html>
    <html lang="ja">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>SEO Analytics Tool</title>
        <script src="https://cdn.tailwindcss.com"></script>
        <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
        <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
        <style>
          .section-badge {
            display: inline-block;
            padding: 2px 8px;
            border-radius: 4px;
            font-size: 0.75rem;
            font-weight: 600;
          }
          .section-h1 { background: #ef4444; color: white; }
          .section-h2 { background: #f97316; color: white; }
          .section-h3 { background: #f59e0b; color: white; }
          .section-h4 { background: #eab308; color: white; }
          .section-h5 { background: #84cc16; color: white; }
          .section-h6 { background: #22c55e; color: white; }
          
          .link-tree {
            margin-left: 20px;
            border-left: 2px solid #e5e7eb;
            padding-left: 16px;
          }
          
          .link-item {
            position: relative;
            padding: 8px 12px;
            margin: 4px 0;
            background: #f9fafb;
            border-radius: 6px;
            transition: all 0.2s;
          }
          
          .link-item:hover {
            background: #f3f4f6;
            transform: translateX(4px);
          }
          
          .rank-badge {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 40px;
            height: 40px;
            border-radius: 50%;
            font-weight: bold;
            font-size: 1.1rem;
          }
          
          .rank-1-3 { background: #fef3c7; color: #92400e; }
          .rank-4-10 { background: #dbeafe; color: #1e40af; }
          .rank-11-20 { background: #e0e7ff; color: #4338ca; }
          .rank-21-50 { background: #f3e8ff; color: #6b21a8; }
          .rank-50plus { background: #f3f4f6; color: #6b7280; }
        </style>
    </head>
    <body class="bg-gray-50">
        <div class="min-h-screen">
            <!-- Header -->
            <header class="bg-white shadow-sm border-b border-gray-200">
                <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
                    <div class="flex items-center justify-between">
                        <div class="flex items-center">
                            <i class="fas fa-chart-line text-3xl text-blue-600 mr-3"></i>
                            <h1 class="text-2xl font-bold text-gray-900">SEO Analytics Tool</h1>
                        </div>
                        <button onclick="showCrawlModal()" class="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition">
                            <i class="fas fa-plus mr-2"></i>サイトをクロール
                        </button>
                    </div>
                </div>
            </header>

            <!-- Main Content -->
            <main class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
                <!-- Stats Overview -->
                <div id="stats-overview" class="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
                    <!-- Stats will be loaded here -->
                </div>

                <!-- Tabs -->
                <div class="bg-white rounded-lg shadow-sm border border-gray-200 mb-6">
                    <div class="border-b border-gray-200">
                        <nav class="flex space-x-8 px-6" aria-label="Tabs">
                            <button onclick="showTab('articles')" id="tab-articles" class="tab-button border-b-2 border-blue-500 py-4 px-1 text-sm font-medium text-blue-600">
                                <i class="fas fa-file-alt mr-2"></i>記事一覧
                            </button>
                            <button onclick="showTab('rankings')" id="tab-rankings" class="tab-button border-b-2 border-transparent py-4 px-1 text-sm font-medium text-gray-500 hover:text-gray-700 hover:border-gray-300">
                                <i class="fas fa-chart-bar mr-2"></i>順位管理
                            </button>
                            <button onclick="showTab('links')" id="tab-links" class="tab-button border-b-2 border-transparent py-4 px-1 text-sm font-medium text-gray-500 hover:text-gray-700 hover:border-gray-300">
                                <i class="fas fa-link mr-2"></i>内部リンク分析
                            </button>
                        </nav>
                    </div>

                    <!-- Tab Content -->
                    <div class="p-6">
                        <!-- Articles Tab -->
                        <div id="content-articles" class="tab-content">
                            <div id="articles-list" class="space-y-4">
                                <!-- Articles will be loaded here -->
                            </div>
                        </div>

                        <!-- Rankings Tab -->
                        <div id="content-rankings" class="tab-content hidden">
                            <div id="rankings-content">
                                <!-- Rankings will be loaded here -->
                            </div>
                        </div>

                        <!-- Internal Links Tab -->
                        <div id="content-links" class="tab-content hidden">
                            <div id="links-content">
                                <!-- Links visualization will be loaded here -->
                            </div>
                        </div>
                    </div>
                </div>
            </main>
        </div>

        <!-- Crawl Modal -->
        <div id="crawl-modal" class="hidden fixed inset-0 bg-gray-600 bg-opacity-50 overflow-y-auto h-full w-full z-50">
            <div class="relative top-20 mx-auto p-5 border w-96 shadow-lg rounded-md bg-white">
                <div class="mt-3">
                    <h3 class="text-lg font-medium text-gray-900 mb-4">
                        <i class="fas fa-spider mr-2"></i>サイトをクロール
                    </h3>
                    <input type="url" id="crawl-url" placeholder="https://example.com/article" 
                           class="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 mb-4">
                    <div class="flex justify-end space-x-3">
                        <button onclick="hideCrawlModal()" class="px-4 py-2 bg-gray-200 text-gray-800 rounded-md hover:bg-gray-300">
                            キャンセル
                        </button>
                        <button onclick="startCrawl()" class="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700">
                            <i class="fas fa-play mr-2"></i>開始
                        </button>
                    </div>
                </div>
            </div>
        </div>

        <!-- Ranking Modal -->
        <div id="ranking-modal" class="hidden fixed inset-0 bg-gray-600 bg-opacity-50 overflow-y-auto h-full w-full z-50">
            <div class="relative top-20 mx-auto p-5 border w-96 shadow-lg rounded-md bg-white">
                <div class="mt-3">
                    <h3 class="text-lg font-medium text-gray-900 mb-4">
                        <i class="fas fa-trophy mr-2"></i>順位を登録
                    </h3>
                    <input type="hidden" id="ranking-article-id">
                    <input type="text" id="ranking-keyword" placeholder="キーワード" 
                           class="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 mb-3">
                    <input type="number" id="ranking-position" placeholder="順位" min="1"
                           class="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 mb-3">
                    <input type="number" id="ranking-volume" placeholder="検索ボリューム（オプション）" min="0"
                           class="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 mb-4">
                    <div class="flex justify-end space-x-3">
                        <button onclick="hideRankingModal()" class="px-4 py-2 bg-gray-200 text-gray-800 rounded-md hover:bg-gray-300">
                            キャンセル
                        </button>
                        <button onclick="saveRanking()" class="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700">
                            <i class="fas fa-save mr-2"></i>保存
                        </button>
                    </div>
                </div>
            </div>
        </div>

        <script src="https://cdn.jsdelivr.net/npm/axios@1.6.0/dist/axios.min.js"></script>
        <script>
          // State
          let currentArticles = [];
          let currentTab = 'articles';

          // Init
          document.addEventListener('DOMContentLoaded', () => {
            loadArticles();
          });

          // Tab switching
          function showTab(tabName) {
            currentTab = tabName;
            
            // Update tab buttons
            document.querySelectorAll('.tab-button').forEach(btn => {
              btn.classList.remove('border-blue-500', 'text-blue-600');
              btn.classList.add('border-transparent', 'text-gray-500');
            });
            document.getElementById('tab-' + tabName).classList.remove('border-transparent', 'text-gray-500');
            document.getElementById('tab-' + tabName).classList.add('border-blue-500', 'text-blue-600');
            
            // Update content
            document.querySelectorAll('.tab-content').forEach(content => {
              content.classList.add('hidden');
            });
            document.getElementById('content-' + tabName).classList.remove('hidden');
            
            // Load content based on tab
            if (tabName === 'rankings') {
              loadRankingsView();
            } else if (tabName === 'links') {
              loadLinksView();
            }
          }

          // Load articles
          async function loadArticles() {
            try {
              const response = await axios.get('/api/articles');
              if (response.data.success) {
                currentArticles = response.data.articles;
                renderArticles(currentArticles);
                updateStats();
              }
            } catch (error) {
              console.error('Failed to load articles:', error);
            }
          }

          // Render articles
          function renderArticles(articles) {
            const container = document.getElementById('articles-list');
            
            if (articles.length === 0) {
              container.innerHTML = '<p class="text-gray-500 text-center py-8">まだ記事がありません。「サイトをクロール」ボタンから追加してください。</p>';
              return;
            }
            
            container.innerHTML = articles.map(article => {
              const rankings = article.rankings ? article.rankings.split(',').filter(r => r) : [];
              
              return \`
                <div class="bg-white border border-gray-200 rounded-lg p-4 hover:shadow-md transition">
                  <div class="flex items-start justify-between">
                    <div class="flex-1">
                      <h3 class="text-lg font-semibold text-gray-900 mb-1">\${article.title}</h3>
                      <p class="text-sm text-gray-500 mb-2 truncate">\${article.url}</p>
                      <div class="flex flex-wrap gap-3 text-sm">
                        <span class="text-gray-600">
                          <i class="fas fa-file-word mr-1"></i>\${article.word_count} words
                        </span>
                        <span class="text-gray-600">
                          <i class="fas fa-link mr-1"></i>\${article.internal_links_count || 0} 内部リンク
                        </span>
                        <span class="text-gray-600">
                          <i class="fas fa-external-link-alt mr-1"></i>\${article.backlinks_count || 0} 被リンク
                        </span>
                      </div>
                      \${rankings.length > 0 ? \`
                        <div class="mt-3 flex flex-wrap gap-2">
                          \${rankings.slice(0, 5).map(r => {
                            const [keyword, position] = r.split(':');
                            const posInt = parseInt(position);
                            let badgeClass = 'rank-50plus';
                            if (posInt <= 3) badgeClass = 'rank-1-3';
                            else if (posInt <= 10) badgeClass = 'rank-4-10';
                            else if (posInt <= 20) badgeClass = 'rank-11-20';
                            else if (posInt <= 50) badgeClass = 'rank-21-50';
                            
                            return \`
                              <span class="inline-flex items-center text-xs">
                                <span class="rank-badge \${badgeClass} mr-1">\${position}</span>
                                <span class="text-gray-700">\${keyword}</span>
                              </span>
                            \`;
                          }).join('')}
                        </div>
                      \` : ''}
                    </div>
                    <div class="flex flex-col space-y-2 ml-4">
                      <button onclick="viewArticleDetails(\${article.id})" 
                              class="px-3 py-1 text-sm bg-blue-100 text-blue-700 rounded hover:bg-blue-200">
                        <i class="fas fa-eye mr-1"></i>詳細
                      </button>
                      <button onclick="showRankingModal(\${article.id})" 
                              class="px-3 py-1 text-sm bg-green-100 text-green-700 rounded hover:bg-green-200">
                        <i class="fas fa-plus mr-1"></i>順位
                      </button>
                    </div>
                  </div>
                </div>
              \`;
            }).join('');
          }

          // Update stats
          function updateStats() {
            const totalArticles = currentArticles.length;
            const totalLinks = currentArticles.reduce((sum, a) => sum + (parseInt(a.internal_links_count) || 0), 0);
            const totalBacklinks = currentArticles.reduce((sum, a) => sum + (parseInt(a.backlinks_count) || 0), 0);
            const avgWords = totalArticles > 0 
              ? Math.round(currentArticles.reduce((sum, a) => sum + (a.word_count || 0), 0) / totalArticles) 
              : 0;
            
            document.getElementById('stats-overview').innerHTML = \`
              <div class="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
                <div class="flex items-center">
                  <div class="flex-shrink-0 bg-blue-100 rounded-md p-3">
                    <i class="fas fa-file-alt text-2xl text-blue-600"></i>
                  </div>
                  <div class="ml-4">
                    <p class="text-sm font-medium text-gray-500">総記事数</p>
                    <p class="text-2xl font-semibold text-gray-900">\${totalArticles}</p>
                  </div>
                </div>
              </div>
              
              <div class="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
                <div class="flex items-center">
                  <div class="flex-shrink-0 bg-green-100 rounded-md p-3">
                    <i class="fas fa-link text-2xl text-green-600"></i>
                  </div>
                  <div class="ml-4">
                    <p class="text-sm font-medium text-gray-500">内部リンク数</p>
                    <p class="text-2xl font-semibold text-gray-900">\${totalLinks}</p>
                  </div>
                </div>
              </div>
              
              <div class="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
                <div class="flex items-center">
                  <div class="flex-shrink-0 bg-purple-100 rounded-md p-3">
                    <i class="fas fa-external-link-alt text-2xl text-purple-600"></i>
                  </div>
                  <div class="ml-4">
                    <p class="text-sm font-medium text-gray-500">被リンク数</p>
                    <p class="text-2xl font-semibold text-gray-900">\${totalBacklinks}</p>
                  </div>
                </div>
              </div>
              
              <div class="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
                <div class="flex items-center">
                  <div class="flex-shrink-0 bg-orange-100 rounded-md p-3">
                    <i class="fas fa-file-word text-2xl text-orange-600"></i>
                  </div>
                  <div class="ml-4">
                    <p class="text-sm font-medium text-gray-500">平均文字数</p>
                    <p class="text-2xl font-semibold text-gray-900">\${avgWords}</p>
                  </div>
                </div>
              </div>
            \`;
          }

          // View article details
          async function viewArticleDetails(articleId) {
            try {
              const response = await axios.get(\`/api/articles/\${articleId}\`);
              if (response.data.success) {
                const { article, internal_links, rankings } = response.data;
                
                // Show detailed modal or switch to links tab
                currentTab = 'links';
                showTab('links');
                renderArticleLinks(article, internal_links);
              }
            } catch (error) {
              console.error('Failed to load article details:', error);
            }
          }

          // Render article links with section information
          function renderArticleLinks(article, links) {
            const container = document.getElementById('links-content');
            
            // Group links by section
            const linksBySection = {};
            links.forEach(link => {
              const section = link.section_heading || 'その他';
              if (!linksBySection[section]) {
                linksBySection[section] = [];
              }
              linksBySection[section].push(link);
            });
            
            container.innerHTML = \`
              <div class="mb-6">
                <h2 class="text-xl font-bold text-gray-900 mb-2">\${article.title}</h2>
                <p class="text-sm text-gray-500 mb-4">\${article.url}</p>
                <div class="bg-blue-50 border-l-4 border-blue-500 p-4 mb-6">
                  <p class="text-sm text-blue-700">
                    <i class="fas fa-info-circle mr-2"></i>
                    この記事からは <strong>\${links.length}個の内部リンク</strong> が見つかりました。
                    各セクションごとのリンク配置を確認できます。
                  </p>
                </div>
              </div>
              
              <div class="space-y-6">
                \${Object.keys(linksBySection).map(section => {
                  const sectionLinks = linksBySection[section];
                  const level = sectionLinks[0]?.section_level || 0;
                  
                  return \`
                    <div class="border-l-4 border-blue-300 pl-4">
                      <div class="flex items-center mb-3">
                        \${level > 0 ? \`<span class="section-badge section-h\${level}">H\${level}</span>\` : ''}
                        <h3 class="text-lg font-semibold text-gray-800 ml-2">\${section}</h3>
                      </div>
                      <div class="link-tree space-y-2">
                        \${sectionLinks.map(link => \`
                          <div class="link-item">
                            <div class="flex items-start">
                              <i class="fas fa-arrow-right text-blue-500 mt-1 mr-3"></i>
                              <div class="flex-1">
                                <p class="font-medium text-gray-900">\${link.to_title}</p>
                                <p class="text-sm text-gray-500 truncate">\${link.to_url}</p>
                                \${link.anchor_text ? \`
                                  <p class="text-xs text-gray-400 mt-1">
                                    アンカーテキスト: "\${link.anchor_text}"
                                  </p>
                                \` : ''}
                              </div>
                            </div>
                          </div>
                        \`).join('')}
                      </div>
                    </div>
                  \`;
                }).join('')}
              </div>
            \`;
          }

          // Load rankings view
          function loadRankingsView() {
            const container = document.getElementById('rankings-content');
            
            if (currentArticles.length === 0) {
              container.innerHTML = '<p class="text-gray-500 text-center py-8">まだ順位データがありません。</p>';
              return;
            }
            
            const articlesWithRankings = currentArticles.filter(a => a.rankings);
            
            container.innerHTML = \`
              <div class="overflow-x-auto">
                <table class="min-w-full divide-y divide-gray-200">
                  <thead class="bg-gray-50">
                    <tr>
                      <th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">記事</th>
                      <th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">キーワード</th>
                      <th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">順位</th>
                      <th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">ボリューム</th>
                    </tr>
                  </thead>
                  <tbody class="bg-white divide-y divide-gray-200">
                    \${articlesWithRankings.map(article => {
                      const rankings = article.rankings.split(',').filter(r => r);
                      
                      return rankings.map(r => {
                        const [keyword, position] = r.split(':');
                        const posInt = parseInt(position);
                        let badgeClass = 'rank-50plus';
                        if (posInt <= 3) badgeClass = 'rank-1-3';
                        else if (posInt <= 10) badgeClass = 'rank-4-10';
                        else if (posInt <= 20) badgeClass = 'rank-11-20';
                        else if (posInt <= 50) badgeClass = 'rank-21-50';
                        
                        return \`
                          <tr class="hover:bg-gray-50">
                            <td class="px-6 py-4">
                              <div class="text-sm font-medium text-gray-900">\${article.title}</div>
                              <div class="text-sm text-gray-500 truncate max-w-xs">\${article.url}</div>
                            </td>
                            <td class="px-6 py-4 text-sm text-gray-900">\${keyword}</td>
                            <td class="px-6 py-4">
                              <span class="rank-badge \${badgeClass}">\${position}</span>
                            </td>
                            <td class="px-6 py-4 text-sm text-gray-500">-</td>
                          </tr>
                        \`;
                      }).join('');
                    }).join('')}
                  </tbody>
                </table>
              </div>
            \`;
          }

          // Load links view
          function loadLinksView() {
            const container = document.getElementById('links-content');
            container.innerHTML = '<p class="text-gray-500 text-center py-8">記事を選択して内部リンク構造を表示してください。</p>';
          }

          // Modal functions
          function showCrawlModal() {
            document.getElementById('crawl-modal').classList.remove('hidden');
          }

          function hideCrawlModal() {
            document.getElementById('crawl-modal').classList.add('hidden');
            document.getElementById('crawl-url').value = '';
          }

          function showRankingModal(articleId) {
            document.getElementById('ranking-article-id').value = articleId;
            document.getElementById('ranking-modal').classList.remove('hidden');
          }

          function hideRankingModal() {
            document.getElementById('ranking-modal').classList.add('hidden');
            document.getElementById('ranking-keyword').value = '';
            document.getElementById('ranking-position').value = '';
            document.getElementById('ranking-volume').value = '';
          }

          // Start crawl
          async function startCrawl() {
            const url = document.getElementById('crawl-url').value;
            
            if (!url) {
              alert('URLを入力してください');
              return;
            }
            
            try {
              hideCrawlModal();
              
              // Show loading
              const container = document.getElementById('articles-list');
              container.innerHTML = '<div class="text-center py-8"><i class="fas fa-spinner fa-spin text-4xl text-blue-600"></i><p class="mt-4 text-gray-600">クロール中...</p></div>';
              
              const response = await axios.post('/api/crawl', { url });
              
              if (response.data.success) {
                alert(\`クロール完了！\${response.data.links_found}個のリンクが見つかりました。\`);
                loadArticles();
              } else {
                alert('クロールに失敗しました: ' + response.data.error);
                loadArticles();
              }
            } catch (error) {
              alert('クロールエラー: ' + error.message);
              loadArticles();
            }
          }

          // Save ranking
          async function saveRanking() {
            const articleId = document.getElementById('ranking-article-id').value;
            const keyword = document.getElementById('ranking-keyword').value;
            const position = document.getElementById('ranking-position').value;
            const volume = document.getElementById('ranking-volume').value;
            
            if (!keyword || !position) {
              alert('キーワードと順位を入力してください');
              return;
            }
            
            try {
              const response = await axios.post('/api/rankings', {
                article_id: articleId,
                keyword,
                position: parseInt(position),
                search_volume: volume ? parseInt(volume) : 0
              });
              
              if (response.data.success) {
                alert('順位を保存しました！');
                hideRankingModal();
                loadArticles();
              } else {
                alert('保存に失敗しました: ' + response.data.error);
              }
            } catch (error) {
              alert('保存エラー: ' + error.message);
            }
          }
        </script>
    </body>
    </html>
  `)
})

export default app
