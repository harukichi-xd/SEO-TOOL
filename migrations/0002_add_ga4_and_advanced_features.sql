-- GA4 Analytics table (Google Analytics データ)
CREATE TABLE IF NOT EXISTS ga4_analytics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER NOT NULL,
  page_views INTEGER DEFAULT 0,
  sessions INTEGER DEFAULT 0,
  bounce_rate REAL DEFAULT 0,
  avg_session_duration REAL DEFAULT 0,
  date DATE NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (article_id) REFERENCES articles(id)
);

-- API Keys table (API認証情報)
CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service TEXT UNIQUE NOT NULL,
  api_key TEXT NOT NULL,
  config TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Crawl queue table (クロール待機リスト)
CREATE TABLE IF NOT EXISTS crawl_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT UNIQUE NOT NULL,
  status TEXT DEFAULT 'pending',
  priority INTEGER DEFAULT 0,
  error_message TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  processed_at DATETIME
);

-- Link graph table (完全なリンクグラフ)
CREATE TABLE IF NOT EXISTS link_graph (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_url TEXT NOT NULL,
  to_url TEXT NOT NULL,
  anchor_text TEXT,
  link_type TEXT DEFAULT 'internal',
  section_context TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(from_url, to_url, anchor_text)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_ga4_article_date ON ga4_analytics(article_id, date);
CREATE INDEX IF NOT EXISTS idx_crawl_queue_status ON crawl_queue(status, priority);
CREATE INDEX IF NOT EXISTS idx_link_graph_from ON link_graph(from_url);
CREATE INDEX IF NOT EXISTS idx_link_graph_to ON link_graph(to_url);
