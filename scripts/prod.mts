// `--prod` on the read-only scripts (npm run dashboard:prod, npm run metrics -- --prod): read the production
// database, PROD_MONGODB_URI in .env (and PROD_MONGODB_DB if its name differs), instead of MONGODB_URI. So
// MONGODB_URI can stay the local database, and nothing reads production unless asked.
export function useProdIfAsked(): boolean {
  if (!process.argv.includes("--prod")) return false;
  const uri = process.env.PROD_MONGODB_URI;
  if (!uri) {
    console.error("--prod reads PROD_MONGODB_URI, which isn't set: add it to .env.");
    process.exit(1);
  }
  process.env.MONGODB_URI = uri;
  if (process.env.PROD_MONGODB_DB) process.env.MONGODB_DB = process.env.PROD_MONGODB_DB;
  return true;
}
