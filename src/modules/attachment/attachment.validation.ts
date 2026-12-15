import { z } from "zod";
import { uuidParams } from "../../utils/validation";

// The file itself is checked by the upload middleware (type + 5 MB). The params are validated before the
// upload is read; any extra text field sent with the file is rejected after it.
const upload = z.object({ params: uuidParams("taskId") });
const uploadFields = z.object({ body: z.strictObject({}).optional() });
const list = z.object({ params: uuidParams("taskId") });
const remove = z.object({ params: uuidParams("attachmentId") });

export const AttachmentValidation = { upload, uploadFields, list, remove };
