import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { authLimiter } from "../../middlewares/rateLimiter";
import { validateRequest } from "../../middlewares/validateRequest";
import { AuthController } from "./auth.controller";
import { AuthValidation } from "./auth.validation";

const router = Router();

router.post("/register", authLimiter, validateRequest(AuthValidation.register), AuthController.register);
router.post("/login", authLimiter, validateRequest(AuthValidation.login), AuthController.login);

router.post(
  "/refresh-token",
  authLimiter,
  validateRequest(AuthValidation.refreshToken),
  AuthController.refreshToken,
);
router.post("/logout", auth(), validateRequest(AuthValidation.refreshToken), AuthController.logout);
router.patch(
  "/change-password",
  auth(),
  validateRequest(AuthValidation.changePassword),
  AuthController.changePassword,
);

export const AuthRoutes = router;
