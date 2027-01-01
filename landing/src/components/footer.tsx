import { COPY, type Locale } from "@/lib/i18n";
import { file, REPOSITORY } from "@/lib/site";

export function Footer({ locale }: { locale: Locale }) {
  const { footer: t, otherLocale } = COPY[locale];

  return (
    <footer className="bg-paper-2 pt-16 pb-10 lg:pt-20">
      <div className="wrap">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,6fr)_minmax(0,3fr)_minmax(0,3fr)]">
          <div>
            <p className="font-sign text-3xl font-black tracking-[-0.04em]">Verbalis</p>
            <p className="mt-3 max-w-[30rem] text-soft">{t.blurb}</p>
          </div>
          {t.columns.map(({ title, links }) => (
            <nav key={title} aria-label={title}>
              <h2 className="text-lg tracking-tight">{title}</h2>
              <ul className="mt-2">
                {links.map((item) => {
                  const href = item.path ? file(item.path) : item.href ? `${REPOSITORY}/${item.href}` : REPOSITORY;
                  return (
                    <li key={item.label}>
                      <a href={href} className="inline-block py-1.5 text-soft underline-offset-4 hover:text-ink hover:underline">
                        {item.label}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </nav>
          ))}
        </div>
        <div className="flag mt-14 h-[3px]" aria-hidden="true" />
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 text-sm text-soft">
          <p>{t.copyright}</p>
          <a href={otherLocale.href} hrefLang={otherLocale.locale} lang={otherLocale.locale} className="underline-offset-4 hover:text-ink hover:underline">
            {t.switchLabel}
          </a>
        </div>
      </div>
    </footer>
  );
}
