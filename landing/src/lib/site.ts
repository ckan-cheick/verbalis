/** Public address of the site: shared links and their image use it. */
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://verbalis-system.vercel.app";

export const REPOSITORY = "https://github.com/ckan-cheick/verbalis";
export const file = (path: string) => `${REPOSITORY}/blob/main/${path}`;

export const COMMANDS = [
  "git clone https://github.com/ckan-cheick/verbalis.git",
  "cd verbalis",
  "cp .env.example .env",
  "docker compose up -d --build",
];
