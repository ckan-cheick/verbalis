# Page de présentation de Verbalis

Site bilingue (`/` en anglais par défaut, `/fr` en français), séparé de l'application (`../frontend`). Le défilement fait avancer une vidéo de circulation reconstituée en 3D : feu rouge, sens interdit, moto sans casque, lecture de la plaque. L'image s'arrête, devient un dossier, et le visiteur prend la décision.

Next.js 16, React 19, Tailwind CSS 4, Three.js et GSAP.

En ligne : https://verbalis-system.vercel.app (EN) · https://verbalis-system.vercel.app/fr (FR)

## Lancer

```bash
npm install
npm run dev
```

Puis ouvrir http://localhost:3210. Ce port évite celui de l'application.

## Mettre en ligne

```bash
npm run build
npm run start
```

L'adresse publique est dans `src/lib/site.ts`. Elle sert au lien et à l'image affichés quand on partage la page. Pour un autre domaine, changez-la ou définissez `NEXT_PUBLIC_SITE_URL` avant le build.

## Où modifier

| Quoi | Fichier |
| --- | --- |
| Textes français et anglais (page et scène 3D) | `src/lib/i18n.ts` |
| Métadonnées SEO, Open Graph et JSON-LD | `src/lib/seo.ts`, `src/app/robots.ts`, `src/app/sitemap.ts` |
| Route, dossier, journal, écrans, état, installation, pied de page | `src/components/` |
| Lien du dépôt et commandes | `src/lib/site.ts` |
| Couleurs et tailles de texte | `src/app/globals.css` |
| Plans de caméra et moment de chaque action | `src/scene/timeline.ts` |
| Ville, véhicules, circulation, lumière | `src/scene/` |

Toute la ville est dessinée par le code : il n'y a aucun modèle 3D à télécharger.

## Ce qui est vrai et ce qui est reconstitué

- La route en 3D est une reconstitution. Ses cadres reprennent l'aspect des images annotées par l'IA, mais aucune détection ne tourne dans la page.
- L'image du dossier est une vraie sortie de l'IA, sur une vidéo de synthèse.
- Le journal recalcule de vraies empreintes SHA-256 dans le navigateur, avec la même recette que l'application.
- Les chiffres viennent de la documentation du dépôt. Si elle change, mettre à jour `src/components/progress.tsx`.

## Accessibilité et appareils lents

- Avec « réduire les animations », la page montre une image fixe par étape.
- Sans WebGL, les images `public/images/route-large.webp` et `route-small.webp` remplacent la 3D.
- Sur un ordinateur lent, la finesse de l'image baisse pour garder le mouvement fluide.
