import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam, getQuery, getRequestContext } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { InvitationService } from "./invitation.service";
import type { ListMyInvitationsQuery, ListOrgInvitationsQuery } from "./invitation.validation";

const create = catchAsync(async (req, res) => {
  const data = await InvitationService.create(
    getAuthUser(req),
    getParam(req, "orgId"),
    req.body,
    getRequestContext(req),
  );
  sendResponse(res, {
    statusCode: 201,
    message: data.emailSent ? "Invitation sent" : "Invitation created (email could not be sent)",
    data,
  });
});

const listForOrg = catchAsync(async (req, res) => {
  const { data, meta } = await InvitationService.listForOrg(
    getAuthUser(req),
    getParam(req, "orgId"),
    getQuery<ListOrgInvitationsQuery>(req),
  );
  sendResponse(res, { message: "Invitations retrieved successfully", meta, data });
});

const revoke = catchAsync(async (req, res) => {
  const data = await InvitationService.revoke(
    getAuthUser(req),
    getParam(req, "invitationId"),
    getRequestContext(req),
  );
  sendResponse(res, { message: "Invitation revoked", data });
});

const listMine = catchAsync(async (req, res) => {
  const { data, meta } = await InvitationService.listMine(
    getAuthUser(req),
    getQuery<ListMyInvitationsQuery>(req),
  );
  sendResponse(res, { message: "Your pending invitations", meta, data });
});

const accept = catchAsync(async (req, res) => {
  const data = await InvitationService.accept(getAuthUser(req), req.body.token, getRequestContext(req));
  sendResponse(res, { message: `You joined ${data.organization.name}`, data });
});

export const InvitationController = { create, listForOrg, revoke, listMine, accept };
