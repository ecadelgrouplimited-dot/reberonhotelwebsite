import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ReviewPage } from './review-page';

export const metadata: Metadata = { title: { absolute: 'Rate your stay · Reberon Hotel' }, robots: { index: false } };

/** The link in the thank-you message: rate the stay in under a minute (ADR-079). */
export default function Page() {
  return (
    <section className="container-x pb-24 pt-28 md:pt-36">
      <div className="mx-auto max-w-2xl">
        <p className="eyebrow">Rate your stay</p>
        <Suspense>
          <ReviewPage />
        </Suspense>
      </div>
    </section>
  );
}
