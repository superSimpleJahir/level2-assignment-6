import { randomUUID } from "node:crypto";
import { extname } from "node:path";
import { v2 as cloudinary, type UploadApiOptions, type UploadApiResponse } from "cloudinary";
import { env } from "../config/env";
import { AppError } from "../utils/AppError";

export type StoredResourceType = "image" | "raw";

let configured = false;

// Configured lazily, so the API boots (and every other route works) without Cloudinary keys.
const getCloudinary = () => {
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    throw new AppError(503, "File uploads are not configured on this server");
  }
  if (!configured) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    configured = true;
  }
  return cloudinary;
};

export const assertUploadsConfigured = () => {
  getCloudinary();
};

// Images are stored as Cloudinary images; everything else (PDF, DOCX, TXT, ZIP) as raw files.
// Derived from the MIME type, so deleting later needs nothing extra in the database.
export const resourceTypeFor = (mimeType: string): StoredResourceType =>
  mimeType.startsWith("image/") ? "image" : "raw";

type UploadInput = {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  folder: string;
  publicId?: string;
  overwrite?: boolean;
  transformation?: UploadApiOptions["transformation"];
};

// Serverless has no writable disk: multer keeps the file in memory and it is streamed straight to Cloudinary.
export const uploadBuffer = (input: UploadInput): Promise<UploadApiResponse> => {
  const client = getCloudinary();
  const resourceType = resourceTypeFor(input.mimeType);
  // Raw files keep their extension in the public id, so the download URL ends in .pdf / .zip ...
  const publicId =
    input.publicId ?? `${randomUUID()}${resourceType === "raw" ? extname(input.fileName).toLowerCase() : ""}`;

  return new Promise((resolve, reject) => {
    const stream = client.uploader.upload_stream(
      {
        folder: input.folder,
        public_id: publicId,
        resource_type: resourceType,
        overwrite: input.overwrite ?? false,
        invalidate: input.overwrite ?? false,
        filename_override: input.fileName,
        transformation: input.transformation,
      },
      (error, result) => {
        if (error || !result) {
          console.error("[cloudinary] upload failed:", error?.message ?? "no result");
          reject(new AppError(502, "Uploading the file to storage failed, please try again"));
          return;
        }
        resolve(result);
      },
    );
    stream.end(input.buffer);
  });
};

// Best effort: the database row is the source of truth, so a failed storage delete is only logged.
export const destroyFile = async (publicId: string, resourceType: StoredResourceType): Promise<boolean> => {
  try {
    const result = await getCloudinary().uploader.destroy(publicId, {
      resource_type: resourceType,
      invalidate: true,
    });
    return result?.result === "ok" || result?.result === "not found";
  } catch (err) {
    console.error("[cloudinary] delete failed:", (err as { message?: string })?.message ?? err);
    return false;
  }
};
