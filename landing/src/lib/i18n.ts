import type { SignName } from "@/components/icons";

export type Locale = "fr" | "en";

export interface OverlayLabels {
  helmetOk: string;
  redLight: string;
  stopLineRed: string;
  stopLine: string;
  lightRed: string;
  light: string;
  wrongWay: string;
  allowedDirection: string;
  noHelmet: string;
  plate: string;
  vehicles: Record<string, string>;
}

export interface AuditEntry {
  seq: number;
  ts: string;
  actor_username: string;
  actor_role: string;
  action: string;
  label: string;
  target_id: string;
  reason: string;
}

export interface LandingCopy {
  skipToContent: string;
  otherLocale: {
    locale: Locale;
    href: string;
    short: string;
    label: string;
    ariaLabel: string;
  };
  header: {
    navLabel: string;
    links: { href: string; label: string }[];
    github: string;
  };
  story: {
    sectionLabel: string;
    heroLine1: string;
    heroLine2: string;
    lead: string;
    ctaInstall: string;
    ctaCode: string;
    steps: { zone: "feu" | "sens" | "casque" | "plaque"; sign: SignName; title: string; text: string; place: string }[];
    plateSrOnly: string;
    hudFrame: string;
    hudAdvisory: string;
    hudDemo: string;
    overlay: OverlayLabels;
  };
  caseFile: {
    imageAlt: string;
    caption: string;
    heading: string;
    lead: string;
    validate: string;
    reject: string;
    escalate: string;
    rejectQuestion: string;
    reasons: string[];
    cancel: string;
    reviewAgain: string;
    outcomes: Record<"VALIDATED" | "REJECTED" | "ESCALATED", { stamp: string; color: string; title: string; text: string }>;
  };
  journal: {
    heading: string;
    paragraphs: string[];
    byActor: string;
    reasonSrOnly: (seq: number) => string;
    recorded: string;
    recomputed: string;
    intact: (count: number) => string;
    tampered: (entry: number) => string;
    reset: string;
    entries: AuditEntry[];
  };
  product: {
    heading: string;
    tablistLabel: string;
    screens: {
      id: string;
      tab: string;
      image: string;
      focus: string;
      alt: string;
      text: string;
    }[];
  };
  progress: {
    heading: string;
    working: { sign: SignName; name: string; text: string }[];
    comingTitle: string;
    coming: { name: string; text: string }[];
    measuredTitle: string;
    measuredLeadBefore: string;
    measuredFound: string;
    measuredLeadMid: string;
    measuredFalse: string;
    measuredLeadAnd: string;
    measuredPlate: string;
    measuredLeadAfter: string;
    measuredCaveat: string;
    linkModelCards: string;
    linkMetrics: string;
  };
  install: {
    heading: string;
    text: string;
    ctaGitHub: string;
    commandsAria: string;
    copy: string;
    copied: string;
    copyError: string;
  };
  footer: {
    blurb: string;
    columns: {
      title: string;
      links: { label: string; path?: string; href?: string }[];
    }[];
    switchLabel: string;
    copyright: string;
  };
}

const CASE_ID = "DOS-ML-2026-00567";

export const COPY: Record<Locale, LandingCopy> = {
  fr: {
    skipToContent: "Aller au contenu",
    otherLocale: {
      locale: "en",
      href: "/en",
      short: "EN",
      label: "English",
      ariaLabel: "Voir la page en anglais",
    },
    header: {
      navLabel: "Navigation principale",
      links: [
        { href: "#detection", label: "Détection" },
        { href: "#decision", label: "Décision" },
        { href: "#preuves", label: "Preuves" },
        { href: "#etat", label: "État du projet" },
      ],
      github: "GitHub",
    },
    story: {
      sectionLabel: "Comment Verbalis détecte une infraction",
      heroLine1: "L'IA signale.",
      heroLine2: "L'agent décide.",
      lead: "Verbalis est un prototype open source de surveillance routière pour le Mali : l'IA repère les infractions en vidéo, lit la plaque (LAPI / ALPR) et prépare le dossier. Aucune sanction n'est automatique.",
      ctaInstall: "Installer la démo",
      ctaCode: "Voir le code",
      steps: [
        {
          zone: "feu",
          sign: "feu",
          title: "Il passe au rouge.",
          text: "Verbalis lit la couleur du feu et surveille la ligne d'arrêt. Motos, vélos, voitures, bus et camions sont suivis un par un.",
          place: "lg:mr-auto",
        },
        {
          zone: "sens",
          sign: "sens",
          title: "Il roule à l'envers.",
          text: "Le sens autorisé se trace une fois. Un véhicule qui franchit la ligne dans l'autre sens est signalé, une seule fois.",
          place: "lg:ml-auto",
        },
        {
          zone: "casque",
          sign: "casque",
          title: "Un casque, une tête nue.",
          text: "Chaque moto est suivie, puis l'IA regarde qui est dessus. Casque\u00a0: rien à signaler. Tête nue\u00a0: un dossier s'ouvre.",
          place: "lg:ml-auto",
        },
        {
          zone: "plaque",
          sign: "plaque",
          title: "La plaque est lue.",
          text: "Elle est repérée, recadrée, puis lue lettre par lettre par OCR. Si l'IA se trompe, l'agent corrige.",
          place: "lg:mr-auto",
        },
      ],
      plateSrOnly: "Plaque lue : AB 412 CD",
      hudFrame: "Image",
      hudAdvisory: "IA : indicatif, validation humaine requise",
      hudDemo: "Reconstitution 3D, données fictives",
      overlay: {
        helmetOk: "MOTO CASQUE",
        redLight: "FEU ROUGE",
        stopLineRed: "LIGNE D'EFFET (ROUGE)",
        stopLine: "LIGNE D'EFFET",
        lightRed: "FEU ROUGE 0.99",
        light: "FEU",
        wrongWay: "SENS INTERDIT",
        allowedDirection: "SENS AUTORISÉ",
        noHelmet: "MOTO SANS CASQUE",
        plate: "PLAQUE",
        vehicles: { moto: "moto", voiture: "voiture", bus: "bus" },
      },
    },
    caseFile: {
      imageAlt: "Capture annotée par l'IA : une moto vue de l'arrière, un conducteur sans casque encadré en rouge, la plaque AB 412 CD encadrée en jaune",
      caption: "Vraie sortie de l'IA sur une vidéo de synthèse. Casque absent, score 0,99.",
      heading: "À vous de décider.",
      lead: "L'IA s'arrête ici. Elle n'a envoyé aucune amende et n'en enverra jamais seule.",
      validate: "Valider",
      reject: "Rejeter",
      escalate: "Demander un second avis",
      rejectQuestion: "Pourquoi le rejeter ? Le motif est obligatoire.",
      reasons: ["Casque présent (faux positif IA)", "Qualité d'image insuffisante", "Plaque illisible ou masquée"],
      cancel: "Annuler",
      reviewAgain: "Revoir ce dossier",
      outcomes: {
        VALIDATED: {
          stamp: "Validé",
          color: "#145c42",
          title: "L'avis de contravention est prêt.",
          text: "Un PDF d'une page, avec les photos, verrouillé avec les preuves et envoyé au propriétaire du véhicule. Les preuves sont gardées 90 jours.",
        },
        REJECTED: {
          stamp: "Rejeté",
          color: "#c9281e",
          title: "Le dossier est classé.",
          text: "Aucun avis ne part. Les preuves sont supprimées après 7 jours\u00a0; votre motif reste dans le journal.",
        },
        ESCALATED: {
          stamp: "Second avis",
          color: "#1a2224",
          title: "Un superviseur va trancher.",
          text: "Il faut une autre personne\u00a0: si le même compte essaie de confirmer sa propre décision, l'application refuse.",
        },
      },
    },
    journal: {
      heading: "Changez un mot, la chaîne casse.",
      paragraphs: [
        "Chaque geste est écrit dans un journal. Chaque ligne porte l'empreinte SHA-256 de la précédente\u00a0: on ne peut pas en modifier une sans que cela se voie.",
        "Essayez\u00a0: réécrivez un motif. Le calcul est le vrai, fait ici dans votre navigateur avec la même recette que l'application.",
        "Les images et les vidéos ont aussi leur empreinte, et leur stockage MinIO WORM reste verrouillé pendant toute la durée de conservation.",
      ],
      byActor: "par",
      reasonSrOnly: (seq) => `Motif de l'entrée ${seq}`,
      recorded: "Enregistrée",
      recomputed: "Recalculée",
      intact: (count) => `Chaîne intacte sur ${count} entrées.`,
      tampered: (entry) => `Altération détectée à l'entrée ${entry}.`,
      reset: "Remettre les textes d'origine",
      entries: [
        { seq: 1, ts: "2026-12-23T07:52:41+00:00", actor_username: "worker", actor_role: "SYSTEM", action: "DOSSIER_CREATED", label: "Dossier créé", target_id: CASE_ID, reason: "Casque moto signalé par l'IA" },
        { seq: 2, ts: "2026-12-23T08:14:05+00:00", actor_username: "agent1", actor_role: "AGENT", action: "DOSSIER_VIEWED", label: "Dossier ouvert", target_id: CASE_ID, reason: "Examen de la vidéo" },
        { seq: 3, ts: "2026-12-23T08:16:32+00:00", actor_username: "agent1", actor_role: "AGENT", action: "DOSSIER_VALIDATED", label: "Dossier validé", target_id: CASE_ID, reason: "Absence de casque clairement constatée" },
        { seq: 4, ts: "2026-12-23T08:20:10+00:00", actor_username: "superviseur1", actor_role: "SUPERVISOR", action: "INTEGRITY_VERIFIED", label: "Preuves contrôlées", target_id: CASE_ID, reason: "Contrôle de routine" },
      ],
    },
    product: {
      heading: "Un écran pour voir, vérifier, décider.",
      tablistLabel: "Écrans de l'application",
      screens: [
        {
          id: "file",
          tab: "La file",
          image: "/images/ecran-dossiers.webp",
          focus: "38% 0",
          alt: "File des dossiers\u00a0: vignette, date, lieu, plaque lue, score de l'IA et statut",
          text: "Tout ce que l'IA a signalé, trié par région, infraction, caméra ou score. Rien n'en sort sans une décision.",
        },
        {
          id: "dossier",
          tab: "Le dossier",
          image: "/images/ecran-dossier.webp",
          focus: "36% 0",
          alt: "Un dossier ouvert\u00a0: image annotée de la moto, plaque AB 412 CD et panneau de décision",
          text: "La vidéo se lit image par image, l'image s'agrandit au survol, et la plaque se corrige si l'IA l'a mal lue.",
        },
        {
          id: "territoire",
          tab: "Le territoire",
          image: "/images/ecran-carte.webp",
          focus: "62% 0",
          alt: "Carte du Mali avec les sites de contrôle et leurs caméras",
          text: "Les 19 régions et le district de Bamako, les sites de contrôle, et ce que surveille chaque caméra.",
        },
      ],
    },
    progress: {
      heading: "Trois infractions sur huit, pour l'instant.",
      working: [
        { sign: "casque", name: "Casque moto", text: "Contrôlé sur 4 courtes vidéos de synthèse\u00a0: jour, poussière, nuit, et un conducteur en règle." },
        { sign: "feu", name: "Feu rouge", text: "Après réglage du feu et de la ligne d'arrêt. Essayé sur une seule vidéo de synthèse." },
        { sign: "sens", name: "Sens interdit", text: "Après réglage de la ligne et du sens autorisé. Essayé sur une seule vidéo de synthèse." },
      ],
      comingTitle: "À venir",
      coming: [
        { name: "Ceinture", text: "Contrôle raté\u00a0: désactivée. Pas mieux que le hasard sur une caméra jamais vue." },
        { name: "Téléphone au volant", text: "Désactivé\u00a0: les photos viennent de trop peu de caméras pour un contrôle fiable." },
        { name: "Ligne d'arrêt", text: "Pas encore développée." },
        { name: "Stationnement interdit", text: "Pas encore développé." },
        { name: "Excès de vitesse", text: "Pas encore développé. Une vidéo seule ne suffit pas\u00a0: il faut un instrument homologué." },
      ],
      measuredTitle: "Ce qui a été mesuré",
      measuredLeadBefore: "Sur les 4 vidéos de test du casque\u00a0: ",
      measuredFound: "2 infractions trouvées sur 2",
      measuredLeadMid: ", ",
      measuredFalse: "aucune fausse alerte",
      measuredLeadAnd: ", et ",
      measuredPlate: "1 plaque sur 2",
      measuredLeadAfter: " lue sans erreur.",
      measuredCaveat: "C'est trop peu pour prédire les résultats sur une vraie route. Un usage réel exige l'accord des autorités compétentes et des images prises par les caméras qui serviront vraiment.",
      linkModelCards: "Lire les limites des modèles",
      linkMetrics: "Voir les mesures",
    },
    install: {
      heading: "Chez vous, en quatre commandes.",
      text: "Il faut Docker, Git et environ 10 Go libres. Ce logiciel open source (licence MIT, sans dépendance AGPL) tourne entièrement sur processeur avec ONNX Runtime, Django / PostGIS, Next.js et MinIO — vos vidéos restent sur votre ordinateur.",
      ctaGitHub: "Voir le code sur GitHub",
      commandsAria: "Commandes d'installation",
      copy: "Copier les commandes",
      copied: "Commandes copiées",
      copyError: "Copie impossible, sélectionnez le texte",
    },
    footer: {
      blurb: "Prototype open source de démonstration (licence MIT) : les personnes, les plaques et les véhicules montrés ici sont fictifs, et les images de Bamako sont générées par ordinateur.",
      columns: [
        {
          title: "Le projet",
          links: [
            { label: "Code source" },
            { label: "Guide d'installation", path: "README.md" },
            { label: "Contribuer", path: "CONTRIBUTING.md" },
            { label: "Signaler un problème", href: "issues" },
          ],
        },
        {
          title: "Transparence",
          links: [
            { label: "Modèles et limites", path: "MODEL_CARDS.md" },
            { label: "Sécurité", path: "SECURITY.md" },
            { label: "Éléments de tiers", path: "THIRD_PARTY_NOTICES.md" },
            { label: "Licence MIT", path: "LICENSE" },
          ],
        },
      ],
      switchLabel: "English version",
      copyright: "© 2026 Cheicknè Kanouté",
    },
  },

  en: {
    skipToContent: "Skip to content",
    otherLocale: {
      locale: "fr",
      href: "/",
      short: "FR",
      label: "Français",
      ariaLabel: "View this page in French",
    },
    header: {
      navLabel: "Main navigation",
      links: [
        { href: "#detection", label: "Detection" },
        { href: "#decision", label: "Decision" },
        { href: "#preuves", label: "Evidence" },
        { href: "#etat", label: "Project status" },
      ],
      github: "GitHub",
    },
    story: {
      sectionLabel: "How Verbalis detects a traffic violation",
      heroLine1: "AI flags.",
      heroLine2: "An officer decides.",
      lead: "Verbalis is an open-source AI road-safety prototype for Mali: computer vision flags traffic violations in video, reads the license plate (ALPR), and builds the case file. No fine is ever automatic.",
      ctaInstall: "Install the demo",
      ctaCode: "View source",
      steps: [
        {
          zone: "feu",
          sign: "feu",
          title: "Running a red light.",
          text: "Verbalis reads the signal color and watches the stop line. Motorcycles, bicycles, cars, buses, and trucks are tracked individually.",
          place: "lg:mr-auto",
        },
        {
          zone: "sens",
          sign: "sens",
          title: "Going the wrong way.",
          text: "The allowed direction is calibrated once. Any vehicle crossing the line the wrong way is flagged, and only once.",
          place: "lg:ml-auto",
        },
        {
          zone: "casque",
          sign: "casque",
          title: "One helmet, one bare head.",
          text: "Every motorcycle is tracked, then the AI checks who is riding. Helmet on: nothing flagged. No helmet: a case file opens.",
          place: "lg:ml-auto",
        },
        {
          zone: "plaque",
          sign: "plaque",
          title: "The plate is read.",
          text: "It is detected, cropped, and read character by character via OCR. If the AI makes a mistake, the officer corrects it.",
          place: "lg:mr-auto",
        },
      ],
      plateSrOnly: "License plate read: AB 412 CD",
      hudFrame: "Frame",
      hudAdvisory: "AI: advisory only, human review required",
      hudDemo: "3D reconstruction, fictional data",
      overlay: {
        helmetOk: "HELMET OK",
        redLight: "RED LIGHT",
        stopLineRed: "STOP LINE (RED)",
        stopLine: "STOP LINE",
        lightRed: "RED LIGHT 0.99",
        light: "SIGNAL",
        wrongWay: "WRONG WAY",
        allowedDirection: "ALLOWED DIRECTION",
        noHelmet: "NO HELMET",
        plate: "PLATE",
        vehicles: { moto: "motorcycle", voiture: "car", bus: "bus" },
      },
    },
    caseFile: {
      imageAlt: "AI-annotated frame: a motorcycle seen from behind, a rider without a helmet boxed in red, license plate AB 412 CD boxed in yellow",
      caption: "Real AI output on a synthetic video. No helmet detected, confidence 0.99.",
      heading: "Your call.",
      lead: "The AI stops here. It has not sent any ticket and never will on its own.",
      validate: "Validate",
      reject: "Reject",
      escalate: "Request a second opinion",
      rejectQuestion: "Why reject it? A reason is required.",
      reasons: ["Helmet worn (AI false positive)", "Insufficient image quality", "Unreadable or obscured plate"],
      cancel: "Cancel",
      reviewAgain: "Review this case again",
      outcomes: {
        VALIDATED: {
          stamp: "Validated",
          color: "#145c42",
          title: "The citation notice is ready.",
          text: "A one-page PDF with the photos, locked alongside the evidence and emailed to the vehicle owner. Evidence is retained for 90 days.",
        },
        REJECTED: {
          stamp: "Rejected",
          color: "#c9281e",
          title: "The case is closed.",
          text: "No notice is sent. Evidence media is purged after 7 days; your rejection reason stays in the audit log.",
        },
        ESCALATED: {
          stamp: "Second review",
          color: "#1a2224",
          title: "A supervisor will decide.",
          text: "A different person is required: if the same account tries to confirm its own decision, the API rejects it (HTTP 403).",
        },
      },
    },
    journal: {
      heading: "Change one word, the chain breaks.",
      paragraphs: [
        "Every action is written to an append-only audit log. Each entry carries the SHA-256 hash of the previous one: nothing can be altered without showing immediately.",
        "Try it: edit any reason below. This runs the real hash calculation right in your browser, using the exact same canonical format as the backend.",
        "Images and video clips also carry their own SHA-256 hashes, locked in MinIO WORM storage for the full retention window.",
      ],
      byActor: "by",
      reasonSrOnly: (seq) => `Reason for audit entry ${seq}`,
      recorded: "Recorded",
      recomputed: "Recomputed",
      intact: (count) => `Hash chain intact across ${count} entries.`,
      tampered: (entry) => `Tampering detected at entry ${entry}.`,
      reset: "Restore original entries",
      entries: [
        { seq: 1, ts: "2026-12-23T07:52:41+00:00", actor_username: "worker", actor_role: "SYSTEM", action: "DOSSIER_CREATED", label: "Case created", target_id: CASE_ID, reason: "No motorcycle helmet flagged by AI" },
        { seq: 2, ts: "2026-12-23T08:14:05+00:00", actor_username: "agent1", actor_role: "AGENT", action: "DOSSIER_VIEWED", label: "Case opened", target_id: CASE_ID, reason: "Video evidence review" },
        { seq: 3, ts: "2026-12-23T08:16:32+00:00", actor_username: "agent1", actor_role: "AGENT", action: "DOSSIER_VALIDATED", label: "Case validated", target_id: CASE_ID, reason: "Missing helmet clearly confirmed" },
        { seq: 4, ts: "2026-12-23T08:20:10+00:00", actor_username: "superviseur1", actor_role: "SUPERVISOR", action: "INTEGRITY_VERIFIED", label: "Evidence verified", target_id: CASE_ID, reason: "Routine integrity check" },
      ],
    },
    product: {
      heading: "One interface to inspect, verify, and decide.",
      tablistLabel: "Application screens",
      screens: [
        {
          id: "file",
          tab: "The queue",
          image: "/images/ecran-dossiers.webp",
          focus: "38% 0",
          alt: "Case review queue: thumbnail, date, location, ALPR plate reading, AI confidence score, and status",
          text: "Everything the AI flagged, filterable by region, violation type, camera, or confidence score. Nothing leaves the queue without a human decision.",
        },
        {
          id: "dossier",
          tab: "The case file",
          image: "/images/ecran-dossier.webp",
          focus: "36% 0",
          alt: "Open case file: annotated motorcycle image, license plate AB 412 CD, and officer decision panel",
          text: "Step through video frame by frame, magnify details on hover, and correct the plate reading whenever OCR misses a character.",
        },
        {
          id: "territoire",
          tab: "The map",
          image: "/images/ecran-carte.webp",
          focus: "62% 0",
          alt: "Interactive PostGIS map of Mali showing monitored sites and cameras",
          text: "All 19 regions and the Bamako district, monitoring sites, and what each calibrated camera watches.",
        },
      ],
    },
    progress: {
      heading: "Three violations out of eight, so far.",
      working: [
        { sign: "casque", name: "Motorcycle helmet", text: "Evaluated on 4 short synthetic videos: daylight, Harmattan dust, night, and a compliant rider." },
        { sign: "feu", name: "Red light", text: "Active after calibrating the signal and stop line. Tested on a single synthetic video so far." },
        { sign: "sens", name: "Wrong way", text: "Active after calibrating the line and allowed direction. Tested on a single synthetic video so far." },
      ],
      comingTitle: "Coming next",
      coming: [
        { name: "Seatbelt", text: "Failed unseen-camera evaluation: disabled. No better than chance on a camera it has never seen." },
        { name: "Phone while driving", text: "Disabled: available public datasets came from too few distinct cameras for reliable testing." },
        { name: "Stop-line encroachment", text: "Not built yet." },
        { name: "Illegal parking", text: "Not built yet." },
        { name: "Speeding", text: "Not built yet. Video alone is not legally sufficient: a certified speed instrument is required." },
      ],
      measuredTitle: "What has been measured",
      measuredLeadBefore: "Across the 4 helmet test videos: ",
      measuredFound: "2 out of 2 violations detected",
      measuredLeadMid: ", ",
      measuredFalse: "zero false alerts",
      measuredLeadAnd: ", and ",
      measuredPlate: "1 out of 2 plates",
      measuredLeadAfter: " read without error.",
      measuredCaveat: "That sample is far too small to predict real-road performance. Real deployment requires authority approval and training data captured on the actual cameras.",
      linkModelCards: "Read model limits",
      linkMetrics: "View raw metrics",
    },
    install: {
      heading: "Self-hosted, in four commands.",
      text: "Requires Docker, Git, and about 10 GB of free space. This open-source MIT stack (zero AGPL dependencies) runs entirely on CPU with ONNX Runtime, Django / PostGIS, Next.js, and MinIO — your videos never leave your machine.",
      ctaGitHub: "View source on GitHub",
      commandsAria: "Installation commands",
      copy: "Copy commands",
      copied: "Commands copied",
      copyError: "Copy failed, select the text manually",
    },
    footer: {
      blurb: "Open-source demonstration prototype (MIT License): all people, license plates, and vehicles shown here are fictional, and the Bamako street scenes are computer-generated.",
      columns: [
        {
          title: "Project",
          links: [
            { label: "Source code" },
            { label: "Installation guide", path: "README.en.md" },
            { label: "Contributing", path: "CONTRIBUTING.md" },
            { label: "Report an issue", href: "issues" },
          ],
        },
        {
          title: "Transparency",
          links: [
            { label: "Models & limits", path: "MODEL_CARDS.md" },
            { label: "Security policy", path: "SECURITY.md" },
            { label: "Third-party notices", path: "THIRD_PARTY_NOTICES.md" },
            { label: "MIT License", path: "LICENSE" },
          ],
        },
      ],
      switchLabel: "Version française",
      copyright: "© 2026 Cheicknè Kanouté",
    },
  },
};
