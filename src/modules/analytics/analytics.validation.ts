import { z } from "zod";
import { uuidParams } from "../../utils/validation";

const projectAnalytics = z.object({ params: uuidParams("projectId") });

const orgAnalytics = z.object({ params: uuidParams("orgId") });

export const AnalyticsValidation = { projectAnalytics, orgAnalytics };
