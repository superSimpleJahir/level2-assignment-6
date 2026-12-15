// Generates docs/SprintDesk.postman_collection.json and docs/SprintDesk.postman_environment.json from the
// same endpoint registry as the OpenAPI spec (src/docs/endpoints.ts).
//
//   npm run docs:postman
//
// Folders follow the API modules; destructive requests are collected in a final "Cleanup" folder, so the
// whole collection can be run top to bottom with the Postman Collection Runner against freshly seeded data.
// Each request's test script checks the status code and saves the ids later requests need.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ENDPOINTS, type EndpointDoc, TAGS, type TokenVar } from "../src/docs/endpoints";
import examples from "../src/docs/examples.json";
import { getOpenApiSpec } from "../src/docs/openapi";

type RecordedExample = { status: number; body: unknown };
const recorded = examples as Record<string, RecordedExample>;

const DOCS_DIR = join(import.meta.dirname, "..", "docs");
const API_PREFIX = "/api/v1";
const CLEANUP = "Cleanup";

const tokenFor = (doc: EndpointDoc): TokenVar | "none" => {
  if (doc.postman?.token) return doc.postman.token;
  if (doc.access === "public") return "none";
  if (doc.access === "any") return "managerToken";
  if (doc.access.includes("MANAGER")) return "managerToken";
  if (doc.access.includes("MEMBER")) return "memberToken";
  return "adminToken";
};

const accessText = (doc: EndpointDoc) => {
  const who =
    doc.access === "public" ? "Public" : doc.access === "any" ? "Any logged-in user" : doc.access.join(", ");
  return doc.ownership ? `${who} · ${doc.ownership}` : who;
};

// "/projects/:projectId/tasks" → ["api", "v1", "projects", "{{projectId}}", "tasks"]
const urlFor = (doc: EndpointDoc) => {
  const vars = doc.postman?.vars ?? {};
  const full = doc.path === "/" ? "/" : `${API_PREFIX}${doc.path}`;
  const path = full
    .split("/")
    .filter(Boolean)
    .map((seg) => (seg.startsWith(":") ? `{{${vars[seg.slice(1)] ?? seg.slice(1)}}}` : seg));

  const values = doc.postman?.query ?? doc.query ?? {};
  const querySchema = doc.schema?.shape.query as { shape?: Record<string, unknown> } | undefined;
  const allKeys = [...new Set([...Object.keys(values), ...Object.keys(querySchema?.shape ?? {})])];
  const query = allKeys.map((key) => ({
    key,
    value: values[key] ?? "",
    ...(values[key] === undefined ? { disabled: true } : {}),
  }));
  const qs = query
    .filter((q) => !q.disabled)
    .map((q) => `${q.key}=${q.value}`)
    .join("&");

  return {
    raw: `{{baseUrl}}/${path.join("/")}${qs ? `?${qs}` : ""}`,
    host: ["{{baseUrl}}"],
    path,
    ...(query.length ? { query } : {}),
  };
};

const bodyFor = (doc: EndpointDoc) => {
  if (doc.multipart) {
    return {
      mode: "formdata",
      formdata: [{ key: doc.multipart.field, type: "file", src: [], description: doc.multipart.description }],
    };
  }
  const raw = doc.postman?.rawBody ?? (doc.body ? JSON.stringify(doc.body, null, 2) : undefined);
  return raw ? { mode: "raw", raw, options: { raw: { language: "json" } } } : undefined;
};

const testScript = (doc: EndpointDoc) => {
  const expected = doc.postman?.expect ?? [doc.status ?? 200];
  const lines = [
    expected.length === 1
      ? `pm.test("Status is ${expected[0]}", () => pm.response.to.have.status(${expected[0]}));`
      : `pm.test("Status is one of ${expected.join(", ")}", () => pm.expect(pm.response.code).to.be.oneOf([${expected.join(", ")}]));`,
  ];
  const saves = Object.entries(doc.postman?.saves ?? {});
  if (saves.length) {
    lines.push(
      "let res = {};",
      "try { res = pm.response.json(); } catch (e) {}",
      "const pick = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);",
      "if (res.success) {",
      ...saves.map(([variable, path]) => `  pm.environment.set("${variable}", pick(res, "${path}"));`),
      "}",
    );
  }
  return lines;
};

const itemFor = (doc: EndpointDoc) => {
  const token = tokenFor(doc);
  const body = bodyFor(doc);
  const header = [
    ...(body?.mode === "raw" ? [{ key: "Content-Type", value: "application/json" }] : []),
    ...(doc.path === "/payments/webhook"
      ? [{ key: "stripe-signature", value: "t=0,v1=not-a-real-signature" }]
      : []),
  ];
  const request = {
    method: doc.method,
    header,
    auth:
      token === "none"
        ? { type: "noauth" }
        : { type: "bearer", bearer: [{ key: "token", value: `{{${token}}}`, type: "string" }] },
    ...(body ? { body } : {}),
    url: urlFor(doc),
    description: [`**Access:** ${accessText(doc)}`, doc.description].filter(Boolean).join("\n\n"),
  };

  const example = recorded[`${doc.method} ${doc.path}`];
  const status = doc.status ?? 200;
  const response =
    example && example.status === status
      ? [
          {
            name: `${status} example`,
            originalRequest: request,
            status: statusText(status),
            code: status,
            _postman_previewlanguage: "json",
            header: [{ key: "Content-Type", value: "application/json" }],
            body: JSON.stringify(example.body, null, 2),
          },
        ]
      : [];

  const event = [
    ...(doc.postman?.prerequest?.length
      ? [{ listen: "prerequest", script: { type: "text/javascript", exec: doc.postman.prerequest } }]
      : []),
    { listen: "test", script: { type: "text/javascript", exec: testScript(doc) } },
  ];

  return { name: doc.postman?.name ?? doc.summary, event, request, response };
};

const statusText = (code: number) =>
  ({ 200: "OK", 201: "Created", 302: "Found", 400: "Bad Request", 403: "Forbidden" })[code] ?? "OK";

const folders = new Map<string, ReturnType<typeof itemFor>[]>();
for (const tag of TAGS) folders.set(tag.name, []);
folders.set(CLEANUP, []);
for (const doc of ENDPOINTS) folders.get(doc.postman?.folder ?? doc.tag)?.push(itemFor(doc));

const tagDescriptions = new Map<string, string>(TAGS.map((t) => [t.name, t.description]));
tagDescriptions.set(CLEANUP, "Destructive requests (complete, delete, remove, logout). Run them last.");

const spec = getOpenApiSpec();
const LIVE_URL = "https://sprintdesk-api.vercel.app";

const collection = {
  info: {
    name: "SprintDesk API",
    description: [
      spec.info.description,
      "",
      `**How to run:** select the *SprintDesk Live* environment (${LIVE_URL}) or *SprintDesk Local*, then run the`,
      "collection top to bottom (Collection Runner). The three *Login* requests save `adminToken`,",
      "`managerToken` and `memberToken`; later requests save the ids they create (`orgId`, `projectId`, …).",
      "Start from freshly seeded data (`npm run db:seed`). Generated by `npm run docs:postman`.",
      "",
      `**Swagger UI:** ${LIVE_URL}/api/v1/docs`,
    ].join("\n"),
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  auth: { type: "bearer", bearer: [{ key: "token", value: "{{managerToken}}", type: "string" }] },
  item: [...folders.entries()]
    .filter(([, items]) => items.length)
    .map(([name, item]) => ({ name, description: tagDescriptions.get(name), item })),
};

const json = JSON.stringify(collection, null, 2);
// Every variable a request uses or a test script saves.
const used = [...json.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] as string);
const saved = ENDPOINTS.flatMap((doc) => Object.keys(doc.postman?.saves ?? {}));
const variables = [...new Set(["baseUrl", ...used, ...saved])];
const secret = (v: string) => /token/i.test(v);
const environment = (name: string, baseUrl: string) => ({
  name,
  values: variables.map((key) => ({
    key,
    value: key === "baseUrl" ? baseUrl : "",
    type: secret(key) ? "secret" : "default",
    enabled: true,
  })),
  _postman_variable_scope: "environment",
});

writeFileSync(join(DOCS_DIR, "SprintDesk.postman_collection.json"), `${json}\n`);
for (const [file, env] of [
  ["SprintDesk.postman_environment.json", environment("SprintDesk Local", "http://localhost:5000")],
  ["SprintDesk-Live.postman_environment.json", environment("SprintDesk Live", LIVE_URL)],
] as const) {
  writeFileSync(join(DOCS_DIR, file), `${JSON.stringify(env, null, 2)}\n`);
}

const count = collection.item.reduce((n, f) => n + f.item.length, 0);
console.info(
  `✅ Postman collection: ${count} requests in ${collection.item.length} folders, ${variables.length} environment variables`,
);
