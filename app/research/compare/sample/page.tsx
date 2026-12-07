import { notFound } from "next/navigation";

// Dec 7 (owner): the comparison sample with made-up companies (DEMO-A/B/C) is no longer shown. Its links were removed in #387; the
// address itself now answers 404 so nobody lands on fictional figures. The real comparison is /research/compare.
export const metadata = { robots: { index: false, follow: false } };

export default function Page() {
  notFound();
}
