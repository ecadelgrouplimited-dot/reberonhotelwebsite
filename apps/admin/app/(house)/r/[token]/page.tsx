'use client';
import { use, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Skeleton } from '@/components/ui/bits';

/** A duty-round sticker read by the phone's own camera app lands here and opens the checkpoint in Rounds. */
export default function StickerLink({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const router = useRouter();
  useEffect(() => {
    router.replace(`/rounds?t=${encodeURIComponent(token)}`);
  }, [router, token]);
  return <Skeleton className="h-40" />;
}
