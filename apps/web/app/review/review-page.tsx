'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ReviewForm } from '@/components/reviews/review-form';

const SOURCE = { whatsapp: 'WHATSAPP_LINK', email: 'EMAIL_LINK' } as const;

export function ReviewPage() {
  const p = useSearchParams();
  const code = p.get('code');
  const token = p.get('t');
  if (!code || !token)
    return (
      <div className="mt-6">
        <h1 className="text-step-4">Find your stay</h1>
        <p className="mt-3 text-fg-muted">Open the link in the message we sent after your stay, or look your stay up with your booking code.</p>
        <Link href="/stay" className="btn mt-6"><span className="btn-label">Find my stay</span></Link>
      </div>
    );
  return (
    <div className="mt-6">
      <ReviewForm code={code} token={token} source={SOURCE[p.get('s') as keyof typeof SOURCE] ?? 'EMAIL_LINK'} />
    </div>
  );
}
