import Link from "next/link";
import { ChevronRight, Wallet } from "lucide-react";
import { formatUsd } from "@/lib/ad-spend/core";

/**
 * The advertiser's balance on his dashboard, linking to "Gastos de anuncios". Server-rendered from
 * the stored numbers (no Meta call: the dashboard stays fast). `balance` null = not set up yet.
 */
export default function AdSpendBalanceLink({
  href,
  balance,
}: {
  href: string;
  balance: { balanceCents: number; pendingCount: number } | null;
}) {
  const b = balance?.balanceCents ?? 0;
  return (
    <Link
      href={href}
      className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-white p-4 shadow-sm transition hover:bg-gray-50 dark:bg-gray-950 dark:hover:bg-gray-900"
    >
      <span className="flex items-center gap-2 font-semibold">
        <Wallet className="h-5 w-5" /> Gastos de anuncios
      </span>
      <span className="flex items-center gap-1 text-sm">
        {balance && (
          <>
            <span className={b > 0 ? "font-semibold text-amber-700 dark:text-amber-400" : b < 0 ? "font-semibold text-green-700 dark:text-green-400" : "font-medium"}>
              {b > 0 ? `Por pagar: ${formatUsd(b)}` : b < 0 ? `A su favor: ${formatUsd(-b)}` : "Al día"}
            </span>
            {balance.pendingCount > 0 && <span className="text-muted-foreground"> · {balance.pendingCount} por confirmar</span>}
            <span className="text-muted-foreground"> · </span>
          </>
        )}
        <span className="text-muted-foreground">Ver detalle</span>
        <ChevronRight className="h-4 w-4 text-muted-foreground" />
      </span>
    </Link>
  );
}
