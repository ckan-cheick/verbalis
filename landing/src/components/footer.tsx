import { file, REPOSITORY } from "@/lib/site";

const COLUMNS = [
  {
    title: "Le projet",
    links: [
      ["Code source", REPOSITORY],
      ["Guide d'installation", file("README.md")],
      ["Signaler un problème", `${REPOSITORY}/issues`],
    ],
  },
  {
    title: "Transparence",
    links: [
      ["Modèles et limites", file("MODEL_CARDS.md")],
      ["Éléments de tiers", file("THIRD_PARTY_NOTICES.md")],
      ["Licence MIT", file("LICENSE")],
    ],
  },
];

export function Footer() {
  return (
    <footer className="bg-paper-2 pt-16 pb-10 lg:pt-20">
      <div className="wrap">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,6fr)_minmax(0,3fr)_minmax(0,3fr)]">
          <div>
            <p className="font-sign text-3xl font-black tracking-[-0.04em]">Verbalis</p>
            <p className="mt-3 max-w-[30rem] text-soft">Prototype de démonstration : les personnes, les plaques et les véhicules montrés ici sont fictifs, et les images de Bamako sont générées par ordinateur.</p>
          </div>
          {COLUMNS.map(({ title, links }) => (
            <nav key={title} aria-label={title}>
              <h2 className="text-lg tracking-tight">{title}</h2>
              <ul className="mt-2">
                {links.map(([label, href]) => (
                  <li key={label}>
                    <a href={href} className="inline-block py-1.5 text-soft underline-offset-4 hover:text-ink hover:underline">
                      {label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="flag mt-14 h-[3px]" aria-hidden="true" />
        <p className="mt-5 text-sm text-soft">© 2026 Cheicknè Kanouté</p>
      </div>
    </footer>
  );
}
