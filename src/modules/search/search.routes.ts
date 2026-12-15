import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { SearchController } from "./search.controller";
import { SearchValidation as V } from "./search.validation";

const router = Router();

router.get(
  "/organizations/:orgId/search",
  auth("MANAGER", "MEMBER"),
  validateRequest(V.search),
  SearchController.search,
);

export const SearchRoutes = router;
