import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { Install } from "@/components/install";
import { Journal } from "@/components/journal";
import { Product } from "@/components/product";
import { Progress } from "@/components/progress";
import { Reveal } from "@/components/reveal";
import { Story } from "@/components/story";
import { COPY, type Locale } from "@/lib/i18n";

export function LandingPage({ locale }: { locale: Locale }) {
  const t = COPY[locale];
  return (
    <>
      <a href="#contenu" className="button button-main fixed top-3 left-3 z-50 -translate-y-24 focus:translate-y-0">
        {t.skipToContent}
      </a>
      <Header locale={locale} />
      <main id="contenu">
        <Story locale={locale} />
        <Journal locale={locale} />
        <Product locale={locale} />
        <Progress locale={locale} />
        <Install locale={locale} />
      </main>
      <Footer locale={locale} />
      <Reveal />
    </>
  );
}
