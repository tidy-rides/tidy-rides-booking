import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";

// Redirect only test provider traffic to the fixture server. The app still uses its production adapters.
const fixture = new URL(process.env.TIDY_TEST_PROVIDER_ORIGIN);
const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (["api.resend.com", "api.twilio.com", "api.quo.com", "fcm.googleapis.com"].includes(url.hostname)) {
    return nativeFetch(new URL(url.pathname + url.search, fixture), init);
  }
  return nativeFetch(input, init);
};
const request = https.request;
https.request = function (options, callback) {
  if (options.hostname === "api.stripe.com" || options.host === "api.stripe.com") {
    const { agent: _agent, ...rest } = options;
    return http.request({ ...rest, protocol: "http:", host: fixture.hostname, hostname: fixture.hostname, port: fixture.port }, callback);
  }
  return request.call(this, options, callback);
};
syncBuiltinESMExports();
