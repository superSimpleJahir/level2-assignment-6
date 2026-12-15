import { z } from "zod";
import { paginationQuery } from "../../utils/pagination";
import { emailSchema, uuidParams } from "../../utils/validation";

const create = z.object({
  params: uuidParams("orgId"),
  body: z.strictObject({ email: emailSchema }),
});

const listForOrg = z.object({
  params: uuidParams("orgId"),
  query: z.object({
    ...paginationQuery,
    status: z.enum(["PENDING", "ACCEPTED", "REVOKED", "EXPIRED"]).optional(),
  }),
});

const revoke = z.object({ params: uuidParams("invitationId") });

const listMine = z.object({ query: z.object({ ...paginationQuery }) });

const accept = z.object({
  body: z.strictObject({
    token: z.string("Invitation token is required").regex(/^[a-f0-9]{64}$/i, "Invalid invitation token"),
  }),
});

export const InvitationValidation = { create, listForOrg, revoke, listMine, accept };

export type CreateInvitationInput = z.infer<typeof create>["body"];
export type ListOrgInvitationsQuery = z.infer<typeof listForOrg>["query"];
export type ListMyInvitationsQuery = z.infer<typeof listMine>["query"];
