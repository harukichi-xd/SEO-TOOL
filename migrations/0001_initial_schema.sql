-- Articles table (記事情報)
CREATE TABLE IF NOT EXISTS articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  h1 TEXT,
  meta_description TEXT,
  word_count INTEGER DEFAULT 0,
  last_crawled_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Keywords table (キーワード情報)
CREATE TABLE IF NOT EXISTS keywords (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  keyword TEXT UNIQUE NOT NULL,
  search_volume INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Rankings table (順位履歴)
CREATE TABLE IF NOT EXISTS rankings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER NOT NULL,
  keyword_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  checked_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (article_id) REFERENCES articles(id),
  FOREIGN KEY (keyword_id) REFERENCES keywords(id)
);

-- Internal links table (内部リンク)
CREATE TABLE IF NOT EXISTS internal_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_article_id INTEGER NOT NULL,
  to_article_id INTEGER NOT NULL,
  anchor_text TEXT,
  section_heading TEXT,
  section_level INTEGER,
  link_position INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (from_article_id) REFERENCES articles(id),
  FOREIGN KEY (to_article_id) REFERENCES articles(id)
);

-- Backlinks table (被リンク)
CREATE TABLE IF NOT EXISTS backlinks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER NOT NULL,
  source_url TEXT NOT NULL,
  source_domain TEXT NOT NULL,
  anchor_text TEXT,
  discovered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (article_id) REFERENCES articles(id)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_rankings_article ON rankings(article_id);
CREATE INDEX IF NOT EXISTS idx_rankings_keyword ON rankings(keyword_id);
CREATE INDEX IF NOT EXISTS idx_rankings_checked ON rankings(checked_at);
CREATE INDEX IF NOT EXISTS idx_internal_links_from ON internal_links(from_article_id);
CREATE INDEX IF NOT EXISTS idx_internal_links_to ON internal_links(to_article_id);
CREATE INDEX IF NOT EXISTS idx_backlinks_article ON backlinks(article_id);
CREATE INDEX IF NOT EXISTS idx_articles_url ON articles(url);
