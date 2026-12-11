/// <reference path="./.sst/platform/config.d.ts" />

/**
 * R6 Match AI Coach – fully serverless on Cloudflare.
 *
 *  Web (StaticSiteV2)  ── parses .rec replays in the browser, renders the 3D replay
 *        │
 *        ▼
 *  Api (Worker) ──► CoachAi (Workers AI)  coaching agent
 *              └──► Reports (R2)          shareable reports
 */
export default $config({
  app(input) {
    return {
      name: "r6-match-ai-coach",
      home: "cloudflare",
      removal: input?.stage === "production" ? "retain" : "remove",
    };
  },
  async run() {
    const ai = new sst.cloudflare.Ai("CoachAi");
    const reports = new sst.cloudflare.Bucket("Reports");
    const limiter = new sst.cloudflare.RateLimit("CoachLimit", {
      namespaceId: 6601,
      limit: 6,
      period: "1 minute",
    });

    const api = new sst.cloudflare.Worker("Api", {
      handler: "packages/api/src/index.ts",
      url: true,
      link: [ai, reports, limiter],
      environment: {
        COACH_MODEL: process.env.COACH_MODEL ?? "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      },
    });

    const web = new sst.cloudflare.StaticSiteV2("Web", {
      path: "packages/web",
      build: {
        command: "npm run build",
        output: "dist",
      },
      notFound: "single-page-application",
      environment: {
        VITE_API_URL: api.url.apply((url) => url ?? ""),
      },
    });

    return {
      api: api.url,
      web: web.url,
    };
  },
});
