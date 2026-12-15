import { z } from "zod";
import { uuidParams } from "../../utils/validation";

const create = z.object({
  params: uuidParams("projectId"),
  body: z.strictObject({
    name: z
      .string("Label name is required")
      .trim()
      .min(1)
      .max(40, "Label name must be at most 40 characters"),
    color: z
      .string("Color is required")
      .trim()
      .regex(/^#[0-9A-Fa-f]{6}$/, "Color must be a hex value like #3B82F6")
      .transform((c) => c.toUpperCase()),
  }),
});

const list = z.object({ params: uuidParams("projectId") });

const remove = z.object({ params: uuidParams("labelId") });

export const LabelValidation = { create, list, remove };

export type CreateLabelInput = z.infer<typeof create>["body"];
