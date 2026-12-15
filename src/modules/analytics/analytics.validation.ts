import { z } from "zod";
import { uuidParams } from "../../utils/validation";

const projectAnalytics = z.object({ params: uuidParams("projectId") });

export const AnalyticsValidation = { projectAnalytics };
