import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import ImageKit, { toFile } from "@imagekit/nodejs";
import { Client } from "@replit/object-storage";
import { randomUUID } from "node:crypto";

const EMPLOYEE_DOCUMENT_BUCKET = "replit-objstore-5f9ea428-03b6-41b2-b13b-cbd5d26b6183";
const IMAGEKIT_REFERENCE_MARKER = ".__ik__";
const IMAGEKIT_PRIVATE_FOLDER = "/zefohr-private";
const IMAGEKIT_SIGNED_URL_TTL_SECONDS = 60;

type ImageKitConfig = {
  client: ImageKit;
  urlEndpoint: string;
};

function imageKitFileId(objectKey: string) {
  const marker = objectKey.lastIndexOf(IMAGEKIT_REFERENCE_MARKER);
  if (marker < 0) return null;
  const fileId = objectKey.slice(marker + IMAGEKIT_REFERENCE_MARKER.length);
  if (!/^[A-Za-z0-9_-]+$/.test(fileId)) {
    throw new ServiceUnavailableException("The stored document reference is invalid.");
  }
  return fileId;
}

@Injectable()
export class EmployeeDocumentStorage {
  private replitClient?: Client;
  private imageKitClient?: ImageKit;

  private getReplitClient() {
    this.replitClient ??= new Client({ bucketId: EMPLOYEE_DOCUMENT_BUCKET });
    return this.replitClient;
  }

  private getImageKitConfig(): ImageKitConfig | undefined {
    const privateKey = process.env.IMAGEKIT_PRIVATE_KEY?.trim();
    const configuredEndpoint = process.env.IMAGEKIT_URL_ENDPOINT?.trim();
    if (!privateKey && !configuredEndpoint) return undefined;
    if (!privateKey || !configuredEndpoint) {
      throw new ServiceUnavailableException("ImageKit document storage is not fully configured.");
    }

    try {
      const endpoint = new URL(configuredEndpoint);
      if (
        endpoint.protocol !== "https:" ||
        endpoint.username ||
        endpoint.password ||
        endpoint.search ||
        endpoint.hash
      ) {
        throw new Error("Invalid ImageKit URL endpoint.");
      }
      const urlEndpoint = configuredEndpoint.replace(/\/+$/, "");
      this.imageKitClient ??= new ImageKit({ privateKey, maxRetries: 0, timeout: 30_000 });
      return { client: this.imageKitClient, urlEndpoint };
    } catch {
      throw new ServiceUnavailableException("ImageKit document storage is not configured correctly.");
    }
  }

  async upload(objectKey: string, contents: Buffer, mediaType = "application/octet-stream"): Promise<string> {
    const imageKit = this.getImageKitConfig();
    if (imageKit) {
      try {
        const extension = mediaType === "application/pdf"
          ? ".pdf"
          : mediaType === "image/jpeg"
            ? ".jpg"
            : mediaType === "image/png"
              ? ".png"
              : ".bin";
        const fileName = `${randomUUID()}${extension}`;
        const response = await imageKit.client.files.upload({
          file: await toFile(contents, fileName, { type: mediaType }),
          fileName,
          folder: IMAGEKIT_PRIVATE_FOLDER,
          isPrivateFile: true,
          useUniqueFileName: false,
          overwriteFile: false,
          responseFields: ["isPrivateFile"],
        });
        if (!response.fileId || response.isPrivateFile !== true) {
          if (response.fileId) await imageKit.client.files.delete(response.fileId).catch(() => undefined);
          throw new Error("ImageKit did not confirm private storage.");
        }
        return `${objectKey}${IMAGEKIT_REFERENCE_MARKER}${response.fileId}`;
      } catch {
        throw new ServiceUnavailableException("Private document storage is unavailable.");
      }
    }

    try {
      const result = await this.getReplitClient().uploadFromBytes(objectKey, contents, { compress: false });
      if (result.ok) return objectKey;
    } catch {
      // Hide provider details; the API logs the safe service error.
    }
    throw new ServiceUnavailableException("Private document storage is unavailable.");
  }

  async download(objectKey: string) {
    const fileId = imageKitFileId(objectKey);
    if (fileId) {
      const imageKit = this.getImageKitConfig();
      if (!imageKit) {
        throw new ServiceUnavailableException("ImageKit document storage is not configured.");
      }
      try {
        const file = await imageKit.client.files.get(fileId);
        if (file.isPrivateFile !== true || !file.filePath?.startsWith("/") || file.filePath.startsWith("//") || file.filePath.includes("..")) {
          throw new Error("ImageKit document is not a valid private file.");
        }
        const signedUrl = imageKit.client.helper.buildSrc({
          urlEndpoint: imageKit.urlEndpoint,
          src: file.filePath,
          signed: true,
          expiresIn: IMAGEKIT_SIGNED_URL_TTL_SECONDS,
        });
        const response = await fetch(signedUrl, {
          signal: AbortSignal.timeout(30_000),
          redirect: "error",
        });
        if (!response.ok) throw new Error("ImageKit document download failed.");
        return Buffer.from(await response.arrayBuffer());
      } catch {
        throw new ServiceUnavailableException("This employee document is temporarily unavailable.");
      }
    }

    try {
      const result = await this.getReplitClient().downloadAsBytes(objectKey);
      if (result.ok) return result.value[0];
    } catch {
      // Hide provider details; the API logs the safe service error.
    }
    throw new ServiceUnavailableException("This employee document is temporarily unavailable.");
  }

  async remove(objectKey: string) {
    const fileId = imageKitFileId(objectKey);
    if (fileId) {
      const imageKit = this.getImageKitConfig();
      if (!imageKit) {
        throw new ServiceUnavailableException("ImageKit document storage is not configured.");
      }
      try {
        await imageKit.client.files.delete(fileId);
        return;
      } catch (error) {
        if (error instanceof Error && "status" in error && error.status === 404) return;
        throw new ServiceUnavailableException("Private document storage is unavailable.");
      }
    }

    try {
      const result = await this.getReplitClient().delete(objectKey, { ignoreNotFound: true });
      if (result.ok) return;
    } catch {
      // Keep the metadata record if explicit deletion from private storage fails.
    }
    throw new ServiceUnavailableException("Private document storage is unavailable.");
  }
}
