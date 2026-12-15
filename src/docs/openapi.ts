import { z } from "zod";
import { ENDPOINTS, type EndpointDoc, TAGS } from "./endpoints";
import examples from "./examples.json";

// Builds the OpenAPI 3.0 document served at /api/v1/docs/openapi.json (Swagger UI at /api/v1/docs).
// Request schemas are generated from the Zod validation schemas; response examples are real responses
// recorded by `npm run test:e2e -- --record` (see scripts/e2e.ts).

type JsonSchema = Record<string, unknown>;
type RecordedExample = { status: number; body: unknown };

const recorded = examples as Record<string, RecordedExample>;
const API_PREFIX = "/api/v1";

const ERROR_RESPONSES: Record<number, { name: string; description: string; message: string }> = {
  400: {
    name: "BadRequest",
    description: "Validation failed or the request breaks a rule",
    message: "Validation failed",
  },
  401: {
    name: "Unauthorized",
    description: "Missing, invalid or expired access token",
    message: "Access token expired",
  },
  403: {
    name: "Forbidden",
    description: "Wrong role, not your resource, or a plan limit",
    message: "You do not have permission to perform this action",
  },
  404: { name: "NotFound", description: "Not found, or soft-deleted", message: "Task not found" },
  409: { name: "Conflict", description: "Conflicts with the current state", message: "Project is archived" },
  410: { name: "Gone", description: "Expired", message: "This invitation has expired" },
  429: {
    name: "TooManyRequests",
    description: "Rate limit hit",
    message: "Too many requests, please try again later",
  },
  502: {
    name: "BadGateway",
    description: "An external service (Stripe, Cloudinary) failed",
    message: "Could not start the Stripe checkout, please try again",
  },
  503: {
    name: "ServiceUnavailable",
    description: "The integration is not configured on this server",
    message: "Payments are not configured on this server",
  },
};

const DATE_KEY = /(date|from|to|before|after)$/i;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

// Zod's output is correct but noisy for docs: drop the long UUID regex and the "max safe integer" bounds,
// and describe coerced dates (which Zod can only render as "any") as dates.
const tidy = (schema: unknown, key = ""): unknown => {
  if (Array.isArray(schema)) return schema.map((s) => tidy(s));
  if (!schema || typeof schema !== "object") return schema;
  const out: JsonSchema = {};
  for (const [k, v] of Object.entries(schema as JsonSchema)) {
    if (k === "pattern" && (schema as JsonSchema).format === "uuid") continue;
    if (k === "maximum" && v === MAX_SAFE) continue;
    if (k === "properties" && v && typeof v === "object") {
      out[k] = Object.fromEntries(Object.entries(v as JsonSchema).map(([p, s]) => [p, tidy(s, p)]));
      continue;
    }
    out[k] = tidy(v);
  }
  const isEmpty = Object.keys(out).filter((k) => k !== "default").length === 0;
  if (isEmpty && DATE_KEY.test(key))
    Object.assign(out, { type: "string", format: "date", example: "2026-12-31" });
  if (key === "email" && out.type === "string") out.format = "email";
  return out;
};

const toJsonSchema = (schema: z.ZodType): JsonSchema =>
  tidy(z.toJSONSchema(schema, { io: "input", unrepresentable: "any", target: "openapi-3.0" })) as JsonSchema;

const part = (doc: EndpointDoc, name: "params" | "query" | "body"): z.ZodType | undefined =>
  doc.schema?.shape[name] as z.ZodType | undefined;

const openApiPath = (doc: EndpointDoc) =>
  (doc.path === "/" ? "/" : `${API_PREFIX}${doc.path}`).replace(/:(\w+)/g, "{$1}");

const pathParams = (doc: EndpointDoc) => [...doc.path.matchAll(/:(\w+)/g)].map((m) => m[1] as string);

const accessText = (doc: EndpointDoc) => {
  const who =
    doc.access === "public"
      ? "Public (no token)"
      : doc.access === "any"
        ? "Any logged-in user"
        : doc.access.join(", ");
  return doc.ownership ? `${who} · ${doc.ownership}` : who;
};

const errorStatuses = (doc: EndpointDoc) => {
  const codes = new Set(doc.errors ?? []);
  const hasInput = !!doc.schema || pathParams(doc).length > 0;
  if (hasInput) codes.add(400);
  if (doc.access !== "public") codes.add(401);
  if (Array.isArray(doc.access) || doc.ownership) codes.add(403);
  if (pathParams(doc).length) codes.add(404);
  return [...codes].filter((c) => ERROR_RESPONSES[c]).sort();
};

const parameters = (doc: EndpointDoc) => {
  const params: JsonSchema[] = pathParams(doc).map((name) => ({
    name,
    in: "path",
    required: true,
    schema: { type: "string", format: "uuid" },
  }));
  const query = part(doc, "query");
  if (query) {
    const json = toJsonSchema(query);
    const required = (json.required as string[] | undefined) ?? [];
    for (const [name, schema] of Object.entries((json.properties ?? {}) as Record<string, JsonSchema>)) {
      params.push({
        name,
        in: "query",
        required: required.includes(name),
        schema,
        ...(doc.query?.[name] !== undefined ? { example: doc.query[name] } : {}),
      });
    }
  }
  if (doc.path === "/payments/webhook") {
    params.push({
      name: "stripe-signature",
      in: "header",
      required: true,
      description: "Set by Stripe: t=<timestamp>,v1=<HMAC-SHA256 of the raw body>",
      schema: { type: "string" },
    });
  }
  return params;
};

const requestBody = (doc: EndpointDoc) => {
  if (doc.multipart) {
    return {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            properties: {
              [doc.multipart.field]: {
                type: "string",
                format: "binary",
                description: doc.multipart.description,
              },
            },
            required: [doc.multipart.field],
          },
        },
      },
    };
  }
  const body = part(doc, "body");
  if (!body && !doc.body) return undefined;
  return {
    required: body ? !body.safeParse(undefined).success : true,
    content: {
      "application/json": {
        schema: body ? toJsonSchema(body) : { type: "object" },
        ...(doc.body ? { example: doc.body } : {}),
      },
    },
  };
};

const successResponse = (doc: EndpointDoc) => {
  const status = doc.status ?? 200;
  const example = recorded[`${doc.method} ${doc.path}`];
  if (status === 302) return { description: "Redirect to Google's consent screen" };
  return {
    description: "Success",
    content: {
      "application/json": {
        schema: { $ref: "#/components/schemas/SuccessResponse" },
        ...(example && example.status === status ? { example: example.body } : {}),
      },
    },
  };
};

const operation = (doc: EndpointDoc) => {
  const status = doc.status ?? 200;
  const responses: Record<string, unknown> = { [status]: successResponse(doc) };
  for (const code of errorStatuses(doc)) {
    responses[code] = { $ref: `#/components/responses/${ERROR_RESPONSES[code]?.name}` };
  }
  const body = requestBody(doc);
  return {
    tags: [doc.tag],
    summary: doc.summary,
    description: [`**Access:** ${accessText(doc)}`, doc.description, ...(doc.notes ?? [])]
      .filter(Boolean)
      .join("\n\n"),
    operationId: `${doc.method.toLowerCase()}${openApiPath(doc).replace(/[^A-Za-z0-9]+(\w)?/g, (_, c: string) => (c ?? "").toUpperCase())}`,
    ...(doc.access === "public" ? { security: [] } : {}),
    parameters: parameters(doc),
    ...(body ? { requestBody: body } : {}),
    responses,
  };
};

const errorExample = (status: number, message: string) => ({
  success: false,
  message,
  errors: [
    {
      field: status === 400 ? "body.email" : "",
      message: status === 400 ? "Invalid email address" : message,
    },
  ],
});

export const buildOpenApiSpec = () => {
  const paths: Record<string, Record<string, unknown>> = {};
  const firstNames = new Map<string, string>();
  for (const doc of ENDPOINTS) {
    // "403: ..." entries are Postman demos of a refusal, not separate operations.
    if (doc.status === 403) continue;
    const path = openApiPath(doc);
    const method = doc.method.toLowerCase();
    paths[path] ??= {};
    const existing = paths[path][method] as
      | { requestBody?: { content: Record<string, JsonSchema> } }
      | undefined;
    if (!existing) {
      paths[path][method] = operation(doc);
      firstNames.set(`${method} ${path}`, doc.postman?.name ?? doc.summary);
      continue;
    }
    // Same route again (login as each role, each status transition): add its body as another named example.
    const json = existing.requestBody?.content["application/json"];
    if (json && doc.body) {
      const named = (json.examples as Record<string, unknown> | undefined) ?? {
        default: { summary: firstNames.get(`${method} ${path}`) ?? "Example", value: json.example },
      };
      delete json.example;
      named[`example${Object.keys(named).length + 1}`] = {
        summary: doc.postman?.name ?? doc.summary,
        value: doc.body,
      };
      json.examples = named;
    }
  }

  return {
    openapi: "3.0.3",
    info: {
      title: "SprintDesk API",
      version: "1.0.0",
      description: [
        "Multi-tenant project management SaaS backend: organizations, projects, sprints, tasks with a status",
        "state machine, comments, files, notifications, analytics, Stripe payments and an admin panel.",
        "",
        "**Roles:** ADMIN · MANAGER · MEMBER. Log in with `POST /api/v1/auth/login`, then click **Authorize**",
        "and paste the `accessToken`.",
        "",
        "**Demo accounts:** admin@sprintdesk.com / Admin@12345 · manager1@sprintdesk.com / Manager@123 ·",
        "member1@sprintdesk.com / Member@123",
        "",
        "Every response is `{ success, message, meta?, data }`; errors are",
        "`{ success: false, message, code?, errors: [{ field, message }] }`.",
      ].join("\n"),
    },
    servers: [{ url: "/", description: "This server" }],
    tags: TAGS,
    security: [{ bearerAuth: [] }],
    paths,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description: "The accessToken from login",
        },
      },
      schemas: {
        SuccessResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            message: { type: "string" },
            meta: {
              type: "object",
              description: "Pagination (page, limit, total, totalPages) and/or `cached` on cached endpoints",
              additionalProperties: true,
            },
            data: { nullable: true },
          },
          required: ["success", "message", "data"],
        },
        ErrorResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: false },
            message: { type: "string" },
            code: { type: "string", example: "PLAN_LIMIT_REACHED" },
            errors: {
              type: "array",
              items: {
                type: "object",
                properties: { field: { type: "string" }, message: { type: "string" } },
              },
            },
          },
          required: ["success", "message", "errors"],
        },
      },
      responses: Object.fromEntries(
        Object.entries(ERROR_RESPONSES).map(([status, r]) => [
          r.name,
          {
            description: r.description,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
                example: errorExample(Number(status), r.message),
              },
            },
          },
        ]),
      ),
    },
  };
};

let cached: ReturnType<typeof buildOpenApiSpec> | undefined;
export const getOpenApiSpec = () => {
  cached ??= buildOpenApiSpec();
  return cached;
};
