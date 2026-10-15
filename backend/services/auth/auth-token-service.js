import jwt from "jsonwebtoken";

export const ACCESS_TOKEN_LIFETIME = "15m";

export const createAccessToken = (user, { signer = jwt.sign } = {}) => {
  const passwordChangedAtSeconds = user.passwordChangedAt
    ? Math.floor(new Date(user.passwordChangedAt).getTime() / 1000)
    : 0;
  const issuedAt = Math.max(Math.floor(Date.now() / 1000), passwordChangedAtSeconds + 1);
  return signer(
    { userId: user._id, email: user.email, role: user.role, iat: issuedAt },
    process.env.JWT_SECRET,
    { expiresIn: ACCESS_TOKEN_LIFETIME },
  );
};
