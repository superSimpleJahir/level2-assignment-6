import { z } from "zod";
import { uuidParams } from "../../utils/validation";

const search = z.object({
  params: uuidParams("orgId"),
  query: z.object({
    q: z.string("q (search text) is required").trim().min(1, "q (search text) is required").max(100),
    type: z.enum(["all", "projects", "tasks"]).default("all"),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .default(10)
      .transform((v) => Math.min(v, 50)),
  }),
});

export const SearchValidation = { search };

export type SearchQuery = z.infer<typeof search>["query"];
