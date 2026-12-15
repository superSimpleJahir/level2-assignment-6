import multer, { type FileFilterCallback } from "multer";
import { AppError } from "../utils/AppError";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

export const ATTACHMENT_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
  "text/plain",
  "application/zip",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];

export const AVATAR_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"];

const onlyTypes =
  (allowed: string[]) =>
  (_req: unknown, file: Express.Multer.File, cb: FileFilterCallback): void => {
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
      return;
    }
    const message = `File type ${file.mimetype || "unknown"} is not allowed. Allowed: ${allowed.join(", ")}`;
    cb(new AppError(400, message, [{ field: file.fieldname, message }]));
  };

// memoryStorage: serverless functions can't write to disk, and the buffer goes straight to Cloudinary.
// Too large → MulterError LIMIT_FILE_SIZE → 400 from the global error handler.
const singleFile = (field: string, allowed: string[]) =>
  multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5, parts: 6 },
    fileFilter: onlyTypes(allowed),
    defParamCharset: "utf8",
  }).single(field);

export const uploadAttachment = singleFile("file", ATTACHMENT_MIME_TYPES);
export const uploadAvatar = singleFile("avatar", AVATAR_MIME_TYPES);

export const requireFile = (file: Express.Multer.File | undefined, field: string): Express.Multer.File => {
  if (!file) {
    const message = `Send the file as multipart/form-data in the "${field}" field`;
    throw new AppError(400, message, [{ field, message }]);
  }
  return file;
};
