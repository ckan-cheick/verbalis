import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

const LAST_MODIFIED = "2027-01-01";

export default function sitemap(): MetadataRoute.Sitemap {
  const alternates = {
    languages: {
      en: SITE_URL,
      fr: `${SITE_URL}/fr`,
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
      url: `${SITE_URL}/fr`,
      lastModified: LAST_MODIFIED,
      changeFrequency: "monthly",
      priority: 0.9,
      alternates,
    },
  ];
}
