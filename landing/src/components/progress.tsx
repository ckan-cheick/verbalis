import { RoadSign, type SignName } from "@/components/icons";
import { file } from "@/lib/site";

const WORKING: { sign: SignName; name: string; text: string }[] = [
  { sign: "casque", name: "Casque moto", text: "Contrôlé sur 4 courtes vidéos de synthèse : jour, poussière, nuit, et un conducteur en règle." },
  { sign: "feu", name: "Feu rouge", text: "Après réglage du feu et de la ligne d'arrêt. Essayé sur une seule vidéo de synthèse." },
  { sign: "sens", name: "Sens interdit", text: "Après réglage de la ligne et du sens autorisé. Essayé sur une seule vidéo de synthèse." },
];

const COMING = [
  { name: "Ceinture", text: "Contrôle raté : désactivée. Pas mieux que le hasard sur une caméra jamais vue." },
  { name: "Téléphone au volant", text: "Désactivé : les photos viennent de trop peu de caméras pour un contrôle fiable." },
  { name: "Ligne d'arrêt", text: "Pas encore développée." },
  { name: "Stationnement interdit", text: "Pas encore développé." },
  { name: "Excès de vitesse", text: "Pas encore développé. Une vidéo seule ne suffit pas : il faut un instrument homologué." },
];

export function Progress() {
  return (
    <section id="etat" className="bg-paper-2 py-24 lg:py-36">
      <div className="wrap">
        <h2 data-title className="max-w-[16ch] text-title">
          Trois infractions sur huit, pour l&apos;instant.
        </h2>
        <ul data-group className="mt-14 grid gap-x-12 gap-y-10 lg:mt-20 lg:grid-cols-3">
          {WORKING.map(({ sign, name, text }) => (
            <li key={name}>
              <RoadSign name={sign} width={84} height={84} />
              <h3 className="mt-6 text-panel">{name}</h3>
              <p className="mt-2 max-w-[26rem] text-soft">{text}</p>
            </li>
          ))}
        </ul>

        <div className="mt-20 grid gap-12 lg:mt-28 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-20">
          <div>
            <h3 className="text-panel">À venir</h3>
            <dl data-group className="mt-6">
              {COMING.map(({ name, text }) => (
                <div key={name} className="grid gap-x-8 border-t border-ink/15 py-4 sm:grid-cols-[13rem_minmax(0,1fr)]">
                  <dt className="font-semibold">{name}</dt>
                  <dd className="text-soft">{text}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div>
            <h3 className="text-panel">Ce qui a été mesuré</h3>
            <p className="mt-6 text-lead">
              Sur les 4 vidéos de test du casque&nbsp;: <strong>2 infractions trouvées sur 2</strong>, <strong>aucune fausse alerte</strong>, et{" "}
              <strong>1 plaque sur 2</strong> lue sans erreur.
            </p>
            <p className="mt-4 text-soft">
              C&apos;est trop peu pour prédire les résultats sur une vraie route. Un usage réel exige l&apos;accord des autorités compétentes et des
              images prises par les caméras qui serviront vraiment.
            </p>
            <p className="mt-6 flex flex-wrap gap-x-7 gap-y-1 font-medium">
              <a href={file("MODEL_CARDS.md")} className="link py-2">
                Lire les limites des modèles
              </a>
              <a href={file("data/eval_reports/latest.json")} className="link py-2">
                Voir les mesures
              </a>
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
