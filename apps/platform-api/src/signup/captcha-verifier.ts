import { Injectable, ServiceUnavailableException } from "@nestjs/common";

@Injectable()
export class CaptchaVerifier {
  async verify(token: string, remoteIp: string): Promise<boolean> {
    if (
      process.env.NODE_ENV !== "production" &&
      process.env.CAPTCHA_MODE === "off"
    ) {
      return true;
    }

    const endpoint = process.env.CAPTCHA_VERIFICATION_URL;
    const secret = process.env.CAPTCHA_SECRET_KEY;
    if (!endpoint || !secret) {
      throw new ServiceUnavailableException(
        "Signup verification is not configured.",
        "CAPTCHA_NOT_CONFIGURED",
      );
    }

    let url: URL;
    try {
      url = new URL(endpoint);
    } catch {
      throw new ServiceUnavailableException("Captcha verification is misconfigured.");
    }
    if (url.protocol !== "https:") {
      throw new ServiceUnavailableException("Captcha verification must use HTTPS.");
    }

    const body = new URLSearchParams({ secret, response: token });
    if (remoteIp) body.set("remoteip", remoteIp);
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const result: unknown = await response.json();
    return Boolean(
      result &&
      typeof result === "object" &&
      "success" in result &&
      result.success === true,
    );
  }
}
