import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { Client } from "@replit/object-storage";

const EMPLOYEE_DOCUMENT_BUCKET = "replit-objstore-5f9ea428-03b6-41b2-b13b-cbd5d26b6183";

@Injectable()
export class EmployeeDocumentStorage {
  private client?: Client;

  private getClient() {
    this.client ??= new Client({ bucketId: EMPLOYEE_DOCUMENT_BUCKET });
    return this.client;
  }

  async upload(objectKey: string, contents: Buffer) {
    try {
      const result = await this.getClient().uploadFromBytes(objectKey, contents, { compress: false });
      if (result.ok) return;
    } catch {
      // Hide provider details; the API logs the safe service error.
    }
    throw new ServiceUnavailableException("Private document storage is unavailable.");
  }

  async download(objectKey: string) {
    try {
      const result = await this.getClient().downloadAsBytes(objectKey);
      if (result.ok) return result.value[0];
    } catch {
      // Hide provider details; the API logs the safe service error.
    }
    throw new ServiceUnavailableException("This employee document is temporarily unavailable.");
  }

  async remove(objectKey: string) {
    try {
      const result = await this.getClient().delete(objectKey, { ignoreNotFound: true });
      if (result.ok) return;
    } catch {
      // Keep the metadata record if explicit deletion from private storage fails.
    }
    throw new ServiceUnavailableException("Private document storage is unavailable.");
  }
}
