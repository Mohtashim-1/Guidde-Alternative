// Server-only configuration. Defaults match the local docker-compose setup.

export const env = {
  databaseUrl: process.env.DATABASE_URL || "postgres://guides:guides@localhost:5442/guides",
  appUrl: (process.env.APP_URL || "http://localhost:3100").replace(/\/$/, ""),
  aiUrl: (process.env.AI_URL || "http://localhost:8100").replace(/\/$/, ""),
  ttsUrl: (process.env.TTS_URL || "http://localhost:8200").replace(/\/$/, ""),
  serviceApiKey: process.env.SERVICE_API_KEY || "",
  s3: {
    endpoint: process.env.S3_ENDPOINT || "http://localhost:9100",
    // Endpoint the *browser* can reach, used for presigned URLs (differs inside Docker).
    publicEndpoint: process.env.S3_PUBLIC_ENDPOINT || process.env.S3_ENDPOINT || "http://localhost:9100",
    region: process.env.S3_REGION || "auto",
    bucket: process.env.S3_BUCKET || "guides",
    accessKeyId: process.env.S3_ACCESS_KEY_ID || "devaccesskey",
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || "devsecretkey",
    forcePathStyle: (process.env.S3_FORCE_PATH_STYLE || "true") === "true",
  },
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  },
  pdfFontPath: process.env.PDF_FONT_PATH || "",
};

export const googleEnabled = () => !!(env.google.clientId && env.google.clientSecret);
export const secureCookies = () => env.appUrl.startsWith("https://");
