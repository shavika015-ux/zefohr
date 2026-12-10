import { BadRequestException } from "@nestjs/common";

export const MAX_EMPLOYEE_DOCUMENT_BYTES = 10 * 1024 * 1024;

const supportedTypes = {
  "application/pdf": {
    extensions: [".pdf"],
    signature: (bytes: Buffer) => bytes.subarray(0, 5).toString("ascii") === "%PDF-",
  },
  "image/jpeg": {
    extensions: [".jpg", ".jpeg"],
    signature: (bytes: Buffer) =>
      bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  },
  "image/png": {
    extensions: [".png"],
    signature: (bytes: Buffer) =>
      bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  },
} as const;

export type EmployeeDocumentUpload = {
  fileName: string;
  mediaType: keyof typeof supportedTypes;
  format: "pdf" | "jpg" | "jpeg" | "png";
  bytes: Buffer;
};

export function validateEmployeeDocumentUpload(
  body: unknown,
  encodedName: string | undefined,
  mediaType: string | undefined,
): EmployeeDocumentUpload {
  if (!Buffer.isBuffer(body) || body.length < 1 || body.length > MAX_EMPLOYEE_DOCUMENT_BYTES) {
    throw new BadRequestException("Choose a document between 1 byte and 10 MB.");
  }
  if (!encodedName || encodedName.length > 1024 || !mediaType || !Object.hasOwn(supportedTypes, mediaType)) {
    throw new BadRequestException("Choose a PDF, JPG, JPEG or PNG document.");
  }
  let decodedName: string;
  try {
    decodedName = decodeURIComponent(encodedName);
  } catch {
    throw new BadRequestException("The file name is invalid.");
  }

  const sourceFileName = decodedName
    .replace(/\\/g, "/")
    .split("/")
    .at(-1)!
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  if (!sourceFileName || sourceFileName.length > 180 || sourceFileName === "." || sourceFileName === "..") {
    throw new BadRequestException("The document file name is invalid.");
  }

  const details = supportedTypes[mediaType as keyof typeof supportedTypes];
  const extension = sourceFileName.toLowerCase().slice(sourceFileName.lastIndexOf("."));
  if (!details.extensions.includes(extension as never) || !details.signature(body)) {
    throw new BadRequestException("The file contents must match its PDF, JPG, JPEG or PNG type.");
  }
  return {
    fileName: sourceFileName,
    mediaType: mediaType as keyof typeof supportedTypes,
    format: extension.slice(1) as EmployeeDocumentUpload["format"],
    bytes: body,
  };
}
