import { z } from "zod";
import { uuidParams } from "../../utils/validation";

// The file itself is checked by the upload middleware (type + 5 MB); only the route params are validated here.
const upload = z.object({ params: uuidParams("taskId") });
const list = z.object({ params: uuidParams("taskId") });
const remove = z.object({ params: uuidParams("attachmentId") });

export const AttachmentValidation = { upload, list, remove };
