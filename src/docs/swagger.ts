import { type RequestHandler, Router } from "express";
import { getOpenApiSpec } from "./openapi";

// Swagger UI loads from a CDN and the page is a few lines of HTML: nothing is served from node_modules,
// so it works the same in the serverless bundle as locally.
const SWAGGER_UI = "https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14";

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>SprintDesk API · Swagger UI</title>
  <link rel="stylesheet" href="${SWAGGER_UI}/swagger-ui.css" />
  <style>body { margin: 0; } .swagger-ui .topbar { display: none; }</style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="${SWAGGER_UI}/swagger-ui-bundle.js" crossorigin="anonymous"></script>
  <script src="/api/v1/docs/init.js"></script>
</body>
</html>`;

const init = `window.ui = SwaggerUIBundle({
  url: "/api/v1/docs/openapi.json",
  dom_id: "#swagger-ui",
  deepLinking: true,
  persistAuthorization: true,
  displayRequestDuration: true,
  docExpansion: "list",
  filter: true,
  tryItOutEnabled: true,
});`;

// helmet's default CSP only allows same-origin scripts; this page also needs the CDN.
const csp = [
  "default-src 'self'",
  "script-src 'self' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
  "img-src 'self' data: https://cdn.jsdelivr.net",
  "connect-src 'self'",
  "font-src 'self' data: https://cdn.jsdelivr.net",
].join("; ");

const page: RequestHandler = (_req, res) => {
  res.setHeader("Content-Security-Policy", csp);
  res.type("html").send(html);
};

const router = Router();

router.get("/", page);
router.get("/init.js", (_req, res) => {
  res.type("application/javascript").send(init);
});
router.get("/openapi.json", (_req, res) => {
  res.json(getOpenApiSpec());
});

export const DocsRoutes = router;
