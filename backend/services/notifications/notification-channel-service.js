import { isArabicRequest } from "../../utils/getRequestLanguage.js";
import { NOTIFICATION_CHANNELS } from "../../constants/notifications/notification-constants.js";
import { sendNotification } from "./notification-service.js";
import { operationalLogger, safeErrorContext } from "../../utils/operational-logger.js";

export const sendNotificationChannels = async ({
  payload,
  deduplicationBase,
  email = "",
  req = null,
  emailEnabled = String(process.env.EMAIL_ENABLED ?? "true").toLowerCase() !== "false",
}) => {
  const language = req && !isArabicRequest(req) ? "en" : "ar";
  const requests = [
    {
      name: NOTIFICATION_CHANNELS.DATABASE,
      promise: sendNotification({
        ...payload,
        channel: NOTIFICATION_CHANNELS.DATABASE,
        deduplicationKey: `${deduplicationBase}:database`,
      }),
    },
    ...(emailEnabled ? [{
      name: NOTIFICATION_CHANNELS.EMAIL,
      promise: sendNotification({
        ...payload,
        channel: NOTIFICATION_CHANNELS.EMAIL,
        recipient: { email },
        language,
        deduplicationKey: `${deduplicationBase}:email`,
      }),
    }] : []),
  ];
  const settled = await Promise.allSettled(requests.map(({ promise }) => promise));

  settled.forEach((result, index) => {
    if (result.status !== "rejected") return;
    operationalLogger.error("notification_record_persistence_failed", safeErrorContext(
      result.reason,
      {
        operation: "notification_create",
        bookingId: payload.booking,
        paymentTransactionId: payload.metadata?.paymentTransactionId,
        provider: requests[index].name,
      },
    ));
  });

  return Object.fromEntries(
    settled.map((result, index) => [
      requests[index].name,
      result.status === "fulfilled" ? result.value : null,
    ]),
  );
};
