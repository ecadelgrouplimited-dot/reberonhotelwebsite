'use client';

import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { EXPENSE_TABS, ExpensesScreen } from '@/components/expenses/expenses-screen';

/** Old links (/expenses?tab=SUPPLIERS) still land on the right page. */
function Ledger() {
  const params = useSearchParams();
  const router = useRouter();
  const old = EXPENSE_TABS.find((t) => t.id === params.get('tab') && t.id !== 'LEDGER');
  useEffect(() => { if (old) router.replace(old.href); }, [old, router]);
  return <ExpensesScreen tab="LEDGER" />;
}

export default function Page() {
  return <Suspense><Ledger /></Suspense>;
}
