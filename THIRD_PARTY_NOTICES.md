# Éléments de tiers

Le code de Verbalis est sous licence [MIT](LICENSE). Les éléments ci-dessous viennent d'autres auteurs et **gardent leur propre licence**.

## Inclus dans ce dépôt

| Élément | Emplacement | Auteur | Licence |
|---|---|---|---|
| Composants d'interface Keyframery | `frontend/src/components/keyframery/`, `frontend/src/lib/keyframery.tsx` | [Briyan Hingrajiya](https://github.com/keyframery/keyframery) | MIT (texte plus bas) |
| Composants de base dérivés de shadcn/ui | `frontend/src/components/ui/` | [shadcn](https://github.com/shadcn-ui/ui) | MIT (texte plus bas) |
| Suivi d'objets d'après ByteTrack | `backend/worker/pipeline/tracker.py` | [Yifu Zhang](https://github.com/ifzhang/ByteTrack) | MIT (texte plus bas) |
| Vidéo de trafic réel | `data/videos/05_trafic_reel_cctv_wikimedia.mp4` | Karel Bilek, [« Traffic-d7-high »](https://commons.wikimedia.org/wiki/File:Traffic-d7-high.webm) (Hô Chi Minh-Ville, 2019) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Extrait raccourci, redimensionné et réencodé ; cette version reste sous CC BY-SA 4.0 |
| Limites des régions du Mali | `data/geo/mali_regions_20.geojson` | Format et identifiants de [geoBoundaries](https://www.geoboundaries.org/), d'après la DNCT et OCHA | Voir « Données géographiques » |
| Liste des circonscriptions du Mali | `data/geo/mali_admin_circonscriptions_2025.xlsx` | Adama Coulibaly (auteur indiqué dans le fichier), codes officiels (P-codes) d'OCHA | Voir « Données géographiques » |

### Données géographiques

Ces deux fichiers décrivent des divisions administratives publiques. Ils ne sont **pas** couverts par la licence MIT du projet. Les sources dont ils semblent dériver sont publiées sous [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (geoBoundaries) et [CC BY-IGO](https://creativecommons.org/licenses/by/3.0/igo/) (OCHA, [COD-AB Mali](https://data.humdata.org/dataset/cod-ab-mli)). Si vous êtes l'auteur de l'un d'eux et souhaitez une correction ou un retrait, ouvrez une « issue ».

### Images générées par IA

`data/videos/sources/*.jpg` et `frontend/public/images/auth-hero.jpg` ont été générées par IA (mention conservée dans leurs métadonnées C2PA). Les vidéos `01` à `04`, `06` et `07` en sont tirées. Personne n'y est réel, et les plaques sont fictives.

## Téléchargés au premier démarrage

Ces fichiers ne sont pas dans le dépôt.

| Élément | Source | Licence |
|---|---|---|
| Modèles d'IA (YOLOX-S, classifieur de casque, détection de plaque) | Voir [MODEL_CARDS.md](MODEL_CARDS.md) | Apache 2.0, CC BY 4.0, MIT |
| Fond de carte du Mali | [Protomaps](https://protomaps.com), données © les contributeurs d'[OpenStreetMap](https://www.openstreetmap.org/copyright) | ODbL |

Les bibliothèques Python et JavaScript (`requirements.txt`, `package.json`) gardent chacune leur licence.

## Texte de la licence MIT

S'applique aux trois composants suivants :

- Keyframery : Copyright (c) 2026 Briyan Hingrajiya
- shadcn/ui : Copyright (c) 2023 shadcn
- ByteTrack : Copyright (c) 2021 Yifu Zhang

```
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
