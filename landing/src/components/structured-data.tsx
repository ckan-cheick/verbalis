import type { Locale } from "@/lib/i18n";
import { getStructuredData } from "@/lib/seo";

export function StructuredData({ locale }: { locale: Locale }) {
  const json = JSON.stringify(getStructuredData(locale)).replace(/</g, "\\u003c");
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}
