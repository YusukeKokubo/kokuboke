/**
 * 帳面の画面から一つ押すだけで足せる RSS。2026-11-29 に全部引いて、読めたものだけ置いた。
 * 公式の RSS が無い媒体は Google ニュースの site: 検索で引く。その分のカードは URL が Google の飛び先で、OGP の画像も出ない。
 * 落ちたもの: AFPBB（つながらない）、ロイター日本語版の site: 検索（0 件）、HBR（0 件）。
 */
export interface CatalogFeed {
  name: string
  url: string
}

export interface CatalogGroup {
  name: string
  feeds: CatalogFeed[]
}

function googleSite(domain: string, lang: 'ja' | 'en'): string {
  const q = encodeURIComponent(`site:${domain} when:1d`)
  return lang === 'ja'
    ? `https://news.google.com/rss/search?q=${q}&hl=ja&gl=JP&ceid=JP:ja`
    : `https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`
}

export const NEWS_CATALOG: CatalogGroup[] = [
  {
    name: '総合',
    feeds: [
      { name: 'NHK ニュース（主要）', url: 'https://www.nhk.or.jp/rss/news/cat0.xml' },
      { name: 'Yahoo!ニュース（主要）', url: 'https://news.yahoo.co.jp/rss/topics/top-picks.xml' },
      { name: 'Google ニュース（トップ）', url: 'https://news.google.com/rss?hl=ja&gl=JP&ceid=JP:ja' },
      { name: '時事ドットコム（よく読まれた）', url: 'https://www.jiji.com/rss/ranking.rdf' },
      { name: 'CNN.co.jp', url: 'https://feeds.cnn.co.jp/rss/cnn/cnn.rdf' },
      { name: 'J-CAST ニュース', url: 'https://www.j-cast.com/index.xml' },
      { name: '日経（Google 経由）', url: googleSite('nikkei.com', 'ja') },
    ],
  },
  {
    name: 'IT・ガジェット',
    feeds: [
      { name: 'ITmedia NEWS', url: 'https://rss.itmedia.co.jp/rss/2.0/news_bursts.xml' },
      { name: 'ITmedia AI＋', url: 'https://rss.itmedia.co.jp/rss/2.0/aiplus.xml' },
      { name: 'GIGAZINE', url: 'https://gigazine.net/news/rss_2.0/' },
      { name: 'ギズモード・ジャパン', url: 'https://www.gizmodo.jp/feed/index.xml' },
      { name: 'Impress Watch', url: 'https://www.watch.impress.co.jp/data/rss/1.0/ipw/feed.rdf' },
      { name: 'PC Watch', url: 'https://pc.watch.impress.co.jp/data/rss/1.0/pcw/feed.rdf' },
      { name: 'INTERNET Watch', url: 'https://internet.watch.impress.co.jp/data/rss/1.0/iw/feed.rdf' },
    ],
  },
  {
    name: '開発',
    feeds: [
      { name: 'はてなブックマーク（人気・総合）', url: 'https://b.hatena.ne.jp/hotentry.rss' },
      { name: 'Zenn（トレンド）', url: 'https://zenn.dev/feed' },
      { name: 'DevelopersIO', url: 'https://dev.classmethod.jp/feed/' },
      { name: '企業テックブログ（まとめ）', url: 'https://yamadashy.github.io/tech-blog-rss-feed/feeds/rss.xml' },
    ],
  },
  {
    name: '官公庁',
    feeds: [
      { name: 'デジタル庁', url: 'https://www.digital.go.jp/rss/news.xml' },
      { name: '厚生労働省', url: 'https://www.mhlw.go.jp/stf/news.rdf' },
      { name: '消費者庁', url: 'https://www.caa.go.jp/news.rss' },
    ],
  },
  {
    name: '海外（英語）',
    feeds: [
      { name: 'BBC News', url: 'https://feeds.bbci.co.uk/news/rss.xml' },
      { name: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
      { name: 'The Guardian（World）', url: 'https://www.theguardian.com/world/rss' },
      { name: 'Sky News（World）', url: 'https://feeds.skynews.com/feeds/rss/world.xml' },
      { name: 'Euronews', url: 'https://www.euronews.com/rss' },
      { name: 'Politico Europe', url: 'https://www.politico.eu/feed/' },
      { name: 'DW', url: 'https://rss.dw.com/rdf/rss-en-all' },
      { name: 'France 24', url: 'https://www.france24.com/en/rss' },
      { name: 'Le Monde（English）', url: 'https://www.lemonde.fr/en/rss/une.xml' },
      { name: 'The New York Times', url: 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml' },
      { name: 'The New York Times（World）', url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml' },
      { name: 'NPR', url: 'https://feeds.npr.org/1001/rss.xml' },
      { name: 'CBS News', url: 'https://www.cbsnews.com/latest/rss/main' },
      { name: 'ABC News', url: 'https://abcnews.go.com/abcnews/topstories' },
      { name: 'Axios', url: 'https://api.axios.com/feed/' },
      { name: 'Politico', url: 'https://rss.politico.com/politics-news.xml' },
      { name: 'ProPublica', url: 'https://www.propublica.org/feeds/propublica/main' },
      { name: 'Reuters（Google 経由）', url: googleSite('reuters.com', 'en') },
      { name: 'AP News（Google 経由）', url: googleSite('apnews.com', 'en') },
    ],
  },
  {
    name: '海外のビジネス（英語）',
    feeds: [
      { name: 'WSJ（World）', url: 'https://feeds.content.dowjones.io/public/rss/RSSWorldNews' },
      { name: 'WSJ（Markets）', url: 'https://feeds.content.dowjones.io/public/rss/RSSMarketsMain' },
      { name: 'Financial Times', url: 'https://www.ft.com/rss/home/international' },
      { name: 'Bloomberg（Markets）', url: 'https://www.bloomberg.com/feeds/markets/news.rss' },
      { name: 'CNBC', url: 'https://www.cnbc.com/id/100003114/device/rss/rss.html' },
    ],
  },
  {
    name: '海外のテック（英語）',
    feeds: [
      { name: 'TechCrunch', url: 'https://techcrunch.com/feed/' },
      { name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml' },
      { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/index' },
      { name: 'WIRED', url: 'https://www.wired.com/feed/rss' },
      { name: 'Engadget', url: 'https://www.engadget.com/rss.xml' },
    ],
  },
]
