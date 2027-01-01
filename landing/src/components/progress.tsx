import { RoadSign } from "@/components/icons";
import { COPY, type Locale } from "@/lib/i18n";
import { file } from "@/lib/site";

export function Progress({ locale }: { locale: Locale }) {
  const t = COPY[locale].progress;

  return (
    <section id="etat" className="bg-paper-2 py-24 lg:py-36">
      <div className="wrap">
        <h2 data-title className="max-w-[16ch] text-title">
          {t.heading}
        </h2>
        <ul data-group className="mt-14 grid gap-x-12 gap-y-10 lg:mt-20 lg:grid-cols-3">
          {t.working.map(({ sign, name, text }) => (
            <li key={name}>
              <RoadSign name={sign} width={84} height={84} />
              <h3 className="mt-6 text-panel">{name}</h3>
              <p className="mt-2 max-w-[26rem] text-soft">{text}</p>
            </li>
          ))}
        </ul>

        <div className="mt-20 grid gap-12 lg:mt-28 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-20">
          <div>
            <h3 className="text-panel">{t.comingTitle}</h3>
            <dl data-group className="mt-6">
              {t.coming.map(({ name, text }) => (
                <div key={name} className="grid gap-x-8 border-t border-ink/15 py-4 sm:grid-cols-[13rem_minmax(0,1fr)]">
                  <dt className="font-semibold">{name}</dt>
                  <dd className="text-soft">{text}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div>
            <h3 className="text-panel">{t.measuredTitle}</h3>
            <p className="mt-6 text-lead">
              {t.measuredLeadBefore}
              <strong>{t.measuredFound}</strong>
              {t.measuredLeadMid}
              <strong>{t.measuredFalse}</strong>
              {t.measuredLeadAnd}
              <strong>{t.measuredPlate}</strong>
              {t.measuredLeadAfter}
            </p>
            <p className="mt-4 text-soft">{t.measuredCaveat}</p>
            <p className="mt-6 flex flex-wrap gap-x-7 gap-y-1 font-medium">
              <a href={file("MODEL_CARDS.md")} className="link py-2">
                {t.linkModelCards}
              </a>
              <a href={file("data/eval_reports/latest.json")} className="link py-2">
                {t.linkMetrics}
              </a>
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
