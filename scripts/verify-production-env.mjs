const required = [
  ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
];

const production = process.env.NODE_ENV === "production" || process.env.AI_GURU_PRODUCTION === "1";
if (!production) process.exit(0);

const hasPair = (names) => names.length === 1
  ? Boolean(process.env[names[0]])
  : Boolean((process.env[names[0]] || process.env.KV_REST_API_URL) && (process.env[names[1]] || process.env.KV_REST_API_TOKEN));

const missing = required.filter((names) => !hasPair(names)).map((names) => names.join(" + "));
if (missing.length) {
  console.error("AI Guru production configuration check failed.");
  console.error("Missing: " + missing.join(", "));
  console.error("Set the central Upstash/KV credentials before building for production.");
  process.exit(1);
}
console.log("AI Guru production configuration check passed.");
