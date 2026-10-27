import Link from "next/link";

export function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return <main className="document-page bg-[var(--bg)] text-[var(--text)]"><article className="mx-auto max-w-3xl px-5 py-12 sm:px-8"><Link href="/" className="text-sm font-semibold text-[var(--accent)]">← CommonRoom</Link><h1 className="mb-2 mt-8 text-4xl font-bold">{title}</h1><p className="mb-10 text-sm text-[var(--muted)]">Last updated: {updated}</p><div className="legal-copy space-y-7">{children}</div><nav className="mt-12 flex gap-4 border-t border-[var(--line)] pt-6 text-sm text-[var(--accent)]"><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/data-deletion">Data deletion</Link></nav></article></main>;
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section><h2 className="mb-2 text-xl font-semibold">{title}</h2><div className="space-y-3 leading-7 text-[var(--text-soft)]">{children}</div></section>;
}
