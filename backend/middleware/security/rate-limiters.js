import { rateLimit } from "express-rate-limit";

const numberFromEnvironment = (key, fallback) => {
  const candidate = Number(process.env[key]);
  return Number.isInteger(candidate) && candidate > 0 ? candidate : fallback;
};

const createLimiter = ({
  windowMs,
  limit,
  message,
  environmentKey,
  skipSuccessfulRequests = false,
}) =>
  rateLimit({
    windowMs,
    limit: environmentKey
      ? numberFromEnvironment(environmentKey, limit)
      : limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests,
    message: { success: false, message },
  });

export const authRateLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  environmentKey: "AUTH_RATE_LIMIT_MAX",
  message: "محاولات مصادقة كثيرة، يرجى المحاولة لاحقًا",
});

export const loginRateLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  environmentKey: "AUTH_LOGIN_RATE_LIMIT_MAX",
  skipSuccessfulRequests: true,
  message: "محاولات تسجيل دخول غير ناجحة كثيرة، يرجى المحاولة لاحقًا",
});

export const authSessionRateLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  environmentKey: "AUTH_SESSION_RATE_LIMIT_MAX",
  message: "طلبات الجلسة كثيرة، يرجى المحاولة لاحقًا",
});

export const passwordResetRateLimiter = createLimiter({
  windowMs: 30 * 60 * 1000,
  limit: 5,
  message: "طلبات استعادة كثيرة، يرجى المحاولة لاحقًا",
});

export const draftCreationRateLimiter = createLimiter({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  message: "تم تجاوز حد إنشاء المسودات مؤقتًا",
});

export const paymentInitializeRateLimiter = createLimiter({
  windowMs: 10 * 60 * 1000,
  limit: 10,
  environmentKey: "PAYMENT_INITIALIZE_RATE_LIMIT_MAX",
  message: "تم تجاوز حد تهيئة عمليات الدفع مؤقتًا",
});

export const paymentStatusRateLimiter = createLimiter({
  windowMs: 5 * 60 * 1000,
  limit: 60,
  message: "طلبات حالة الدفع كثيرة، يرجى المحاولة لاحقًا",
});

export const uploadRateLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  message: "تم تجاوز حد رفع الملفات مؤقتًا",
});

export const paymentCallbackRateLimiter = createLimiter({
  windowMs: 5 * 60 * 1000,
  limit: 120,
  message: "طلبات تحقق الدفع كثيرة، يرجى المحاولة لاحقًا",
});

export const flightSearchRateLimiter = createLimiter({
  windowMs: 60 * 1000,
  limit: 30,
  message: "تم تجاوز حد البحث عن الرحلات مؤقتًا",
});

export const publicFlightSearchRateLimiter = createLimiter({
  windowMs: 60 * 1000,
  limit: 15,
  message: "تم تجاوز حد البحث عن الرحلات مؤقتًا",
});
