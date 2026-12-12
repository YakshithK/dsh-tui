import { call } from "./transport.mjs";

const value = await call("session/list", {});
console.log(JSON.stringify(value, null, 2));