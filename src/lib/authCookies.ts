// Cookies ignore the port, so development (localhost:3001) needs its own names
// to avoid signing you out of the live app (localhost:3000).
const prefix = process.env.NODE_ENV === "production" ? "beanstalk" : "beanstalk_dev";

export const SESSION_COOKIE = `${prefix}_session`;
/** Held between the password step and the code step. */
export const LOGIN_COOKIE = `${prefix}_login`;
