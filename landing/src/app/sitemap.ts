import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

const LAST_MODIFIED = "2027-01-01";

export default function sitemap(): MetadataRoute.Sitemap {
  const alternates = {
    languages: {
      fr: SITE_URL,
      en: `${SITE_URL}/en`,
    },
  };

  return [
    {
      url: SITE_URL,
      lastModified: LAST_MODIFIED,
      changeFrequency: "monthly",
      priority: 1,
      alternates,
    },
    {
      url: `${SITE_URL}/en`,
      lastModified: LAST_MODIFIED,
      changeFrequency: "monthly",
      priority: 0.9,
      alternates,
    },
  ];
}
