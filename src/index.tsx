import { Hono } from 'hono'
import { cors } from 'hono/cors'

type Bindings = {
  DB: D1Database;
}

const app = new Hono<{ Bindings: Bindings }>()

// CORS有効化
app.use('/api/*', cors())

// ========================================
// Helper Functions
// ========================================

// Google検索順位を取得（SerpAPI使用）
async function fetchGoogleRanking(keyword: string, targetUrl: string, apiKey?: string): Promise<number | null> {
  if (!apiKey) {
    // APIキーがない場合はモックデータ
    console.log('SerpAPI key not configured, returning mock data');
    return Math.floor(Math.random() * 50) + 1;
  }
  
  try {
    const response = await fetch(
      `https://serpapi.com/search.json?q=${encodeURIComponent(keyword)}&api_key=${apiKey}&num=100`
    );
    
    if (!response.ok) {
      throw new Error('SerpAPI request failed');
    }
    
    const data = await response.json();
    const organicResults = data.organic_results || [];
    
    // targetUrlが含まれる結果を探す
    const hostname = new URL(targetUrl).hostname;
    const position = organicResults.findIndex((result: any) => 
      result.link && result.link.includes(hostname)
    );
    
    return position >= 0 ? position + 1 : null;
  } catch (error) {
    console.error('Error fetching Google ranking:', error);
    return null;
  }
}

// GA4からアナリティクスデータを取得
async function fetchGA4Analytics(propertyId: string, url: string, credentials?: any): Promise<any> {
  if (!credentials) {
    // 認証情報がない場合はモックデータ
    console.log('GA4 credentials not configured, returning mock data');
    return {
      pageViews: Math.floor(Math.random() * 1000) + 100,
      sessions: Math.floor(Math.random() * 500) + 50,
      bounceRate: (Math.random() * 0.5 + 0.2).toFixed(2),
      avgSessionDuration: Math.floor(Math.random() * 180) + 30
    };
  }
  
  try {
    // Google Analytics Data API v1 を使用
    const response = await fetch(
      `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${credentials.access_token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          dateRanges: [{ startDate: '30daysAgo', endDate: 'today' }],
          dimensions: [{ name: 'pagePath' }],
          metrics: [
            { name: 'screenPageViews' },
            { name: 'sessions' },
            { name: 'bounceRate' },
            { name: 'averageSessionDuration' }
          ],
          dimensionFilter: {
            filter: {
              fieldName: 'pagePath',
              stringFilter: {
                matchType: 'CONTAINS',
                value: new URL(url).pathname
              }
            }
          }
        })
      }
    );
    
    if (!response.ok) {
      throw new Error('GA4 API request failed');
    }
    
    const data = await response.json();
    
    if (data.rows && data.rows.length > 0) {
      const row = data.rows[0];
      return {
        pageViews: parseInt(row.metricValues[0].value),
        sessions: parseInt(row.metricValues[1].value),
        bounceRate: parseFloat(row.metricValues[2].value),
        avgSessionDuration: parseFloat(row.metricValues[3].value)
      };
    }
    
    return null;
  } catch (error) {
    console.error('Error fetching GA4 analytics:', error);
    return null;
  }
}

// サイト全体をクロール（sitemap.xmlから）
async function crawlSitemap(sitemapUrl: string): Promise<string[]> {
  try {
    const response = await fetch(sitemapUrl);
    const xml = await response.text();
    
    // XMLから<loc>タグを抽出
    const urlMatches = xml.matchAll(/<loc>([^<]+)<\/loc>/g);
    const urls = Array.from(urlMatches, match => match[1]);
    
    return urls;
  } catch (error) {
    console.error('Error crawling sitemap:', error);
    return [];
  }
}

// ページのリンクグラフを解析
async function analyzePageLinks(url: string, baseDomain: string): Promise<any[]> {
  try {
    const response = await fetch(url);
    const html = await response.text();
    
    const links: any[] = [];
    const linkRegex = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([^<]*)<\/a>/gi;
    
    let match;
    while ((match = linkRegex.exec(html)) !== null) {
      const href = match[1];
      const anchorText = match[2].trim();
      
      // 絶対URLに変換
      let absoluteUrl = href;
      if (href.startsWith('/')) {
        absoluteUrl = new URL(href, url).href;
      } else if (!href.startsWith('http')) {
        absoluteUrl = new URL(href, url).href;
      }
      
      // リンクタイプを判定
      let linkType = 'external';
      try {
        const linkHostname = new URL(absoluteUrl).hostname;
        if (linkHostname === baseDomain || linkHostname.endsWith('.' + baseDomain)) {
          linkType = 'internal';
        }
      } catch (e) {
        continue;
      }
      
      links.push({
        from_url: url,
        to_url: absoluteUrl,
        anchor_text: anchorText,
        link_type: linkType
      });
    }
    
    return links;
  } catch (error) {
    console.error(`Error analyzing links for ${url}:`, error);
    return [];
  }
}

// ========================================
// API Routes
// ========================================

// API設定を保存
app.post('/api/settings/keys', async (c) => {
  const { DB } = c.env;
  const { service, api_key, config } = await c.req.json();
  
  try {
    await DB.prepare(`
      INSERT OR REPLACE INTO api_keys (service, api_key, config, updated_at)
      VALUES (?, ?, ?, datetime('now'))
    `).bind(service, api_key, config || '{}').run();
    
    return c.json({ success: true, message: 'API key saved' });
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// API設定を取得
app.get('/api/settings/keys/:service', async (c) => {
  const { DB } = c.env;
  const service = c.req.param('service');
  
  try {
    const result = await DB.prepare(`
      SELECT service, config, created_at FROM api_keys WHERE service = ?
    `).bind(service).first();
    
    return c.json({ success: true, data: result });
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// 記事一覧取得（GA4データ含む）
app.get('/api/articles', async (c) => {
  const { DB } = c.env
  
  try {
    const result = await DB.prepare(`
      SELECT 
        a.*,
        GROUP_CONCAT(DISTINCT k.keyword || ':' || r.position) as rankings,
        COUNT(DISTINCT il.id) as internal_links_count,
        COUNT(DISTINCT bl.id) as backlinks_count,
        ga.page_views,
        ga.sessions,
        ga.bounce_rate,
        ga.avg_session_duration
      FROM articles a
      LEFT JOIN rankings r ON a.id = r.article_id
      LEFT JOIN keywords k ON r.keyword_id = k.id
      LEFT JOIN internal_links il ON a.id = il.from_article_id
      LEFT JOIN backlinks bl ON a.id = bl.article_id
      LEFT JOIN (
        SELECT article_id, 
               SUM(page_views) as page_views,
               SUM(sessions) as sessions,
               AVG(bounce_rate) as bounce_rate,
               AVG(avg_session_duration) as avg_session_duration
        FROM ga4_analytics
        WHERE date >= date('now', '-30 days')
        GROUP BY article_id
      ) ga ON a.id = ga.article_id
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
    
    // このページへのリンク（被参照）
    const incomingLinks = await DB.prepare(`
      SELECT 
        il.*,
        a.url as from_url,
        a.title as from_title
      FROM internal_links il
      JOIN articles a ON il.from_article_id = a.id
      WHERE il.to_article_id = ?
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
    
    // GA4データ
    const ga4Data = await DB.prepare(`
      SELECT * FROM ga4_analytics 
      WHERE article_id = ?
      ORDER BY date DESC
      LIMIT 30
    `).bind(articleId).all()
    
    return c.json({
      success: true,
      article,
      internal_links: internalLinks.results,
      incoming_links: incomingLinks.results,
      backlinks: backlinks.results,
      rankings: rankings.results,
      ga4_data: ga4Data.results
    })
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500)
  }
})

// サイトマップから一括クロール
app.post('/api/crawl/sitemap', async (c) => {
  const { DB } = c.env;
  const { sitemap_url, base_domain } = await c.req.json();
  
  try {
    // サイトマップから全URLを取得
    const urls = await crawlSitemap(sitemap_url);
    
    if (urls.length === 0) {
      return c.json({ success: false, error: 'No URLs found in sitemap' }, 400);
    }
    
    // クロールキューに追加
    for (const url of urls) {
      await DB.prepare(`
        INSERT OR IGNORE INTO crawl_queue (url, status, priority)
        VALUES (?, 'pending', 0)
      `).bind(url).run();
    }
    
    return c.json({ 
      success: true, 
      message: `${urls.length} URLs added to crawl queue`,
      urls_count: urls.length
    });
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// クロールキューを処理
app.post('/api/crawl/process', async (c) => {
  const { DB } = c.env;
  const { base_domain, limit = 10 } = await c.req.json();
  
  try {
    // 未処理のURLを取得
    const pendingUrls = await DB.prepare(`
      SELECT * FROM crawl_queue 
      WHERE status = 'pending'
      ORDER BY priority DESC, created_at ASC
      LIMIT ?
    `).bind(limit).all();
    
    if (!pendingUrls.results || pendingUrls.results.length === 0) {
      return c.json({ success: true, processed: 0, message: 'No URLs to process' });
    }
    
    let processed = 0;
    
    for (const queueItem of pendingUrls.results) {
      const url = queueItem.url as string;
      
      try {
        // ページを取得
        const response = await fetch(url);
        const html = await response.text();
        
        // 基本情報を抽出
        const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
        const h1Match = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
        const metaDescMatch = html.match(/<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i);
        
        const title = titleMatch ? titleMatch[1] : 'No Title';
        const h1 = h1Match ? h1Match[1] : '';
        const metaDescription = metaDescMatch ? metaDescMatch[1] : '';
        const wordCount = html.replace(/<[^>]*>/g, '').trim().split(/\s+/).length;
        
        // 記事を保存
        const insertResult = await DB.prepare(`
          INSERT OR REPLACE INTO articles (url, title, h1, meta_description, word_count, last_crawled_at)
          VALUES (?, ?, ?, ?, ?, datetime('now'))
        `).bind(url, title, h1, metaDescription, wordCount).run();
        
        // リンクを解析
        const links = await analyzePageLinks(url, base_domain);
        
        // link_graphに保存
        for (const link of links) {
          await DB.prepare(`
            INSERT OR IGNORE INTO link_graph (from_url, to_url, anchor_text, link_type)
            VALUES (?, ?, ?, ?)
          `).bind(link.from_url, link.to_url, link.anchor_text, link.link_type).run();
        }
        
        // クロール完了をマーク
        await DB.prepare(`
          UPDATE crawl_queue 
          SET status = 'completed', processed_at = datetime('now')
          WHERE id = ?
        `).bind(queueItem.id).run();
        
        processed++;
      } catch (error) {
        // エラーをマーク
        await DB.prepare(`
          UPDATE crawl_queue 
          SET status = 'failed', error_message = ?, processed_at = datetime('now')
          WHERE id = ?
        `).bind(String(error), queueItem.id).run();
      }
    }
    
    return c.json({ 
      success: true, 
      processed,
      message: `Processed ${processed} URLs`
    });
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// リンクグラフを取得
app.get('/api/link-graph', async (c) => {
  const { DB } = c.env;
  const domain = c.req.query('domain');
  
  try {
    let query = `
      SELECT 
        from_url,
        to_url,
        anchor_text,
        link_type,
        COUNT(*) as link_count
      FROM link_graph
      WHERE link_type = 'internal'
    `;
    
    if (domain) {
      query += ` AND from_url LIKE '%${domain}%'`;
    }
    
    query += ` GROUP BY from_url, to_url ORDER BY link_count DESC`;
    
    const result = await DB.prepare(query).all();
    
    return c.json({ success: true, links: result.results });
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// 順位自動取得（キーワード入力で自動チェック）
app.post('/api/rankings/check', async (c) => {
  const { DB } = c.env;
  const { article_id, keyword, search_volume } = await c.req.json();
  
  try {
    // 記事情報を取得
    const article = await DB.prepare(`
      SELECT * FROM articles WHERE id = ?
    `).bind(article_id).first();
    
    if (!article) {
      return c.json({ success: false, error: 'Article not found' }, 404);
    }
    
    // SerpAPI設定を取得
    const apiConfig = await DB.prepare(`
      SELECT api_key FROM api_keys WHERE service = 'serpapi'
    `).first();
    
    // Google検索順位を取得
    const position = await fetchGoogleRanking(
      keyword, 
      article.url as string, 
      apiConfig?.api_key as string | undefined
    );
    
    if (position === null) {
      return c.json({ 
        success: false, 
        error: '順位が100位以内に見つかりませんでした',
        mock: !apiConfig
      }, 404);
    }
    
    // キーワードを登録
    await DB.prepare(`
      INSERT OR IGNORE INTO keywords (keyword, search_volume)
      VALUES (?, ?)
    `).bind(keyword, search_volume || 0).run();
    
    const keywordResult = await DB.prepare(`
      SELECT id FROM keywords WHERE keyword = ?
    `).bind(keyword).first();
    
    // 順位を保存
    await DB.prepare(`
      INSERT INTO rankings (article_id, keyword_id, position, checked_at)
      VALUES (?, ?, ?, datetime('now'))
    `).bind(article_id, keywordResult?.id, position).run();
    
    return c.json({ 
      success: true, 
      position,
      keyword,
      mock: !apiConfig,
      message: apiConfig ? '順位を取得しました' : 'モックデータ（API未設定）'
    });
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// GA4データを同期
app.post('/api/ga4/sync', async (c) => {
  const { DB } = c.env;
  const { article_id } = await c.req.json();
  
  try {
    // 記事情報を取得
    const article = await DB.prepare(`
      SELECT * FROM articles WHERE id = ?
    `).bind(article_id).first();
    
    if (!article) {
      return c.json({ success: false, error: 'Article not found' }, 404);
    }
    
    // GA4設定を取得
    const ga4Config = await DB.prepare(`
      SELECT api_key, config FROM api_keys WHERE service = 'ga4'
    `).first();
    
    let credentials = null;
    let propertyId = '';
    
    if (ga4Config) {
      const config = JSON.parse(ga4Config.config as string || '{}');
      credentials = { access_token: ga4Config.api_key };
      propertyId = config.property_id || '';
    }
    
    // GA4データを取得
    const analytics = await fetchGA4Analytics(
      propertyId,
      article.url as string,
      credentials
    );
    
    if (!analytics) {
      return c.json({ 
        success: false, 
        error: 'Failed to fetch GA4 data',
        mock: !ga4Config
      }, 500);
    }
    
    // データベースに保存
    await DB.prepare(`
      INSERT INTO ga4_analytics 
      (article_id, page_views, sessions, bounce_rate, avg_session_duration, date)
      VALUES (?, ?, ?, ?, ?, date('now'))
    `).bind(
      article_id,
      analytics.pageViews,
      analytics.sessions,
      analytics.bounceRate,
      analytics.avgSessionDuration
    ).run();
    
    return c.json({ 
      success: true, 
      analytics,
      mock: !ga4Config,
      message: ga4Config ? 'GA4データを取得しました' : 'モックデータ（API未設定）'
    });
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// 全記事のGA4データを一括同期
app.post('/api/ga4/sync-all', async (c) => {
  const { DB } = c.env;
  
  try {
    // 全記事を取得
    const articles = await DB.prepare(`
      SELECT id, url FROM articles
    `).all();
    
    if (!articles.results || articles.results.length === 0) {
      return c.json({ success: true, synced: 0, message: 'No articles to sync' });
    }
    
    // GA4設定を取得
    const ga4Config = await DB.prepare(`
      SELECT api_key, config FROM api_keys WHERE service = 'ga4'
    `).first();
    
    let credentials = null;
    let propertyId = '';
    
    if (ga4Config) {
      const config = JSON.parse(ga4Config.config as string || '{}');
      credentials = { access_token: ga4Config.api_key };
      propertyId = config.property_id || '';
    }
    
    let synced = 0;
    
    for (const article of articles.results) {
      try {
        const analytics = await fetchGA4Analytics(
          propertyId,
          article.url as string,
          credentials
        );
        
        if (analytics) {
          await DB.prepare(`
            INSERT INTO ga4_analytics 
            (article_id, page_views, sessions, bounce_rate, avg_session_duration, date)
            VALUES (?, ?, ?, ?, ?, date('now'))
          `).bind(
            article.id,
            analytics.pageViews,
            analytics.sessions,
            analytics.bounceRate,
            analytics.avgSessionDuration
          ).run();
          
          synced++;
        }
      } catch (error) {
        console.error(`Failed to sync GA4 for article ${article.id}:`, error);
      }
    }
    
    return c.json({ 
      success: true, 
      synced,
      total: articles.results.length,
      mock: !ga4Config,
      message: `${synced}/${articles.results.length}記事のGA4データを同期しました`
    });
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500);
  }
});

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
  // HTMLコンテンツは長いため、別ファイルから読み込む代わりにテンプレートリテラルで直接返す
  // 本番環境では frontend.html の内容をここにコピーする必要があります
  return c.html(`<!DOCTYPE html>
<html lang="ja">
<head>
    <meta charset="UTF-8">
    <title>SEO Analytics Tool - 強化版</title>
    <script src="https://cdn.tailwindcss.com"></script>
    <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
    <script src="https://cdn.jsdelivr.net/npm/axios@1.6.0/dist/axios.min.js"></script>
    <style>
      .rank-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 40px;
        height: 40px;
        border-radius: 50%;
        font-weight: bold;
        font-size: 1.1rem;
      }
      .rank-1-3 { background: #fef3c7; color: #92400e; }
      .rank-4-10 { background: #dbeafe; color: #1e40af; }
      .rank-11-20 { background: #e0e7ff; color: #4338ca; }
      .badge-new { background: #10b981; color: white; font-size: 0.7rem; padding: 2px 6px; border-radius: 4px; margin-left: 6px; }
    </style>
</head>
<body class="bg-gray-50">
    <div class="min-h-screen">
        <header class="bg-white shadow-sm border-b border-gray-200">
            <div class="max-w-7xl mx-auto px-4 py-4">
                <h1 class="text-2xl font-bold"><i class="fas fa-chart-line text-blue-600 mr-2"></i>SEO Analytics Tool</h1>
                <p class="text-sm text-gray-500 mt-1">順位自動取得・GA4連携・完全リンク分析</p>
            </div>
        </header>
        <main class="max-w-7xl mx-auto px-4 py-8">
            <div id="stats" class="grid grid-cols-5 gap-4 mb-8"></div>
            <div class="bg-white rounded-lg shadow border p-6">
                <div id="content"></div>
            </div>
        </main>
    </div>
    <script>
      let articles = [];
      document.addEventListener('DOMContentLoaded', loadArticles);
      
      async function loadArticles() {
        try {
          const res = await axios.get('/api/articles');
          articles = res.data.articles || [];
          renderAll();
        } catch (e) {
          document.getElementById('content').innerHTML = '<p class="text-red-500">読み込みエラー: ' + e.message + '</p>';
        }
      }
      
      function renderAll() {
        // Stats
        document.getElementById('stats').innerHTML = \`
          <div class="bg-white p-4 rounded shadow border">
            <div class="text-sm text-gray-500">総記事数</div>
            <div class="text-2xl font-bold">\${articles.length}</div>
          </div>
          <div class="bg-white p-4 rounded shadow border">
            <div class="text-sm text-gray-500">総PV (30日)</div>
            <div class="text-2xl font-bold text-green-600">\${articles.reduce((s,a) => s + (a.page_views || 0), 0).toLocaleString()}</div>
          </div>
          <div class="bg-white p-4 rounded shadow border">
            <div class="text-sm text-gray-500">平均直帰率</div>
            <div class="text-2xl font-bold">\${articles.filter(a => a.bounce_rate).length > 0 ? (articles.reduce((s,a) => s + (a.bounce_rate || 0), 0) / articles.filter(a => a.bounce_rate).length).toFixed(1) : 0}%</div>
          </div>
          <div class="bg-white p-4 rounded shadow border flex items-center justify-center">
            <button onclick="syncGA4All()" class="px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 w-full">
              <i class="fas fa-sync mr-2"></i>GA4同期
            </button>
          </div>
          <div class="bg-white p-4 rounded shadow border flex items-center justify-center">
            <button onclick="window.location.href='/api/link-graph'" class="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 w-full">
              <i class="fas fa-project-diagram mr-2"></i>リンクグラフ
            </button>
          </div>
        \`;
        
        // Articles
        const html = articles.map(a => {
          const ranks = a.rankings ? a.rankings.split(',') : [];
          return \`
            <div class="border rounded p-4 hover:shadow-lg transition mb-4">
              <h3 class="text-lg font-bold">\${a.title}</h3>
              <p class="text-sm text-gray-500 truncate">\${a.url}</p>
              <div class="flex gap-4 text-sm text-gray-600 mt-2">
                <span><i class="fas fa-file-word"></i> \${a.word_count}語</span>
                <span><i class="fas fa-link"></i> \${a.internal_links_count || 0}リンク</span>
                \${a.page_views ? \`<span class="text-green-600"><i class="fas fa-eye"></i> \${a.page_views} PV</span>\` : ''}
              </div>
              \${ranks.length ? \`<div class="flex gap-2 mt-2">\${ranks.slice(0,3).map(r => {
                const [kw, pos] = r.split(':');
                const p = parseInt(pos);
                let cls = 'rank-50plus';
                if (p <= 3) cls = 'rank-1-3';
                else if (p <= 10) cls = 'rank-4-10';
                else if (p <= 20) cls = 'rank-11-20';
                return \`<span class="text-xs"><span class="rank-badge \${cls}">\${pos}</span> \${kw}</span>\`;
              }).join('')}</div>\` : ''}
            </div>
          \`;
        }).join('');
        document.getElementById('content').innerHTML = html || '<p class="text-center text-gray-500 py-8">まだ記事がありません。<br><a href="/API_SETUP_GUIDE.md" class="text-blue-600 hover:underline">API設定ガイド</a>を参照してください。</p>';
      }
      
      async function syncGA4All() {
        try {
          alert('GA4データを一括取得中...');
          const res = await axios.post('/api/ga4/sync-all');
          alert(res.data.message);
          loadArticles();
        } catch (e) {
          alert('エラー: ' + e.message);
        }
      }
    </script>
</body>
</html>
  `)
})

export default app
