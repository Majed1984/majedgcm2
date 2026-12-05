import axios from "axios";
import { sendNotification } from "../utils";

export interface ExternalNotificationPayload {
  role?: string;
  userId?: string | null;
  projectId?: string | null;
  email?: string | null;
  phone?: string | null;
  title: string;
  message: string;
  entity?: string;
  entityId?: string;
}

export interface NotificationDispatchResult {
  inAppSent: boolean;
  emailStatus: "SENT" | "SKIPPED_NOT_CONFIGURED" | "FAILED";
  whatsappStatus: "SENT" | "SKIPPED_NOT_CONFIGURED" | "FAILED";
  channels: Array<{ channel: "IN_APP" | "EMAIL" | "WHATSAPP"; status: string }>;
}

/**
 * Dispatches in-app ERP notifications and, when SMTP webhook / WhatsApp Cloud API
 * credentials are configured via environment variables, forwards external notifications.
 * Never throws or blocks user provisioning when external gateways are unconfigured.
 */
export async function dispatchMultiChannelNotification(
  payload: ExternalNotificationPayload
): Promise<NotificationDispatchResult> {
  let inAppSent = false;
  try {
    inAppSent = await sendNotification(
      payload.role || "HR / Payroll",
      payload.title,
      payload.message,
      { userId: payload.userId ?? null, projectId: payload.projectId ?? null }
    );
  } catch {
    inAppSent = false;
  }

  let emailStatus: "SENT" | "SKIPPED_NOT_CONFIGURED" | "FAILED" = "SKIPPED_NOT_CONFIGURED";
  const emailWebhookUrl = (process.env.SMTP_WEBHOOK_URL || process.env.EMAIL_API_URL || "").trim();
  const emailApiKey = (process.env.SMTP_API_KEY || process.env.EMAIL_API_KEY || "").trim();
  if (emailWebhookUrl && payload.email) {
    try {
      await axios.post(
        emailWebhookUrl,
        {
          to: payload.email,
          subject: payload.title,
          text: payload.message,
        },
        {
          headers: emailApiKey ? { Authorization: `Bearer ${emailApiKey}` } : undefined,
          timeout: 5000,
        }
      );
      emailStatus = "SENT";
    } catch {
      emailStatus = "FAILED";
    }
  }

  let whatsappStatus: "SENT" | "SKIPPED_NOT_CONFIGURED" | "FAILED" = "SKIPPED_NOT_CONFIGURED";
  const waApiUrl = (process.env.WHATSAPP_API_URL || "").trim();
  const waToken = (process.env.WHATSAPP_API_TOKEN || "").trim();
  if (waApiUrl && waToken && payload.phone) {
    try {
      await axios.post(
        waApiUrl,
        {
          messaging_product: "whatsapp",
          to: payload.phone.replace(/[^\d+]/g, ""),
          type: "text",
          text: { body: `${payload.title}\n${payload.message}` },
        },
        {
          headers: { Authorization: `Bearer ${waToken}`, "Content-Type": "application/json" },
          timeout: 5000,
        }
      );
      whatsappStatus = "SENT";
    } catch {
      whatsappStatus = "FAILED";
    }
  }

  return {
    inAppSent,
    emailStatus,
    whatsappStatus,
    channels: [
      { channel: "IN_APP", status: inAppSent ? "SENT" : "FAILED" },
      { channel: "EMAIL", status: emailStatus },
      { channel: "WHATSAPP", status: whatsappStatus },
    ],
  };
}
