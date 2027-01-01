import type { Metadata, Viewport } from "next";
import type { Locale } from "@/lib/i18n";
import { REPOSITORY, SITE_URL } from "@/lib/site";

const AUTHOR = { name: "Cheicknè Kanouté", url: "https://github.com/ckan-cheick" };

const META: Record<
  Locale,
  {
    title: string;
    description: string;
    ogLocale: string;
    alternateLocale: string[];
    canonical: string;
    keywords: string[];
    ogAlt: string;
  }
> = {
  fr: {
    title: "Verbalis — Surveillance routière IA open source (Mali)",
    description:
      "Surveillance routière IA open source (Mali) : détection casque, feu rouge, sens interdit et lecture de plaques (LAPI/ALPR) sur CPU. Un agent décide toujours.",
    ogLocale: "fr_ML",
    alternateLocale: ["fr_FR", "en_US"],
    canonical: "/fr",
    keywords: [
      "Verbalis",
      "surveillance routière IA",
      "sécurité routière Mali",
      "open source",
      "détection infractions routières",
      "vidéoverbalisation assistée",
      "lecture automatique plaque immatriculation",
      "LAPI",
      "ALPR",
      "ANPR",
      "détection casque moto",
      "feu rouge",
      "sens interdit",
      "ONNX Runtime CPU",
      "YOLOX",
      "ByteTrack",
      "validation humaine",
      "human-in-the-loop",
      "MinIO WORM",
      "Django PostGIS",
      "Next.js",
      "civic tech",
    ],
    ogAlt: "Une avenue de Bamako en 3D, avec des véhicules encadrés par l'IA, et la phrase « L'IA signale. L'agent décide. »",
  },
  en: {
    title: "Verbalis — Open-Source AI Traffic Violation Detection & ALPR",
    description:
      "Open-source AI road-safety prototype for Mali: CPU-only ONNX helmet, red-light & wrong-way detection, ALPR plate reading, WORM evidence, mandatory human review.",
    ogLocale: "en_US",
    alternateLocale: ["fr_ML", "fr_FR"],
    canonical: "/",
    keywords: [
      "Verbalis",
      "open source traffic violation detection",
      "ALPR",
      "ANPR",
      "automatic license plate recognition",
      "motorcycle helmet detection",
      "red light violation detection",
      "wrong way detection",
      "ONNX Runtime CPU",
      "no AGPL computer vision",
      "YOLOX",
      "ByteTrack",
      "human-in-the-loop",
      "road safety Mali",
      "smart city",
      "civic tech",
      "self-hosted Docker",
      "Django PostGIS",
      "Next.js",
      "MinIO Object Lock WORM",
    ],
    ogAlt: "A 3D Bamako avenue with AI-detected vehicles and the headline: AI flags. An officer decides.",
  },
};

export const VIEWPORT: Viewport = { themeColor: "#145c42" };

export function getMetadata(locale: Locale): Metadata {
  const m = META[locale];
  return {
    metadataBase: new URL(SITE_URL),
    title: m.title,
    description: m.description,
    keywords: m.keywords,
    authors: [AUTHOR],
    creator: AUTHOR.name,
    publisher: AUTHOR.name,
    category: "technology",
    alternates: {
      canonical: m.canonical,
      languages: {
        en: "/",
        fr: "/fr",
        "x-default": "/",
      },
    },
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        "max-image-preview": "large",
        "max-snippet": -1,
      },
    },
    openGraph: {
      url: m.canonical,
      title: m.title,
      description: m.description,
      type: "website",
      locale: m.ogLocale,
      alternateLocale: m.alternateLocale,
      siteName: "Verbalis",
      images: [
        {
          url: "/images/og-verbalis.jpg",
          width: 1200,
          height: 630,
          alt: m.ogAlt,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: m.title,
      description: m.description,
      images: ["/images/og-verbalis.jpg"],
    },
  };
}

export function getStructuredData(locale: Locale) {
  const m = META[locale];
  const pageUrl = locale === "fr" ? `${SITE_URL}/fr` : SITE_URL;
  const isEn = locale === "en";

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        name: "Verbalis",
        url: SITE_URL,
        inLanguage: ["en", "fr"],
        description: m.description,
        publisher: { "@id": `${SITE_URL}/#author` },
      },
      {
        "@type": "Person",
        "@id": `${SITE_URL}/#author`,
        name: AUTHOR.name,
        url: AUTHOR.url,
      },
      {
        "@type": ["SoftwareApplication", "SoftwareSourceCode"],
        "@id": `${SITE_URL}/#software`,
        name: "Verbalis",
        url: pageUrl,
        description: m.description,
        inLanguage: locale,
        codeRepository: REPOSITORY,
        license: "https://opensource.org/licenses/MIT",
        isAccessibleForFree: true,
        applicationCategory: "GovernmentApplication",
        operatingSystem: "Linux, macOS, Windows (Docker Compose, CPU-only)",
        programmingLanguage: ["Python", "TypeScript"],
        runtimePlatform: "Docker, ONNX Runtime CPU, Django 5, PostGIS, Next.js 15, MinIO",
        image: `${SITE_URL}/images/og-verbalis.jpg`,
        screenshot: `${SITE_URL}/images/ecran-dossier.webp`,
        author: { "@id": `${SITE_URL}/#author` },
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "EUR",
        },
        featureList: isEn
          ? [
              "CPU-only computer vision via ONNX Runtime (YOLOX-S, ByteTrack, ConvNeXt-Tiny, YOLOv9-T, RapidOCR)",
              "Permissive open-source licenses only (MIT / Apache 2.0 / CC-BY-4.0, zero AGPL-3.0)",
              "Motorcycle helmet, red-light running, and wrong-way violation detection",
              "Automatic License Plate Recognition (ALPR / ANPR)",
              "Mandatory human-in-the-loop officer review and four-eyes supervision",
              "Tamper-evident SHA-256 hash-chained audit log and MinIO S3 Object Lock (WORM)",
              "Self-hosted Docker Compose deployment with Argon2 and TOTP 2FA",
            ]
          : [
              "Vision par ordinateur sur CPU uniquement via ONNX Runtime (YOLOX-S, ByteTrack, ConvNeXt-Tiny, YOLOv9-T, RapidOCR)",
              "Licences open source permissives uniquement (MIT / Apache 2.0 / CC-BY-4.0, aucune dépendance AGPL-3.0)",
              "Détection d'infractions : absence de casque moto, feu rouge et sens interdit",
              "Lecture automatique de plaques d'immatriculation (LAPI / ALPR)",
              "Validation humaine obligatoire (human-in-the-loop) et supervision 4 yeux",
              "Journal d'audit chaîné SHA-256 et preuves verrouillées MinIO S3 Object Lock (WORM)",
              "Déploiement auto-hébergé Docker Compose avec Argon2 et double authentification 2FA TOTP",
            ],
      },
    ],
  };
}
