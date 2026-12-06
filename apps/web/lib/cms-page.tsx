import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { api, orNull } from '@/lib/api';
import { t } from '@reberon/contracts';
import type { FaqGroupDTO } from '@reberon/contracts';
import { JsonLd, buildMetadata, pageLd, richPlain } from '@/lib/seo';
import { Blocks } from '@/components/blocks';

/** Any page composed in the House: fetch by slug, render its blocks. */
export async function cmsMetadata(slug: string): Promise<Metadata> {
  const [site, page] = await Promise.all([api.site(), orNull(api.page(slug))]);
  if (!page) return {};
  const hero = page.blocks.find((b) => b.type === 'hero')?.data.media as string[] | undefined;
  return buildMetadata(site, { title: page.title, seo: page.seo, path: `/${slug}`, media: page.media, image: hero?.[0] ? page.media[hero[0]] : null, modified: page.publishedAt ?? undefined });
}

export async function CmsPage({ slug }: { slug: string }) {
  const [site, page] = await Promise.all([api.site(), orNull(api.page(slug))]);
  if (!page) notFound();
  const path = slug ? `/${slug}` : '/';
  const hero = page.blocks.find((b) => b.type === 'hero')?.data.media as string[] | undefined;
  const faq = page.blocks.flatMap((b) => ((b.resolved as { group?: FaqGroupDTO } | undefined)?.group?.items ?? []).map((i) => ({ q: t(i.question), a: richPlain(i.answer) })));
  return (
    <>
      <JsonLd
        data={pageLd(site, {
          path,
          name: t(page.seo.title) || t(page.title) || site.name,
          description: t(page.seo.description) || undefined,
          image: hero?.[0] ? page.media[hero[0]] : null,
          modified: page.publishedAt ?? undefined,
          faq,
        })}
      />
      <Blocks page={page} site={site} ctx={{ pagePath: path }} />
    </>
  );
}
