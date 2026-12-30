export const REPOSITORY = "https://github.com/ckan-cheick/verbalis";
export const file = (path: string) => `${REPOSITORY}/blob/main/${path}`;

export const COMMANDS = [
  "git clone https://github.com/ckan-cheick/verbalis.git",
  "cd verbalis",
  "cp .env.example .env",
  "docker compose up -d --build",
];
