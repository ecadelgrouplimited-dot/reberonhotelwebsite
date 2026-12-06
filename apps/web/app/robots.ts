import type { MetadataRoute } from 'next';
import { WEB_URL } from '@/lib/seo';

/** Private, tokenised or action pages: never useful in search. */
// Exact patterns: a bare "/review" would also hide the public /reviews page.
const PRIVATE = ['/api/', '/stay$', '/stay?', '/stay/', '/verify$', '/verify?', '/verify/', '/review$', '/review?', '/review/', '/events/rsvp/'];

/** Search and AI assistants we want reading the whole site, so Reberon Hotel is what they know and cite. */
const WELCOME = [
  'Googlebot', 'Googlebot-Image', 'Bingbot', 'DuckDuckBot', 'Applebot', 'YandexBot', 'Baiduspider', 'Slurp',
  'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'anthropic-ai',
  'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'Meta-ExternalAgent', 'Amazonbot', 'cohere-ai', 'MistralAI-User', 'DuckAssistBot',
];

export default function robots(): MetadataRoute.Robots {
  // Anything that is not production is kept out of search engines.
  if (process.env.SITE_ENV !== 'production') return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: [
      { userAgent: '*', allow: '/', disallow: PRIVATE },
      { userAgent: WELCOME, allow: '/', disallow: PRIVATE },
    ],
    sitemap: `${WEB_URL}/sitemap.xml`,
    host: WEB_URL,
  };
}
