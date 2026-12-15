import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { InvitationController } from "./invitation.controller";
import { InvitationValidation as V } from "./invitation.validation";

// Mounted at /api/v1, because invitations live under two parents:
// the organization (owner side) and /invitations (invitee side).
const router = Router();

router.post(
  "/organizations/:orgId/invitations",
  auth("MANAGER"),
  validateRequest(V.create),
  InvitationController.create,
);
router.get(
  "/organizations/:orgId/invitations",
  auth("MANAGER"),
  validateRequest(V.listForOrg),
  InvitationController.listForOrg,
);
router.get("/invitations/my", auth("MEMBER"), validateRequest(V.listMine), InvitationController.listMine);
router.post("/invitations/accept", auth("MEMBER"), validateRequest(V.accept), InvitationController.accept);
router.delete(
  "/invitations/:invitationId",
  auth("MANAGER"),
  validateRequest(V.revoke),
  InvitationController.revoke,
);

export const InvitationRoutes = router;
